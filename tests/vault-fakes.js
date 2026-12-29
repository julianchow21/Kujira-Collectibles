'use strict';
// Stand-ins for the recovery vault tests (PKMN-111), shared by the "tabs" and reloads of one test: a localStorage with Safari's limit, the part of
// IndexedDB the vault uses, Web Locks, and the server. Transactions run one at a time in any legal order, and a hook can act between two of them.
const { loadApp, createLocalStorage, plain, jsonResponse, syncRequest, syncSuccessResponse } = require('./harness.js');

// As WebKit counts (StorageMap.cpp, checked in a WKWebView on 29/12/2026): 1 byte a character, but 2 for every character of a text with one above
// U+00FF, keys and values together, and a write is refused whenever the new total is over the limit, a shorter value too.
const bytes = text => (/[\u0100-\uffff]/.test(text) ? 2 : 1) * text.length;
function createQuotaStorage() {
  const storage = createLocalStorage();
  const set = storage.setItem, remove = storage.removeItem, sizes = new Map();
  let total = 0, keys = null; // keys: the harness lists them all for every index
  storage.limit = 5 * 1024 * 1024;
  storage.used = () => total;
  storage.key = index => (keys = keys || [...storage._store.keys()])[index] ?? null;
  storage.setItem = (key, value) => {
    key = String(key); value = String(value);
    if (key === '_kjrOwnerSessionV1' && storage.getItem(key) === value) return; // loadApp signs in by writing the session, a real start only reads it
    const old = sizes.get(key) || 0, size = bytes(key) + bytes(value);
    if (total - old + size > storage.limit) throw new Error('QuotaExceededError');
    if (!old) keys = null;
    set(key, value);
    sizes.set(key, size);
    total += size - old;
  };
  storage.removeItem = key => {
    key = String(key);
    remove(key);
    total -= sizes.get(key) || 0;
    sizes.delete(key);
    keys = null;
  };
  storage.clear = () => { throw new Error('the app never clears storage'); };
  return storage;
}

function createFakeIndexedDB() {
  const stores = new Map(); // database name to its one store, a Map
  const waiting = [];
  let running = false;
  const soon = fn => setImmediate(fn);
  const fire = (target, name) => { if (typeof target[name] === 'function') target[name]({ target }); };
  const idb = {
    // open: 'hang', 'error' or 'throw'. abort: every write transaction. hang: no transaction starts. read: changes what a read-only get returns.
    // write: changes what a put stores.
    fail: { open: null, abort: false, hang: false, read: null, write: null },
    connections: 0, commits: 0, held: [],
    opened: null, // () just before an open is answered
    committed: null, // (mode, keys) after each commit, before the page hears of it
    pick: null, // (count) which waiting transaction runs next
    vault: () => stores.get('kjr-recovery-vault') || new Map(),
    open(name) {
      if (idb.fail.open === 'throw') throw new Error('SecurityError');
      const request = { result: undefined, error: null };
      const answer = () => {
        if (idb.opened) idb.opened();
        request.result = connection(name);
        if (!stores.has(name)) fire(request, 'onupgradeneeded');
        fire(request, 'onsuccess');
      };
      if (idb.fail.open === 'hang') idb.held.push(answer);
      else if (idb.fail.open === 'error') soon(() => { request.error = new Error('UnknownError'); fire(request, 'onerror'); });
      else soon(answer);
      return request;
    },
  };
  function connection(name) {
    let closed = false;
    idb.connections++;
    return {
      createObjectStore() { stores.set(name, new Map()); },
      close() { if (!closed) idb.connections--; closed = true; },
      transaction(_store, mode) {
        if (closed) throw new Error('InvalidStateError');
        const tx = { error: null };
        const requests = [];
        let staged = null, ended = false, keys = [];
        const ask = (key, run) => {
          const request = { result: undefined, error: null };
          requests.push(() => { request.result = run(staged); fire(request, 'onsuccess'); });
          if (key !== undefined) keys.push(key);
          return request;
        };
        const end = (error, next) => {
          if (ended) return;
          ended = true;
          tx.error = error;
          if (!error && mode === 'readwrite') { stores.set(name, staged); }
          if (!error) { idb.commits++; if (idb.committed) idb.committed(mode, keys); }
          soon(() => { fire(tx, error ? 'onabort' : 'oncomplete'); if (next) next(); });
        };
        tx.abort = () => {
          if (ended) throw new Error('InvalidStateError');
          const at = waiting.indexOf(run);
          if (at >= 0) waiting.splice(at, 1);
          end(new Error('AbortError'), tx.next);
        };
        tx.objectStore = () => ({
          get: key => ask(key, map => { const value = map.get(key); return mode === 'readonly' && idb.fail.read ? idb.fail.read(key, value) : value; }),
          getAll: () => ask(undefined, map => [...map.values()]),
          getAllKeys: () => ask(undefined, map => [...map.keys()]),
          put: (value, key) => ask(key, map => { map.set(key, idb.fail.write ? idb.fail.write(value) : value); return key; }),
          delete: key => ask(key, map => { map.delete(key); }),
        });
        function run(next) {
          tx.next = next;
          staged = new Map(stores.get(name));
          const step = () => {
            if (ended) return;
            const request = requests.shift();
            if (!request) return end(mode === 'readwrite' && idb.fail.abort ? new Error('QuotaExceededError') : null, next);
            try { request(); } catch (error) { return end(error, next); } // a handler that throws aborts its transaction
            soon(step);
          };
          soon(step);
        }
        waiting.push(run);
        soon(pump);
        return tx;
      },
    };
  }
  function pump() {
    if (running || idb.fail.hang || !waiting.length) return;
    running = true;
    const [run] = waiting.splice(idb.pick ? idb.pick(waiting.length) : 0, 1);
    run(() => { running = false; pump(); });
  }
  idb.resume = pump;
  return idb;
}

