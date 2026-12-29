'use strict';
// PKMN-111: with localStorage full, one stale row used to hold up every other upload for ever. Conflict copies and pending version uploads now move
// to IndexedDB, and a refused batch sends its other rows again. The rule under test throughout: an unsettled entry is always readable somewhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeSeed, plain, jsonResponse, syncRequest, syncSuccessResponse } = require('./harness.js');
const { createQuotaStorage, createFakeIndexedDB, createFakeLocks } = require('./vault-fakes.js');
const { setClock } = require('./clock.js');

const RECOVERY = 'pokeinv_conflict_recovery_v1:';
const UPLOAD = 'pokeinv_version_upload:';
const MARKER = 'pokeinv_dirty_v2:';
const STAMP = '2026-12-29T03:00:00.000Z';
const OPEN_MS = 1500, TX_MS = 3000;

const card = (id, extra) => ({ id, name: 'Card ' + id, type: 'raw', set: 'Base', language: 'EN', condition: 'Near Mint', qty: 1, costPrice: 10,
  marketPrice: '15', status: 'Available', _serverVersion: 3, _updatedAt: '2026-12-01T00:00:00.000Z', ...extra });
const cards = (count, prefix = 'c') => Array.from({ length: count }, (_, index) => card(prefix + index));
const keysOf = (storage, prefix) => [...storage._store.keys()].filter(key => key.startsWith(prefix));
const copyOf = (id, extra = 'an older edit of ' + id) => ({ id, ts: 1000, action: 'conflict', table: 'singles', detail: id, extra });
const addCopy = (storage, id, extra) => { const raw = JSON.stringify(copyOf(id, extra)); storage.setItem(RECOVERY + id, raw); return raw; };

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
const fillUp = (storage, slack = 0) => { storage.limit = storage.used() + slack; };
const everyKey = storage => new Map(storage._store);

// Main case: 130 edits wait, one is stale, and old conflict copies fill the storage to the last character.
async function fullOfCopies(world) {
  world.server = fakeServer({ c57: serverCard('c57', { marketPrice: '99', notes: 'saved on the phone' }) });
  const app = await world.tab(makeSeed({ singles: cards(130) }));
  for (const row of app.ctx.DB.singles) app.edit(row.id, { notes: 'typed here ' + row.id });
  const old = Array.from({ length: 60 }, (_, index) => 'old' + index);
  old.forEach(id => addCopy(world.storage, id, 'x'.repeat(3000)));
  fillUp(world.storage);
  return { app, old };
}

test('acceptance: storage full of conflict copies, the other rows upload, the stale one settles and its lost edit is readable after a reload', async () => {
  const world = browser();
  const { app, old } = await fullOfCopies(world);

  const result = await app.flush();

  assert.equal(world.server.saved.size, 129, 'every row that was not stale is on the server');
  assert.equal(world.server.saved.get('c0').notes, 'typed here c0');
  assert.equal(app.row('c57').notes, 'saved on the phone', 'the stale row took the server copy');
  assert.equal(app.row('c57')._serverVersion, 9);
  assert.deepEqual(app.waiting(), [], 'nothing is left to upload');
  assert.deepEqual(keysOf(world.storage, MARKER), []);
  assert.equal(result.status, 'error', 'a real conflict still ends the flush as an error');
  assert.deepEqual(app.toasts.filter(text => text.startsWith('Sync conflict on')), ['Sync conflict on "Card c57": the server copy was restored. Your latest local change is in Changelog.']);
  assert.deepEqual(keysOf(world.storage, RECOVERY).length, 1, 'the old copies are out of localStorage, the new one goes with the next sweep');

  world.storage.removeItem('pokeinv_changelog'); // the shared list is only a mirror of the copies
  const later = await world.tab();
  const lost = plain(later.ctx.clLoad()).find(entry => entry.extra.includes('typed here c57'));
  assert.ok(lost, 'the losing edit is in the Changelog');
  assert.equal(JSON.parse(lost.extra.slice(lost.extra.indexOf('{'))).marketPrice, '15');
  assert.deepEqual(old.filter(id => !later.copies().includes(id)), [], 'and so is every older copy');
  assert.deepEqual(keysOf(world.storage, RECOVERY), [], 'the start-up sweep moved the new one too');
  assert.equal((await later.flush()).status, 'idle');
});

for (const idb of [true, false]) {
  test('storage full of something else' + (idb ? '' : ', in a browser without IndexedDB') + ': the other rows upload and the stale one waits untouched', async () => {
    const world = browser({ server: fakeServer({ c3: serverCard('c3', { notes: 'saved on the phone' }) }), ...(idb ? {} : { idb: null }) });
    const app = await world.tab(makeSeed({ singles: cards(110) }));
    for (const row of app.ctx.DB.singles) app.edit(row.id, { notes: 'typed here' });
    app.ctx.saveData();
    world.storage.setItem('something_else', 'x'.repeat(50000));
    fillUp(world.storage);
    const before = everyKey(world.storage), bytes = JSON.stringify(app.row('c3'));

    await app.flush();

    assert.equal(world.server.saved.size, 109);
    assert.equal(world.server.saved.has('c3'), false);
    assert.equal(JSON.stringify(app.row('c3')), bytes, 'the unsettled row has its exact bytes');
    assert.deepEqual(app.waiting(), ['c3']);
    const markers = keysOf(world.storage, MARKER).map(key => JSON.parse(world.storage.getItem(key)));
    assert.deepEqual(markers.map(marker => [marker.id, marker.rowJson]), [['c3', bytes]], 'and its durable marker');
    assert.deepEqual([...before.keys()].filter(key => world.storage.getItem(key) === null && !key.startsWith(MARKER)), [], 'nothing else is deleted');
    assert.equal(world.storage.getItem('something_else'), before.get('something_else'));
    assert.deepEqual(app.copies(), []);
    assert.equal(app.ctx._syncDiagnostics.failures.local.detail, 'Conflict copy could not be saved');

    world.storage.limit = Infinity;
    await app.flush();
    assert.equal(app.row('c3').notes, 'saved on the phone', 'it settles once there is room');
    assert.equal(app.copies().length, 1);
  });
}

