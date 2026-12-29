'use strict';
// Stand-ins for the recovery vault tests (PKMN-111), shared by the "tabs" and reloads of one test: a localStorage with a size limit, the part of
// IndexedDB the vault uses, and Web Locks. Transactions run one at a time in any legal order, and a hook can act between two of them.
const { createLocalStorage } = require('./harness.js');

const used = storage => [...storage._store].reduce((sum, [key, value]) => sum + key.length + value.length, 0);

// limit: characters of keys and values together. As in a browser, only a write that makes the store bigger can fail.
function createQuotaStorage() {
  const storage = createLocalStorage();
  const set = storage.setItem.bind(storage);
  storage.limit = Infinity;
  storage.used = () => used(storage);
  storage.setItem = (key, value) => {
    const before = storage.getItem(key);
    const growth = before === null ? String(key).length + String(value).length : String(value).length - before.length;
    if (growth > 0 && used(storage) + growth > storage.limit) throw new Error('QuotaExceededError');
    set(key, value);
  };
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

module.exports = { createQuotaStorage, createFakeIndexedDB, createFakeLocks };