function createFakeLocks() {
  const queues = new Map();
  return {
    async request(name, options, callback) {
      const queue = queues.get(name) || [];
      queues.set(name, queue);
      if (options.ifAvailable && queue.length) return callback(null);
      let release;
      const before = queue[queue.length - 1];
      const mine = new Promise(resolve => { release = resolve; });
      queue.push(mine);
      if (before) await before;
      else await null;
      try { return await callback({ name, mode: 'exclusive' }); }
      finally { queue.splice(queue.indexOf(mine), 1); release(); }
    },
  };
}

const STAMP = '2026-12-29T03:00:00.000Z';
const card = (id, extra) => ({ id, name: 'Card ' + id, type: 'raw', set: 'Base', language: 'EN', condition: 'Near Mint', qty: 1, costPrice: 10,
  marketPrice: '15', status: 'Available', _serverVersion: 3, _updatedAt: '2026-12-01T00:00:00.000Z', ...extra });
const cards = (count, prefix = 'c') => Array.from({ length: count }, (_, index) => card(prefix + index));
const keysOf = (storage, prefix) => [...storage._store.keys()].filter(key => key.startsWith(prefix));

// The Worker's rule: one stale row refuses the whole batch, and every stale row is named. stale: id to the server's copy, all at version 9.
function fakeServer(stale = {}) {
  const server = { requests: [], saved: new Map(), stale: new Map(Object.entries(stale)), online: true };
  server.fetch = async (url, opts) => {
    if (!server.online || !String(url).includes('/sync/v2/mutate')) throw new TypeError('offline');
    const request = syncRequest(opts);
    server.requests.push(request);
    if (request.operations.length > 100) return jsonResponse({ ok: false, code: 'invalid_operations' }, 400);
    const conflicts = request.operations.filter(op => server.stale.has(op.id) && op.expected_version !== 9)
      .map(op => ({ table: op.table, id: op.id, tombstone: null, current: { id: op.id, data: server.stale.get(op.id), row_version: 9, updated_at: STAMP } }));
    if (conflicts.length) return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id, conflicts }, 409);
    request.operations.forEach(op => server.saved.set(op.id, op.data));
    return syncSuccessResponse(opts, results => results.map(result => ({ ...result, updated_at: STAMP })));
  };
  return server;
}
const serverCard = (id, extra) => { const { id: _id, _serverVersion, _updatedAt, ...data } = card(id, extra); return data; };

// A server that holds rows, for a whole start-up or Retry: { 'table/id': { data, row_version } }.
function rowServer(rows) {
  const server = { rows: new Map(Object.entries(rows)), online: true, uploads: 0 };
  server.data = key => server.rows.get(key).data;
  server.fetch = async (url, opts) => {
    if (!server.online) throw new TypeError('offline');
    if (String(url).includes('/sync/v2/pull')) {
      const tables = { singles: [], slabs: [], sales: [], etbs: [], booster_boxes: [], booster_packs: [], ebay_purchases: [], trash: [] };
      server.rows.forEach((row, key) => { const [table, id] = key.split('/'); if (tables[table]) tables[table].push(plain({ id, updated_at: STAMP, ...row })); });
      return jsonResponse({ ok: true, client_protocol: 2, tables, tombstones: [] });
    }
    if (!String(url).includes('/sync/v2/mutate')) throw new TypeError('offline');
    const request = syncRequest(opts);
    const stale = request.operations.filter(op => (server.rows.get(op.table + '/' + op.id) || { row_version: 0 }).row_version !== op.expected_version);
    if (stale.length) return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: stale.map(op => ({ table: op.table, id: op.id, tombstone: null, current: plain({ id: op.id, updated_at: STAMP, ...server.rows.get(op.table + '/' + op.id) }) })) }, 409);
    request.operations.forEach(op => server.rows.set(op.table + '/' + op.id, { data: plain(op.data), row_version: op.expected_version + 1 }));
    if (request.operations.some(op => op.table === 'versions')) server.uploads++;
    return syncSuccessResponse(opts, results => results.map(result => ({ ...result, updated_at: STAMP })));
  };
  return server;
}

// One browser: the same storage, vault and locks for every tab and reload.
function browser(options = {}) {
  const world = { storage: createQuotaStorage(), idb: createFakeIndexedDB(), locks: createFakeLocks(), server: fakeServer(), ...options };
  world.tab = async (seed = null) => {
    const app = await loadApp({ seed, storage: world.storage, fetch: world.server.fetch,
      ...(world.idb ? { indexedDB: world.idb } : {}), ...(world.locks ? { locks: world.locks } : {}) });
    await app.settle(200);
    app.toasts = [];
    app.ctx.toast = message => app.toasts.push(String(message));
    app.ctx.toastError = message => app.toasts.push(String(message));
    app.dirty = (id, table = 'singles') => app.grab('_dirty')._dirty[table].has(id);
    app.row = (id, table = 'singles') => app.ctx.DB[table].find(row => row.id === id);
    app.edit = (id, change) => { Object.assign(app.row(id), change); app.ctx.markDirty('singles', id); };
    app.copies = () => plain(app.ctx.clLoad()).filter(entry => entry.action === 'conflict').map(entry => entry.id).sort();
    app.waiting = () => plain(app.ctx.DB.singles.filter(row => app.dirty(row.id)).map(row => row.id));
    app.idle = () => app.settle(300);
    app.flush = async () => { const result = await app.ctx._flushDirtyToSupabase(); await app.idle(); return result; };
    return app;
  };
  return world;
}

module.exports = { createQuotaStorage, createFakeIndexedDB, createFakeLocks, STAMP, card, cards, keysOf, fakeServer, serverCard, rowServer, browser };