test('a refused batch: a row edited meanwhile waits, and each request is smaller than the one before', async () => {
  const world = browser({ server: fakeServer({ c1: serverCard('c1', { notes: 'phone' }) }) });
  const app = await world.tab(makeSeed({ singles: cards(5) }));
  for (const row of app.ctx.DB.singles) app.edit(row.id, { notes: 'typed here' });
  const answer = world.server.fetch;
  app.fetchMock.setDefault(async (url, opts) => {
    if (String(url).includes('/mutate') && !world.server.requests.length) app.edit('c4', { notes: 'typed again' });
    return answer(url, opts);
  });
  await app.flush();
  assert.deepEqual(world.server.requests.map(request => request.operations.map(op => op.id)), [['c0', 'c1', 'c2', 'c3', 'c4'], ['c0', 'c2', 'c3']]);
  assert.equal(app.row('c4').notes, 'typed again');
  assert.equal(app.dirty('c4'), true);
  await app.flush();
  assert.equal(world.server.saved.get('c4').notes, 'typed again');
});

for (const count of [3, 4, 130]) {
  test(count + ' conflicts in one flush give ' + (count > 3 ? 'one message' : 'one message each'), async () => {
    const rows = cards(count);
    const world = browser({ server: fakeServer(Object.fromEntries(rows.map(row => [row.id, serverCard(row.id, { notes: 'phone' })]))) });
    const app = await world.tab(makeSeed({ singles: rows }));
    for (const row of app.ctx.DB.singles) app.edit(row.id, { notes: 'typed here' });
    let drawn = 0;
    app.ctx.renderSingles = () => { drawn++; assert.ok(app.ctx.DB.singles.some(row => row.notes === 'phone')); };
    await app.flush();
    const said = app.toasts.filter(text => /sync conflict/i.test(text));
    if (count > 3) assert.deepEqual(said, [count + ' sync conflicts: the server copies were restored. Your latest local changes are in Changelog.']);
    else assert.deepEqual(said, rows.map(row => 'Sync conflict on "' + row.name + '": the server copy was restored. Your latest local change is in Changelog.'));
    assert.ok(drawn > 0, 'the table shows the server copies');
    assert.equal(app.copies().length, count);
    assert.ok(app.ctx.DB.singles.every(row => row.notes === 'phone' && !app.dirty(row.id)));
  });
}

// ── The vault fails: nothing is deleted and nothing waits for long ──
const failures = {
  'the open fails': world => { world.idb.fail.open = 'error'; },
  'the open throws': world => { world.idb.fail.open = 'throw'; },
  'the open never answers': world => { world.idb.fail.open = 'hang'; },
  'a transaction never ends': world => { world.idb.fail.hang = true; },
  'the write is aborted': world => { world.idb.fail.abort = true; },
  'the stored copy is damaged': world => { world.idb.fail.write = value => value.slice(0, -1); },
  'the copy read back differs': world => { world.idb.fail.read = (key, value) => typeof value === 'string' ? value.slice(0, -1) + ' ' : value; },
};
for (const [name, breakIt] of Object.entries(failures)) {
  test('when ' + name + ', the originals stay, start-up and the flush carry on, and it recovers later', async () => {
    const world = browser();
    world.storage.setItem('pokeinventory_v3', JSON.stringify(makeSeed({ singles: cards(4) })));
    for (let index = 0; index < 5; index++) addCopy(world.storage, 'old' + index);
    breakIt(world);
    const before = everyKey(world.storage);
    const originals = () => keysOf(world.storage, RECOVERY).map(key => [key, world.storage.getItem(key)]);
    const wanted = [...before].filter(([key]) => key.startsWith(RECOVERY));

    const app = await world.tab();
    const slow = async done => {
      for (let round = 0; round < 20; round++) {
        await app.settle(100);
        if (done()) break;
        app.timers.flush(timer => timer.delay === OPEN_MS || timer.delay === TX_MS); // only once nothing else is moving, as a timeout would
      }
      assert.ok(done(), 'it did not carry on');
    };
    await slow(() => app.ctx._syncDiagnostics.failures.read);
    assert.equal(app.ctx.DB.singles.length, 4, 'start-up finished without the vault');
    assert.deepEqual(originals(), wanted);

    app.edit('c1', { notes: 'typed here' });
    let result = null;
    app.ctx._flushDirtyToSupabase().then(value => { result = value; });
    await slow(() => result);
    assert.equal(result.status, 'confirmed');
    assert.equal(world.server.saved.get('c1').notes, 'typed here');
    assert.deepEqual(originals(), wanted);
    assert.deepEqual(app.copies(), ['old0', 'old1', 'old2', 'old3', 'old4']);

    // An answer that comes after the timeout is closed and does nothing.
    const late = world.idb.held.splice(0);
    assert.deepEqual([...world.idb.vault()].filter(([key, raw]) => raw !== before.get(key)), [], 'no damaged copy is left in the vault');
    Object.assign(world.idb.fail, { open: null, abort: false, hang: false, read: null, write: null });
    late.forEach(answer => answer());
    world.idb.resume();
    await app.settle(100);
    assert.equal(world.idb.connections, 0, 'no connection is left open');
    assert.deepEqual(originals(), wanted, 'a late answer changes nothing');

    await app.ctx._vaultSweep();
    assert.deepEqual(originals(), []);
    assert.deepEqual([...world.idb.vault()].sort(), wanted.sort(), 'byte for byte');
    assert.deepEqual((await world.tab()).copies(), ['old0', 'old1', 'old2', 'old3', 'old4']);
  });
}

test('start-up waits five seconds at most for a slow vault, which finishes behind it', async () => {
  const world = browser();
  world.storage.setItem('pokeinventory_v3', JSON.stringify(makeSeed({ singles: cards(2) })));
  addCopy(world.storage, 'old');
  world.idb.fail.hang = true;
  const app = await world.tab();
  let recovered = 0;
  app.ctx._recoverDirtyV2Snapshots = () => { recovered++; return []; };
  await app.settle(40);
  assert.equal(recovered, 0, 'start-up is waiting');
  app.timers.flush(timer => timer.delay === 5000);
  await app.settle(40);
  assert.equal(recovered, 1, 'it went on without the vault');
  world.idb.fail.hang = false;
  world.idb.resume();
  await app.idle();
  assert.deepEqual([keysOf(world.storage, RECOVERY), [...world.idb.vault().keys()]], [[], [RECOVERY + 'old']]);
});

test('an edit made while start-up waits for the vault is not replaced by an older one, even with no room for its marker', async () => {
  const world = browser({ server: fakeServer() });
  world.storage.setItem('pokeinventory_v3', JSON.stringify(makeSeed({ singles: cards(2) })));
  const older = { table: 'singles', id: 'c0', token: 'before:edit', owner: 'before', createdAt: 1, rowJson: JSON.stringify(card('c0', { notes: 'last week' })) };
  world.storage.setItem(MARKER + older.token, JSON.stringify(older));
  world.idb.fail.hang = true;
  const app = await world.tab();
  fillUp(world.storage);
  app.edit('c0', { notes: 'typed just now' });
  assert.equal(keysOf(world.storage, MARKER).length, 1, 'its marker did not fit');
  app.timers.flush(timer => timer.delay === TX_MS);
  await app.idle();
  assert.equal(app.row('c0').notes, 'typed just now');
  assert.equal(app.dirty('c0'), true);
  assert.equal(world.storage.getItem(MARKER + older.token), JSON.stringify(older), 'the older edit is still on record');
});

test('a flush during that wait sends nothing until the edits saved before are back in place', async () => {
  const world = browser();
  world.storage.setItem('pokeinventory_v3', JSON.stringify(makeSeed({ singles: cards(2) }))); // the cache missed the last edit, its marker has it
  const saved = { table: 'singles', id: 'c0', token: 'before:edit', owner: 'before', createdAt: 1, rowJson: JSON.stringify(card('c0', { notes: 'saved last' })) };
  world.storage.setItem(MARKER + saved.token, JSON.stringify(saved));
  world.idb.fail.hang = true;
  const app = await world.tab();
  const flushing = app.ctx._flushDirtyToSupabase();
  await app.idle();
  assert.equal(world.server.requests.length, 0);
  app.timers.flush(timer => timer.delay === TX_MS);
  assert.equal((await flushing).status, 'confirmed');
  assert.deepEqual([...world.server.saved].map(([id, data]) => [id, data.notes]), [['c0', 'saved last']]);
  assert.deepEqual(app.waiting(), []);
  assert.deepEqual(keysOf(world.storage, MARKER), []);
});

// ── Pending version uploads ──
test('a pending version upload survives the move and a reload, goes up under its first mutation id and is then gone from both stores', async () => {
  const world = browser();
  const app = await world.tab(makeSeed({ singles: cards(3) }));
  world.server.online = false;
  const version = await app.ctx._saveVersionWithName('offline backup');
  const [key] = keysOf(world.storage, UPLOAD), raw = world.storage.getItem(key);
  await app.flush();
  assert.deepEqual(keysOf(world.storage, UPLOAD), []);
  assert.equal(world.idb.vault().get(key), raw);
  assert.equal(app.ctx.loadVersions()[0].data, version.data, 'the version list still has it');
  assert.equal(app.ctx.loadVersions()[0]._pendingUpload, true);

  const later = await world.tab();
  assert.equal(later.ctx.loadVersions()[0].data, version.data);
  assert.equal(await later.ctx._flushPendingVersionUploads(), false);
  assert.equal(world.idb.vault().get(key), raw, 'a failed upload keeps it');

  world.server.online = true;
  world.server.requests.length = 0;
  assert.equal(await later.ctx._flushPendingVersionUploads(), true);
  await later.idle();
  assert.deepEqual(world.server.requests.map(request => request.mutation_id), [JSON.parse(raw).mutation_id]);
  assert.equal(world.server.requests[0].operations[0].data.data, version.data);
  assert.deepEqual([keysOf(world.storage, UPLOAD), [...world.idb.vault()]], [[], []]);
  assert.equal(later.ctx.loadVersions()[0]._serverVersion, 1);

  // The first tab still remembers it, looks again, and does not send it twice.
  assert.equal(await app.ctx._sendVersionUpload(JSON.parse(raw)), false);
  assert.equal(await app.ctx._flushPendingVersionUploads(), true);
  assert.equal(world.server.requests.length, 1);
});

test('an upload another tab has moved to the vault is still sent by the tab that is left', async () => {
  const world = browser();
  const [one, two] = [await world.tab(makeSeed({ singles: cards(1) })), await world.tab()];
  world.server.online = false;
  await one.ctx._saveVersionWithName('offline backup');
  await one.ctx._vaultSweep();
  world.server.online = true;
  assert.equal(await two.ctx._flushPendingVersionUploads(), true);
  await two.idle();
  assert.deepEqual(world.server.requests.map(request => request.operations[0].table), ['versions']);
  assert.equal(world.idb.vault().size, 0);
});

test('an upload acknowledged while a sweep is moving it leaves no copy behind', async () => {
  for (const at of [1, 2, 3, 4, 5]) {
    const world = browser();
    const app = await world.tab(makeSeed({ singles: cards(2) }));
    let sweep;
    world.server.online = false;
    const version = await app.ctx._saveVersionWithName('backup');
    world.server.online = true;
    const [key] = keysOf(world.storage, UPLOAD);
    const entry = JSON.parse(world.storage.getItem(key)), start = world.idb.commits;
    let sent = null;
    world.idb.committed = () => { if (!sent && world.idb.commits - start >= at) sent = app.ctx._sendVersionUpload(entry); };
    sweep = app.ctx._vaultSweep();
    await app.idle();
    await sweep;
    if (!sent) sent = app.ctx._sendVersionUpload(entry);
    assert.equal(await sent, true);
    await app.idle();
    assert.deepEqual([keysOf(world.storage, UPLOAD), [...world.idb.vault()], plain(app.ctx._pendingVersionUploads())], [[], [], []], 'settled at step ' + at);
    assert.equal(app.ctx.loadVersions().find(item => item.id === version.id)._serverVersion, 1);
  }
});

test('deleting a version whose upload is in the vault removes it there too', async () => {
  const world = browser();
  const app = await world.tab(makeSeed({ singles: cards(2) }));
  world.server.online = false;
  const version = await app.ctx._saveVersionWithName('delete me');
  await app.ctx._vaultSweep();
  assert.equal(world.idb.vault().size, 1);
  app.ctx.kjrConfirm = async () => true;
  await app.ctx.deleteVersion(version.id);
  assert.equal(world.idb.vault().size, 1, 'offline, the only backup copy stays');
  world.server.online = true;
  await app.ctx.deleteVersion(version.id);
  await app.idle();
  assert.equal(world.idb.vault().size, 0);
  assert.equal((await world.tab()).ctx.loadVersions().length, 0);
});

// ── Races ──
test('a cancelled sale that is rolled back takes its copy back from the vault, wherever another tab\'s sweep had got to', async () => {
  for (const moved of [false, true]) {
    const world = browser();
    const app = await world.tab(makeSeed({ singles: cards(2) }));
    const next = { ...plain(app.row('c0')), status: 'Sold' };
    const sale = { id: 'sale1', product: 'Card c0', totalCollected: 20, inventoryId: 'c0', inventoryTable: 'singles' };
    const group = app.ctx._queueMutationGroup([app.ctx._upsertOperation('singles', next), app.ctx._upsertOperation('sales', sale)]);
    Object.assign(app.row('c0'), { status: 'Sold' });
    app.ctx.DB.sales.unshift(sale);
    app.ctx.markDirty('singles', 'c0');
    app.ctx.markDirty('sales', 'sale1');
    world.server.stale.set('c0', serverCard('c0', { notes: 'phone' }));
    // The other tab copies each conflict copy the moment it is written, and may already have removed the original.
    const set = world.storage.setItem, remove = world.storage.removeItem;
    const made = [];
    let refusing = true;
    world.storage.setItem = (key, value) => {
      set(key, value);
      if (!key.startsWith(RECOVERY)) return;
      made.push(key);
      const vault = new Map(world.idb.vault()).set(key, value);
      world.idb.vault().clear();
      vault.forEach((raw, name) => world.idb.vault().set(name, raw));
    };
    world.storage.removeItem = key => {
      if (refusing && key.startsWith('_kjrMutationGroupV2:')) {
        if (moved) made.forEach(name => remove.call(world.storage, name));
        throw new Error('storage unavailable');
      }
      remove.call(world.storage, key);
    };
    assert.equal(await app.ctx._flushMutationGroups(), false);
    await app.idle();
    assert.ok(made.length >= 2, 'copies had been written');
    assert.equal(app.ctx._mutationGroupQueued(group.mutation_id), true);
    assert.equal(app.ctx.DB.sales.length, 1, 'the sale is back in the list');
    assert.deepEqual(app.copies(), []);
    assert.deepEqual([...world.idb.vault()], [], 'the copies of a rollback are not left behind');

    refusing = false;
    assert.equal(await app.ctx._flushMutationGroups(), true);
    await app.ctx._vaultSweep();
    assert.equal(app.ctx.DB.sales.length, 0);
    assert.equal(app.copies().length, 2, 'the attempt that worked keeps its own');
  }
});

test('an original that goes missing during a sweep: settled when this tab holds the sweep lock, otherwise the vault copy is kept', async () => {
  // copied: the vault had the entry before this sweep, so another tab may have been about to remove the original.
  for (const { locks, before, copied, kept } of [{ locks: true, before: true, kept: false }, { locks: true, kept: false }, { locks: true, copied: true, kept: true },
    { before: true, kept: false }, { kept: true }, { copied: true, kept: true }]) {
    const world = browser(locks ? {} : { locks: null });
    const app = await world.tab(makeSeed({ singles: cards(1) }));
    const raw = addCopy(world.storage, 'gone');
    addCopy(world.storage, 'stays');
    if (copied) {
      await app.ctx._vaultSweep();
      world.storage.setItem(RECOVERY + 'gone', raw);
    }
    // A tab still on the old version removes only the localStorage key: once this sweep has listed it and before the vault has the copy, or after.
    let opens = 0;
    if (before) world.idb.opened = () => { if (++opens === 2) world.storage.removeItem(RECOVERY + 'gone'); };
    else world.idb.committed = mode => { if (mode === 'readwrite') world.storage.removeItem(RECOVERY + 'gone'); };
    await app.ctx._vaultSweep();
    await app.idle();
    assert.deepEqual([...world.idb.vault().keys()].sort(), kept ? [RECOVERY + 'gone', RECOVERY + 'stays'] : [RECOVERY + 'stays']);
    assert.deepEqual(app.copies(), kept ? ['gone', 'stays'] : ['stays']);
  }
});

test('a replaced original is not removed for the text that was copied', async () => {
  const world = browser();
  const app = await world.tab(makeSeed({ singles: cards(1) }));
  addCopy(world.storage, 'entry', 'first');
  let second;
  world.idb.committed = mode => { if (mode === 'readwrite' && !second) second = addCopy(world.storage, 'entry', 'second'); };
  await app.ctx._vaultSweep();
  assert.equal(world.storage.getItem(RECOVERY + 'entry'), second);
  assert.equal(plain(app.ctx.clLoad()).find(entry => entry.id === 'entry').extra, 'second', 'localStorage wins on the same key');
  world.idb.committed = null;
  await app.ctx._vaultSweep();
  assert.equal(world.idb.vault().get(RECOVERY + 'entry'), second);
  app.ctx._removeStoredItem(RECOVERY + 'entry', JSON.stringify(copyOf('entry', 'first')));
  await app.idle();
  assert.equal(world.idb.vault().get(RECOVERY + 'entry'), second, 'settling the first text does not delete the second');
});

for (const locks of [true, false]) {
  test('two tabs sweeping at once' + (locks ? '' : ' without Web Locks') + ', in 60 different orders, lose nothing and bring nothing back', async () => {
    const world = browser(locks ? {} : { locks: null });
    const tabs = [await world.tab(makeSeed({ singles: cards(1) })), await world.tab(), await world.tab()]; // the third only settles
    let seed = 7;
    const random = count => { seed = (seed * 48271) % 2147483647; return seed % count; };
    world.idb.pick = random;
    for (let round = 0; round < 60; round++) {
      const kept = Array.from({ length: 4 }, (_, index) => 'k' + round + '_' + index), settledId = 's' + round;
      kept.forEach(id => addCopy(world.storage, id));
      const settledRaw = addCopy(world.storage, settledId);
      const when = 1 + random(8), start = world.idb.commits;
      let settled = false;
      const settle = () => { settled = true; tabs[round % 3].ctx._removeStoredItem(RECOVERY + settledId, settledRaw); };
      world.idb.committed = () => {
        for (const id of kept) assert.ok(world.storage.getItem(RECOVERY + id) || world.idb.vault().get(RECOVERY + id), id + ' is somewhere at every step');
        if (!settled && world.idb.commits - start >= when) settle();
      };
      await Promise.all([tabs[0].ctx._vaultSweep(), tabs[1].ctx._vaultSweep()]);
      if (!settled) settle();
      await tabs[0].idle();
      world.idb.committed = null;
      await Promise.all(tabs.map(tab => tab.ctx._vaultRefresh()));
      assert.deepEqual(keysOf(world.storage, RECOVERY), [], 'round ' + round);
      for (const tab of tabs) {
        assert.deepEqual(kept.filter(id => !tab.copies().includes(id)), [], 'round ' + round);
        assert.equal(tab.copies().includes(settledId), false, 'round ' + round);
      }
      assert.equal(world.idb.vault().size, (round + 1) * 4);
    }
  });
}

test('the Changelog page shows what another tab has moved, and Clear changelog keeps it', async () => {
  const world = browser();
  const [one, two] = [await world.tab(makeSeed({ singles: cards(1) })), await world.tab()];
  addCopy(world.storage, 'moved');
  await one.ctx._vaultSweep();
  assert.deepEqual(two.copies(), []);
  two.ctx.showPage('changelog');
  await two.idle();
  assert.deepEqual(two.copies(), ['moved']);
  assert.match(two.document.getElementById('cl-list').innerHTML, /an older edit of moved/);
  two.ctx.kjrConfirm = async () => true;
  await two.ctx.clearChangelog();
  assert.deepEqual(two.copies(), ['moved']);
  assert.equal(world.idb.vault().size, 1);
});

test('start-up archives an older edit once, even when its copy is already in the vault', async () => {
  const world = browser();
  world.storage.setItem('pokeinventory_v3', JSON.stringify(makeSeed({ singles: [] })));
  const markers = [1, 2].map(at => ({ table: 'singles', id: 'shared', token: 'other-' + at + ':edit', owner: 'other-' + at, createdAt: at,
    rowJson: JSON.stringify({ id: 'shared', name: 'Shared', notes: 'edit ' + at }) }));
  const older = MARKER + markers[0].token;
  markers.forEach(marker => world.storage.setItem(MARKER + marker.token, JSON.stringify(marker)));
  const first = await world.tab();
  await first.ctx._vaultSweep();
  assert.equal(first.copies().length, 1);
  world.storage.setItem(older, JSON.stringify(markers[0])); // its removal had failed
  const later = await world.tab();
  assert.equal(world.storage.getItem(older), null);
  assert.deepEqual(later.copies(), first.copies());
});

// ── Start-up clean-ups and batch size ──
test('the eBay status clean-up queues only the rows it changes, and a flag that cannot be saved does not stop the start-up', async () => {
  const purchases = [['done1', 'Completed'], ['done2', 'Completed'], ['old1', 'Ordered'], ['old2', 'received'], ['old3', 'COMPLETED'], ['way', 'At Buyandship']];
  const world = browser();
  const app = await world.tab(makeSeed({ singles: cards(1), ebayPurchases: purchases.map(([id, status]) => ({ id, status, product: id })) }));
  const set = world.storage.setItem;
  world.storage.setItem = (key, value) => { if (/migration|migrated/.test(key)) throw new Error('QuotaExceededError'); set(key, value); };
  app.ctx.kjrMigrateEbayStatuses();
  assert.deepEqual(plain(app.ctx.DB.ebayPurchases.map(row => [row.id, row.status, app.dirty(row.id, 'ebayPurchases')])), [['done1', 'Completed', false], ['done2', 'Completed', false],
    ['old1', 'Paid', true], ['old2', 'Completed', true], ['old3', 'Completed', true], ['way', 'At Buyandship', false]]);
  assert.equal(app.ctx.DB.ebayPurchases.some(row => '_historical' in row), false);

  // The whole of initDB with every flag write failing: it still reaches its last step, which is to retry what is queued.
  app.fetchMock.route('/sync/v2/pull', { json: { ok: true, client_protocol: 2, tombstones: [], tables: { singles: [{ id: 'c0', data: serverCard('c0'), row_version: 3, updated_at: STAMP }],
    slabs: [], sales: [], etbs: [], booster_boxes: [], booster_packs: [], ebay_purchases: [], trash: [] } } });
  app.ctx._syncPullLoaded = false;
  app.ctx._syncDiagnostics.failures = {};
  const armed = () => app.timers.list().filter(timer => timer.delay === 2000).length;
  const before = armed();
  await app.ctx.initDB();
  assert.equal(app.ctx._syncDiagnostics.failures.read, undefined);
  assert.equal(armed(), before + 1, 'the retry of queued rows is armed');
});

test('saveAllToSupabase sends at most 100 rows in one request, the most the server accepts', async () => {
  const world = browser();
  const app = await world.tab(makeSeed({ singles: cards(250) }));
  await app.ctx.saveAllToSupabase();
  assert.deepEqual(world.server.requests.map(request => request.operations.length), [100, 100, 50]);
  assert.equal(world.server.saved.size, 250);
  assert.ok(app.ctx.DB.singles.every(row => row._serverVersion === 4));
});

// ── Round 2: the cached copies of confirmed snapshots, Retry sync and the storage notice ──
const VERSIONS = 'pokeinv_versions';
// Only the two newest entries of the list keep a cached copy, so the confirmed ones are dated after everything else here.
const LATEST = 9000000000000;
const blob = (id, extra, size = 40000) => ({ id, name: id, ts: 5000, data: id + '-' + 'z'.repeat(size), ...extra });
const confirmed = (id, size) => blob(id, { ts: LATEST, _serverVersion: 1 }, size);
const storedVersion = (world, id) => JSON.parse(world.storage.getItem(VERSIONS)).find(version => version.id === id);

// Storage full of two confirmed snapshots, beside a legacy unconfirmed one and a pending upload. No IndexedDB, so nothing else can give way.
async function fullOfSnapshots(count, stale) {
  const world = browser({ idb: null, server: fakeServer(stale) });
  world.storage.setItem(VERSIONS, JSON.stringify([confirmed('confirmed1'), confirmed('confirmed2'), blob('legacy')]));
  const app = await world.tab(makeSeed({ singles: cards(count) }));
  world.server.online = false;
  await app.ctx._saveVersionWithName('pending backup');
  world.server.online = true;
  for (const row of app.ctx.DB.singles) app.edit(row.id, { notes: 'typed here' });
  app.ctx.saveData();
  fillUp(world.storage);
  assert.deepEqual(['confirmed1', 'confirmed2', 'legacy'].map(id => storedVersion(world, id).data.length), [40011, 40011, 40007]);
  return { world, app, pending: keysOf(world.storage, UPLOAD).map(key => [key, world.storage.getItem(key)]) };
}

test('storage full of confirmed snapshots: a flush pushes their copies out, settles, and leaves unconfirmed and pending ones alone', async () => {
  const { world, app, pending } = await fullOfSnapshots(8, { c1: serverCard('c1', { notes: 'saved on the phone' }), c2: serverCard('c2', { notes: 'typed here' }) });
  assert.equal(pending.length, 1);
  await app.flush();
  assert.deepEqual(app.waiting(), [], 'the really different row, the identical one and the rest are all settled');
  assert.equal(app.row('c1').notes, 'saved on the phone');
  assert.equal(app.copies().length, 1);
  assert.equal(app.ctx._syncDiagnostics.failures.local, undefined);
  for (const id of ['confirmed1', 'confirmed2']) assert.deepEqual(storedVersion(world, id), { id, name: id, ts: LATEST, _serverVersion: 1 }, 'the entry stays, its cached copy goes');
  assert.equal(storedVersion(world, 'legacy').data, blob('legacy').data);
  assert.deepEqual(keysOf(world.storage, UPLOAD).map(key => [key, world.storage.getItem(key)]), pending);
  const later = await world.tab();
  assert.ok(later.ctx.loadVersions().find(version => version.name === 'pending backup').data);
  assert.equal(later.ctx.loadVersions().find(version => version.id === 'legacy').data, blob('legacy').data);
});

test('each write a sync depends on makes that room by itself', async () => {
  const writes = {
    'the inventory cache': app => { app.row('c0').notes += 'longer'; assert.equal(app.ctx._persistInventoryCacheDirect('x'), true); },
    'the server versions': app => {
      const row = app.row('c0'), beforeJson = JSON.stringify(row);
      assert.equal(app.ctx._persistServerStamps([{ key: 'singles', id: 'c0', beforeJson, version: 1000, ts: STAMP }], 'test'), true);
    },
    'a conflict copy': app => assert.equal(app.ctx.clLog('conflict', 'singles', 'c0', 'x'), true),
    'a dirty marker': app => {
      app.edit('c0', { notes: 'typed at the last moment' });
      assert.ok(keysOf(app.localStorage, MARKER).some(key => app.localStorage.getItem(key).includes('typed at the last moment')));
    },
    'a deletion from the server': app => assert.equal(app.ctx._persistServerTombstones([{ table: 'singles', id: 'x', row_version: 2, deleted_at: STAMP }]), true),
    'a queued transaction': app => assert.ok(app.ctx._queueMutationGroup([app.ctx._upsertOperation('singles', app.row('c0'))])),
  };
  for (const [name, write] of Object.entries(writes)) {
    const { world, app } = await fullOfSnapshots(2);
    write(app);
    assert.equal(storedVersion(world, 'confirmed1').data, undefined, name);
    assert.equal(storedVersion(world, 'legacy').data, blob('legacy').data, name);
  }
});

test('with nothing left to push out, hundreds of failed writes do not go through the snapshot list again', async () => {
  const count = 200;
  const { world, app } = await fullOfSnapshots(count, Object.fromEntries(cards(count).map(row => [row.id, serverCard(row.id, { notes: 'phone' })])));
  app.ctx._evictVersionBlobsFromLS();
  fillUp(world.storage);
  let read = 0;
  const parse = app.ctx.JSON.parse;
  app.ctx.JSON.parse = (text, ...rest) => { if (text === world.storage.getItem(VERSIONS)) read++; return parse(text, ...rest); };
  await app.ctx._flushDirtyToSupabase();
  app.ctx.JSON.parse = parse;
  assert.equal(app.waiting().length, count, 'no room, so every row waits');
  assert.equal(read, 0);
  assert.equal(app.ctx._syncDiagnostics.failures.local.detail, 'Conflict copy could not be saved');
});

test('pushing copies out keeps an unconfirmed snapshot that only this tab still holds', async () => {
  const world = browser({ idb: null });
  world.storage.setItem(VERSIONS, JSON.stringify([confirmed('confirmed')]));
  const app = await world.tab(makeSeed({ singles: cards(1) }));
  world.server.online = false;
  const version = await app.ctx._saveVersionWithName('unsent');
  world.storage.removeItem(UPLOAD + version.id); // lost by the browser
  assert.equal(app.ctx._evictVersionBlobsFromLS(), true);
  assert.equal(app.ctx.loadVersions().find(item => item.id === version.id).data, version.data);
  assert.equal(app.ctx.loadVersions().find(item => item.id === 'confirmed').data, undefined);
});

test('copies pushed out are not cached again by the next backup, here or after a reload, until 30 days have passed', async () => {
  const world = browser({ idb: null });
  const app = await world.tab(makeSeed({ singles: cards(1) }));
  const full = () => JSON.parse(world.storage.getItem(VERSIONS)).filter(version => version._serverVersion && version.data).map(version => version.name);
  for (const name of ['first', 'second']) await app.ctx._saveVersionWithName(name);
  assert.deepEqual(full().sort(), ['first', 'second']);
  fillUp(world.storage);
  app.edit('c0', { notes: 'typed at the last moment' });
  world.storage.limit = Infinity;
  assert.deepEqual(full(), []);
  await app.ctx._saveVersionWithName('next day');
  assert.deepEqual(full(), []);
  const later = await world.tab();
  await later.ctx._saveVersionWithName('after a reload');
  assert.deepEqual(full(), []);
  setClock(later, new Date(Date.now() + 31 * 86400000).toISOString());
  await later.ctx._saveVersionWithName('next month');
  assert.deepEqual(full(), ['next month', 'after a reload']);
});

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

test('Retry sync makes room before it merges the cloud copy, and a merge that still cannot be saved sends nothing', async () => {
  const local = card('c0', { notes: 'typed here' });
  for (const movable of [true, false]) {
    const world = browser({ server: rowServer({ 'singles/c0': { data: serverCard('c0'), row_version: 3 }, 'singles/new': { data: serverCard('new', { notes: 'n'.repeat(500) }), row_version: 1 } }) });
    world.server.online = false;
    const app = await world.tab(makeSeed({ singles: [local] }));
    app.edit('c0', { notes: 'typed here' });
    if (movable) addCopy(world.storage, 'old', 'x'.repeat(5000));
    fillUp(world.storage);
    world.server.online = true;
    const marker = keysOf(world.storage, MARKER).map(key => world.storage.getItem(key));
    await app.ctx.retrySyncDiagnostics();
    await app.idle();
    if (movable) {
      assert.deepEqual(app.waiting(), []);
      assert.equal(world.server.data('singles/c0').notes, 'typed here');
      assert.equal(app.row('new').notes.length, 500);
      assert.equal(app.ctx._syncDiagnostics.failures.local, undefined);
      assert.deepEqual(app.copies(), ['old']);
    } else {
      assert.equal(world.server.data('singles/c0').notes, undefined, 'the queued edit was not sent');
      assert.deepEqual(app.waiting(), ['c0']);
      assert.deepEqual(keysOf(world.storage, MARKER).map(key => world.storage.getItem(key)), marker);
      assert.equal(app.ctx._syncDiagnostics.failures.local.detail, 'Cloud refresh could not be applied locally');
    }
  }
});

test('the storage notice goes when a copy or the cache is saved again, not when the cloud answers, and stays while a row still waits for room', async () => {
  const world = browser({ idb: null, server: fakeServer({ c0: serverCard('c0', { notes: 'phone' }) }) });
  const app = await world.tab(makeSeed({ singles: cards(3) }));
  const notice = () => (app.ctx._syncDiagnostics.failures.local || {}).detail;
  const failed = () => app.ctx._syncDiagRecordFailure('local', 'Conflict copy could not be saved');
  failed();
  assert.equal((await app.ctx._syncMutate([app.ctx._upsertOperation('singles', app.row('c2'))], app.ctx._newMutationId())).ok, true);
  assert.equal(notice(), 'Conflict copy could not be saved', 'a cloud save proves nothing about this browser');
  app.ctx.clLog('conflict', 'singles', 'c1', 'x');
  assert.equal(notice(), undefined, 'a conflict copy does');
  failed();
  assert.equal(app.ctx._persistInventoryCacheDirect('x'), true);
  assert.equal(notice(), undefined, 'and so does the inventory cache');
  fillUp(world.storage);
  app.row('c2').notes = 'no room for this';
  assert.equal(app.ctx._persistInventoryCacheDirect('Conflict recovery could not be saved'), false);
  assert.equal(notice(), 'Conflict recovery could not be saved', 'a cache that did not save is a storage notice, whatever it was saving');
  world.storage.limit = Infinity;
  assert.equal(app.ctx._persistInventoryCacheDirect('x'), true);
  assert.deepEqual(Object.keys(app.ctx._syncDiagnostics.failures).filter(key => key !== 'read'), [], 'so it goes with the next save');

  for (const row of app.ctx.DB.singles) app.edit(row.id, { notes: 'typed here' });
  app.ctx.saveData();
  fillUp(world.storage);
  await app.flush();
  assert.deepEqual(app.waiting(), ['c0'], 'the other rows were saved here too, in the room they already had');
  assert.equal(notice(), 'Conflict copy could not be saved', 'and that is no proof for the row that is stuck');
  world.storage.limit = Infinity;
  await app.flush();
  assert.deepEqual(app.waiting(), []);
  assert.equal(notice(), undefined);
});

test('an old storage notice goes at the next start-up that saves the inventory', async () => {
  const world = browser({ idb: null, server: rowServer({ 'singles/c0': { data: serverCard('c0'), row_version: 3 } }) });
  const app = await world.tab(makeSeed({ singles: cards(1) }));
  app.ctx._syncDiagRecordFailure('local', 'Conflict copy could not be saved');
  assert.equal((await world.tab()).ctx._syncDiagnostics.failures.local, undefined);
});

// The live incident of 29/12/2026: 520 rows waiting, storage full of two confirmed snapshots, old conflict copies and one pending upload.
async function incident() {
  const world = browser({ server: rowServer({}) });
  await world.tab(makeSeed({})); // opened before, so the small keys each start writes are there and need no room
  const kinds = { singles: 230, slabs: 60, ebayPurchases: 230 };
  const tableOf = { singles: 'singles', slabs: 'slabs', ebayPurchases: 'ebay_purchases' };
  const db = { singles: [], slabs: [], ebayPurchases: [] }, mirror = { _revisions: {} }, rows = {}, lost = [];
  let clock = 1000;
  for (const [key, count] of Object.entries(kinds)) {
    mirror[key] = [];
    mirror._revisions[key] = {};
    for (let index = 0; index < count; index++) {
      const id = key + index, token = 'before:' + key + index;
      const name = { singles: { name: 'Card ' + id, qty: 1 }, slabs: { name: 'Slab ' + id, grader: 'PSA', grade: '10' }, ebayPurchases: { product: 'Parcel ' + id, status: 'Completed', totalSgd: 12, priceUsd: 9 } }[key];
      const row = { id, ...name, notes: 'typed here ' + id, _serverVersion: 3, _updatedAt: STAMP };
      const { id: _id, _serverVersion, _updatedAt, ...data } = row;
      // Every tenth row was changed on another device, every seventh was saved there with the same bytes.
      if (index % 10 === 3) { rows[tableOf[key] + '/' + id] = { data: { ...data, notes: 'saved on the phone' }, row_version: 5 }; lost.push(row); }
      else rows[tableOf[key] + '/' + id] = index % 7 === 0 ? { data, row_version: 4 } : { data: { ...data, notes: 'before' }, row_version: 3 };
      db[key].push(row);
      mirror[key].push(id);
      mirror._revisions[key][id] = [token];
      world.storage.setItem(MARKER + token, JSON.stringify({ table: key, id, token, owner: 'before', createdAt: clock++, rowJson: JSON.stringify(row) }));
    }
  }
  world.server = rowServer(rows);
  world.storage.setItem('pokeinventory_v3', JSON.stringify(makeSeed(db)));
  world.storage.setItem('pokeinv_dirty_v1', JSON.stringify(mirror));
  world.old = Array.from({ length: 80 }, (_, index) => 'old' + index);
  world.old.forEach(id => addCopy(world.storage, id, 'x'.repeat(1500)));
  const data = JSON.stringify(makeSeed(db)), version = { id: 'waiting', name: 'waiting', ts: 6000, data };
  world.upload = { mutation_id: '12345678-1234-4234-8234-123456789abc', version, operation: { type: 'upsert', table: 'versions', id: 'waiting', expected_version: 0, data: { name: 'waiting', ts: 6000, data } } };
  world.storage.setItem(UPLOAD + 'waiting', JSON.stringify(world.upload));
  world.fill = () => {
    world.storage.limit = Infinity;
    world.storage.setItem(VERSIONS, JSON.stringify([confirmed('confirmed1', data.length), confirmed('confirmed2', data.length), { id: 'waiting', name: 'waiting', ts: 6000, _pendingUpload: true }]));
    fillUp(world.storage);
  };
  world.storage.setItem('_kjrSyncDiagnosticsV1', JSON.stringify({ schema: 1, installationRef: 'KJR-ABCDEFGH', successes: {}, retryReview: null,
    failures: { local: { at: 1000, code: 'sync_failure', detail: 'Conflict copy could not be saved' } } }));
  world.lost = lost;
  world.fill();
  return world;
}

for (const [way, vault] of [['a reload', true], ['Retry sync', true], ['a reload', false], ['Retry sync', false]]) {
  test('the live incident ends with nothing waiting and nothing lost after ' + way + (vault ? '' : ', without IndexedDB'), async () => {
    const world = await incident();
    const { idb } = world;
    let app;
    if (!vault) world.idb = null;
    if (way === 'a reload') {
      app = await world.tab();
      await app.settle(1500);
      assert.equal(app.timers.flush(timer => timer.delay === 2000) > 0, true, 'start-up arms the retry of queued rows');
    } else {
      // The tab was opened while the cloud and the vault were away, so nothing has moved, and another tab has filled the storage again since.
      world.server.online = false;
      idb.fail.open = 'error';
      app = await world.tab();
      assert.equal(app.ctx._syncDiagPendingSnapshot().totals.dirty, 520);
      world.fill();
      idb.fail.open = null;
      world.server.online = true;
      await app.ctx.retrySyncDiagnostics();
    }
    await app.settle(1500);

    const pending = plain(app.ctx._syncDiagPendingSnapshot());
    assert.deepEqual([pending.total, pending.unknown], [0, []], 'the queue is empty');
    assert.deepEqual(keysOf(world.storage, MARKER), []);
    assert.equal(app.ctx._syncDiagnostics.failures.local, undefined, 'no storage notice');
    assert.equal(app.ctx._syncDiagIndicatorState(app.ctx._syncStatus), 'ok');
    assert.equal(world.server.data('singles/singles1').notes, 'typed here singles1');
    assert.equal(world.server.data('ebay_purchases/ebayPurchases229').notes, 'typed here ebayPurchases229');
    assert.equal(app.row('slabs3', 'slabs').notes, 'saved on the phone');

    world.storage.removeItem('pokeinv_changelog');
    const later = await world.tab();
    const log = plain(later.ctx.clLoad());
    const lead = 'server copy kept, attempted local change preserved here using the latest local bytes: ';
    const kept = new Map(log.filter(entry => entry.extra.startsWith(lead)).map(entry => JSON.parse(entry.extra.slice(lead.length))).map(row => [row.id, row]));
    assert.equal(world.lost.length, 52);
    assert.deepEqual([...kept.keys()].sort(), world.lost.map(row => row.id).sort(), 'one copy for each edit that lost, none for the identical rows');
    for (const { _serverVersion, _updatedAt, ...row } of world.lost) assert.deepEqual(kept.get(row.id), row);
    assert.deepEqual(world.old.filter(id => !log.some(entry => entry.id === id)), [], 'the older copies too');
    const version = later.ctx.loadVersions().find(item => item.id === 'waiting');
    if (version._serverVersion) assert.equal(world.server.data('versions/waiting').data, world.upload.version.data);
    else assert.deepEqual(plain(later.ctx._pendingVersionUploads()), [world.upload]);
    assert.equal(later.ctx._syncDiagnostics.failures.local, undefined);
    assert.deepEqual(['confirmed1', 'confirmed2'].map(id => storedVersion(world, id)._serverVersion), [1, 1]);
  });
}
