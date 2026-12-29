'use strict';
// PKMN-111, v4.19: a start that uploads the waiting rows must also get them off the list on disk, or the next one queues them all again. Storage
// counts bytes as Safari does (tests/vault-fakes.js), so one dash in a text doubles what the whole text costs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeSeed, plain, syncRequest } = require('./harness.js');
const { STAMP, card, cards, keysOf, fakeServer, serverCard, rowServer, browser } = require('./vault-fakes.js');

const INVENTORY = 'pokeinventory_v3', LIST = 'pokeinv_dirty_v1', VERSIONS = 'pokeinv_versions', DIAGNOSTICS = '_kjrSyncDiagnosticsV1';
const MARKER = 'pokeinv_dirty_v2:', RECOVERY = 'pokeinv_conflict_recovery_v1:', UPLOAD = 'pokeinv_version_upload:', DATA = 'pokeinv_version_data:';
const LIMIT = 5 * 1024 * 1024;
const WIDE = /[\u0100-\uffff]/;
const TABLE = { singles: 'singles', slabs: 'slabs', ebayPurchases: 'ebay_purchases' };
const cloudOf = ({ id, _serverVersion, _updatedAt, ...data }) => data;
const listed = world => { const list = JSON.parse(world.storage.getItem(LIST) || '{}'); return Object.keys(TABLE).flatMap(key => list[key] || []); };
const queued = app => plain(app.ctx._syncDiagPendingSnapshot()).total;
const failuresOf = app => plain(app.ctx._syncDiagnostics.failures);
const uploadOf = (id, data) => ({ mutation_id: '12345678-1234-4234-8234-123456789abc', version: { id, name: id, ts: 6000, data },
  operation: { type: 'upsert', table: 'versions', id, expected_version: 0, data: { name: id, ts: 6000, data } } });

// The live state of 29/12/2026. One start is what the page does by itself: hydrate, make room, pull, and send what waits two seconds later.
async function realSize({ snapshots = true } = {}) {
  const world = browser({ server: rowServer({}) });
  await world.tab(makeSeed({})); // opened before, so the small keys are there
  const history = index => Array.from({ length: 6 }, (_, day) => ({ date: '2026-12-' + (10 + day), price: 10 + index + day, unit: 'USD', source: 'TCGdex (TCGplayer)', confidence: 'high' }));
  const db = {
    singles: Array.from({ length: 1000 }, (_, index) => card('single' + index, { notes: 'newer edit of single' + index, priceHistory: history(index) })),
    slabs: Array.from({ length: 150 }, (_, index) => card('slab' + index, { grader: 'PSA', grade: '10', notes: 'kept here', priceHistory: history(index) })),
    ebayPurchases: Array.from({ length: 300 }, (_, index) => ({ id: 'parcel' + index, product: 'Parcel ' + index, status: 'Completed', totalSgd: 12, priceUsd: 9, notes: 'kept here',
      _serverVersion: 3, _updatedAt: STAMP })),
  };
  for (let index = 0; index < 6; index++) db.singles[500 + index].notes = 'dash \u2014 caf\u00e9';
  const spare = 1255937 - JSON.stringify(makeSeed(db)).length;
  db.singles.forEach(row => { row.binder = 'x'.repeat(Math.floor(spare / 1000) - 12); });
  const collection = JSON.stringify(makeSeed(db));

  const list = { singles: [], slabs: [], ebayPurchases: [], _revisions: { singles: {}, slabs: {} } }, markers = [], rows = {}, lost = [];
  for (const [key, table] of Object.entries(TABLE)) for (const row of db[key]) rows[table + '/' + row.id] = { data: cloudOf(row), row_version: 3 };
  const waits = (key, row, index) => {
    list[key].push(row.id);
    // Every tenth was changed on another device, every seventh was saved there with the same bytes.
    if (index % 10 === 3) { rows[TABLE[key] + '/' + row.id] = { data: { ...cloudOf(row), notes: 'saved on the phone' }, row_version: 5 }; lost.push(row); }
    else rows[TABLE[key] + '/' + row.id] = index % 7 === 0 ? { data: cloudOf(row), row_version: 4 } : { data: { ...cloudOf(row), notes: 'before' }, row_version: 3 };
  };
  db.ebayPurchases.slice(0, 234).forEach((row, index) => waits('ebayPurchases', row, index)); // ids alone, no markers
  db.slabs.slice(0, 25).forEach((row, index) => { waits('slabs', row, index); list._revisions.slabs[row.id] = ['tab_gone:' + index]; }); // a token whose marker never fitted
  db.singles.slice(0, 240).forEach((row, index) => {
    waits('singles', row, index);
    const older = { ...row, notes: 'older edit of ' + row.id };
    lost.push(older);
    list._revisions.singles[row.id] = ['tab_a:' + index, 'tab_b:' + index];
    markers.push(['tab_a:' + index, 1000 + index, older], ['tab_b:' + index, 5000 + index, row]);
  });
  world.server = rowServer(rows);
  world.storage.limit = Infinity;
  world.storage.setItem(INVENTORY, collection);
  world.storage.setItem(LIST, JSON.stringify(list));
  markers.forEach(([token, createdAt, row]) => world.storage.setItem(MARKER + token,
    JSON.stringify({ table: 'singles', id: row.id, token, owner: token.split(':')[0], createdAt, rowJson: JSON.stringify(row) })));
  world.copies = Array.from({ length: 60 }, (_, index) => ({ id: 'cl_old' + index, ts: 1000, action: 'conflict', table: 'singles', detail: 'old \u2014 ' + index, extra: 'x'.repeat(900) }));
  world.copies.forEach(copy => world.storage.setItem(RECOVERY + copy.id, JSON.stringify(copy)));
  if (snapshots) {
    world.snapshot = { id: 'v_unconfirmed', name: 'Before import', ts: 5000, data: collection };
    world.upload = uploadOf('v_pending', collection);
    world.storage.setItem(VERSIONS, JSON.stringify([{ id: 'v_pending', name: 'v_pending', ts: 6000, _pendingUpload: true }, world.snapshot]));
    world.storage.setItem(UPLOAD + 'v_pending', JSON.stringify(world.upload));
  }
  world.storage.setItem(DIAGNOSTICS, JSON.stringify({ schema: 1, installationRef: 'KJR-ABCDEFGH', successes: { read: 900, write: 900 }, retryReview: null, failures: {
    local: { at: 1000, code: 'sync_failure', detail: 'Conflict copy could not be saved' }, delete: { at: 1000, code: 'sync_failure', detail: 'Conflict recovery could not be saved' } } }));
  world.storage.limit = LIMIT;
  world.lost = lost;
  world.start = async () => {
    const app = await world.tab();
    await app.settle(2500);
    app.atStart = queued(app);
    app.timers.flush(timer => timer.delay === 2000);
    await app.settle(2500);
    return app;
  };
  return world;
}


const text = value => JSON.stringify(plain(value));
// Nothing of what waited or lost may be gone: each losing edit is in the Changelog, each snapshot can be restored, each upload is there or sent.
function nothingLost(world, app) {
  const log = app.ctx.clLoad().map(entry => entry.extra), rows = [];
  for (const extra of log) {
    if (extra.includes('preserved older snapshots: ')) JSON.parse(extra.slice(extra.indexOf('snapshots: ') + 11)).forEach(item => rows.push(item.rowJson));
    else if (extra.includes('latest local bytes: ')) rows.push(extra.slice(extra.indexOf('bytes: ') + 7));
  }
  keysOf(world.storage, MARKER).forEach(key => rows.push(JSON.parse(world.storage.getItem(key)).rowJson));
  JSON.parse(world.storage.getItem(INVENTORY)).slabs.concat(JSON.parse(world.storage.getItem(INVENTORY)).ebayPurchases).forEach(row => rows.push(JSON.stringify(row)));
  const kept = new Set(rows.map(row => JSON.stringify(cloudOf(JSON.parse(row)))));
  assert.deepEqual(world.lost.filter(row => !kept.has(JSON.stringify(cloudOf(row)))).map(row => row.notes), [], 'every losing edit is still readable');
  const ids = new Set(app.copies());
  assert.deepEqual(world.copies.filter(copy => !ids.has(copy.id)).map(copy => copy.id), [], 'the older copies too');
  if (!world.snapshot) return;
  assert.equal(app.ctx.loadVersions().find(version => version.id === world.snapshot.id).data, world.snapshot.data, 'the unconfirmed snapshot');
  assert.deepEqual(plain(app.ctx._pendingVersionUploads()), [world.upload], 'the pending upload, under its own mutation id');
}

for (const [name, idb, snapshots] of [['with IndexedDB', true, true], ['without IndexedDB, when its rewritten entries fit', false, false]]) {
  test('the live state is settled by one start, and the next one begins at zero, ' + name, async () => {
    const world = await realSize({ snapshots });
    if (!idb) world.idb = null;
    assert.ok(snapshots === (world.storage.used() > LIMIT), 'with the snapshots the storage starts over its limit, where a shorter value is refused too');
    const first = await world.start();
    assert.equal(first.atStart, 499);
    assert.equal(queued(first), 0, 'nothing waits in memory');
    assert.deepEqual([listed(world), keysOf(world.storage, MARKER)], [[], []], 'nor on disk');
    assert.equal(first.ctx._syncDiagIndicatorState('ok'), 'ok');
    assert.equal(world.server.data('ebay_purchases/parcel1').notes, 'kept here');
    assert.equal(first.row('single3').notes, 'saved on the phone');
    nothingLost(world, first);
    assert.ok(world.storage.used() < 2.5 * 1024 * 1024);

    const second = await world.start();
    assert.equal(second.atStart, 0);
    assert.equal(queued(second), 0);
    assert.deepEqual(failuresOf(second), {});
    assert.deepEqual(second.toasts, []);
    nothingLost(world, second);
    assert.equal(second.row('single500').notes, 'dash \u2014 caf\u00e9');
  });
}

test('without IndexedDB two full snapshots cannot be made to fit: nothing is lost, nothing is ticked off, and the notice says so', async () => {
  const world = await realSize();
  world.idb = null;
  const before = new Map(world.storage._store);
  for (const start of [1, 2]) {
    const app = await world.start();
    assert.equal(app.atStart, 499, 'start ' + start);
    assert.equal(queued(app), 499);
    assert.equal(app.ctx._syncDiagIndicatorState('ok'), 'error');
    nothingLost(world, app);
  }
  for (const key of [INVENTORY, LIST, VERSIONS, UPLOAD + 'v_pending', ...keysOf(world.storage, MARKER), ...keysOf(world.storage, RECOVERY)]) assert.equal(world.storage.getItem(key), before.get(key));
});

// ── 1. Narrow text ──
test('everything sizeable is stored without a character that doubles its cost, and reads back the same', async () => {
  const dash = '\u2014 \u30d4\u30ab\u30c1\u30e5\u30a6 \ud83d\ude00 caf\u00e9 "\\"';
  const world = browser({ server: fakeServer({ c0: serverCard('c0', { notes: dash + ' phone' }) }) });
  const app = await world.tab(makeSeed({ singles: [...cards(4), card('c\u2014')].map(row => ({ ...row, name: dash + row.id })) }));
  world.idb.fail.open = 'error'; // so the copies stay where they can be seen
  app.edit('c0', { notes: dash });
  app.edit('c\u2014', { notes: dash });
  app.ctx.saveData();
  const row = app.row('c2');
  app.ctx._queuePendingTrash({ id: 'trash1', data: { originalTable: 'singles', originalId: 'c2', item: plain(row) } });
  app.ctx._queuePendingDelete('singles', dash);
  app.ctx._persistServerTombstones([{ table: 'singles', id: dash, row_version: 2, deleted_at: STAMP }]);
  app.ctx._queueMutationGroup([app.ctx._upsertOperation('singles', row)]);
  app.ctx.clLog('edit', 'singles', dash, dash);
  app.ctx.clLog('conflict', 'singles', dash, dash);
  app.ctx.DB.trash = [{ id: 'trash2', data: { originalTable: 'singles', originalId: 'c9', item: plain(row) } }];
  assert.equal(app.ctx._saveLocalTrash(), true);
  world.server.online = false;
  await app.ctx._saveVersionWithName(dash);
  app.ctx.kjrImgMapLoad().x = { b: 'https://example.test', s: dash };
  app.ctx.kjrImgMapSave();
  app.ctx.kjrImgMapFlush();
  const own = [INVENTORY, LIST, VERSIONS, 'pokeinv_changelog', '_kjrPendingTrashWrites', '_kjrLocalTrash', '_kjrServerTombstonesV1', '_kjrMutationGroupsV2', '_kjrDeleteStateV2', 'kjr_card_images',
    ...[MARKER, RECOVERY, UPLOAD, '_kjrMutationGroupV2:'].flatMap(prefix => { const keys = keysOf(world.storage, prefix); assert.ok(keys.length, prefix); return keys; })];
  for (const key of own) {
    const raw = world.storage.getItem(key);
    assert.ok(raw && raw.includes('\\u2014'), key + ' holds the dash, escaped');
    assert.equal(WIDE.test(raw), false, key);
  }
  assert.equal(JSON.parse(world.storage.getItem(INVENTORY)).singles[0].notes, dash);
  assert.equal(JSON.parse(world.storage.getItem('kjr_card_images')).x.s, dash);
  assert.equal(app.ctx.clLoad().find(entry => entry.action === 'conflict').extra, dash);
  assert.equal(app.ctx._pendingVersionUploads()[0].version.name, dash);
});

test('a text that was wide is made anew, Safari goes on counting 2 bytes a character for one cut from it', async () => {
  const world = browser();
  const app = await world.tab(makeSeed({}));
  const decoded = [];
  app.sandbox.TextDecoder = class extends TextDecoder { decode(bytes) { const made = super.decode(bytes); decoded.push(made); return made; } };
  assert.equal(app.ctx._storageJson({ a: '\u2014' }), '{"a":"\\u2014"}');
  assert.deepEqual(decoded, ['{"a":"\\u2014"}']);
});

test('the entries start rewrites are the ones the app keeps under those names', async () => {
  const { ctx } = await browser().tab(makeSeed({}));
  const names = ['STORAGE_KEY', 'DIRTY_LS_KEY', 'VER_KEY', 'CL_KEY', 'PENDING_TRASH_KEY', 'LOCAL_TRASH_KEY', 'SERVER_TOMBSTONES_KEY', 'PENDING_MUTATION_GROUPS_KEY', 'DELETE_STATE_V2_KEY',
    'PENDING_DEL_KEY', 'CONFIRMED_DEL_KEY', 'KJR_IMG_KEY', 'KJR_SLAB_LINK_KEY'];
  assert.deepEqual(plain(ctx.OWN_JSON_KEYS), names.map(name => ctx[name]));
  assert.deepEqual(plain(ctx.OWN_JSON_PREFIXES), ['DIRTY_V2_PREFIX', 'CL_RECOVERY_PREFIX', 'VER_PENDING_PREFIX', 'PENDING_MUTATION_GROUP_KEY_PREFIX'].map(name => ctx[name]));
});

test('start rewrites wide entries first of all, one by one, and only what it can read, compare and still finds unchanged', async () => {
  const world = browser();
  await world.tab(makeSeed({}));
  const wide = value => JSON.stringify({ dash: '\u2014', value });
  const set = (key, raw) => world.storage.setItem(key, raw);
  set('pokeinv_changelog', JSON.stringify([{ id: 'a', ts: 1, action: 'edit', table: '', detail: '\u2014', extra: '' }]));
  set('_kjrLocalTrash', JSON.stringify([]));
  set('kjr_card_images', '{"broken": "\u2014');
  set('kjr_slab_card_ids', wide(1));
  set('kujira_portfolio_notes', wide('another app on the same site'));
  set('_kjrMutationCancelV1:x', wide('known by its exact text'));
  const before = new Map(world.storage._store);
  const real = world.storage.setItem, get = world.storage.getItem, writes = [];
  let reads = 0;
  world.storage.getItem = key => (key === 'kjr_slab_card_ids' && ++reads > 2 ? wide('another tab has written') : get(key));
  world.storage.setItem = (key, value) => { writes.push(key); real(key, value); };
  await world.tab();
  world.storage.getItem = get;
  assert.equal(writes[0], 'pokeinv_changelog');
  assert.equal(world.storage.getItem('pokeinv_changelog'), before.get('pokeinv_changelog').replace('\u2014', '\\u2014'));
  for (const key of ['kjr_card_images', 'kjr_slab_card_ids', 'kujira_portfolio_notes', '_kjrMutationCancelV1:x']) assert.equal(world.storage.getItem(key), before.get(key), key);
});

test('the entry that saves most is rewritten first, it may be the only one that brings the storage under its limit', async () => {
  const world = browser();
  await world.tab(makeSeed({}));
  world.storage.setItem('pokeinv_changelog', JSON.stringify([{ id: 'a', ts: 1, action: 'edit', table: '', detail: '\u2014'.padEnd(500, 'x'), extra: '' }]));
  world.storage.setItem(INVENTORY, JSON.stringify(makeSeed({ singles: [card('c0', { notes: '\u2014'.padEnd(5000, 'x') })] })));
  world.storage.limit = world.storage.used() - 4000;
  await world.tab();
  for (const key of [INVENTORY, 'pokeinv_changelog']) assert.equal(WIDE.test(world.storage.getItem(key)), false, key);
});

test('a rewrite that does not fit leaves the original, and is done once there is room', async () => {
  const world = browser();
  await world.tab(makeSeed({ singles: cards(3) }));
  world.storage.limit = Infinity;
  const collection = JSON.stringify(makeSeed({ singles: cards(3).map(row => ({ ...row, notes: '\u2014' })) }));
  world.storage.setItem(INVENTORY, collection);
  world.storage.setItem('something_else', 'x'.repeat(5000));
  world.storage.limit = world.storage.used() - 5000;
  world.server.online = false;
  const app = await world.tab();
  assert.equal(world.storage.getItem(INVENTORY), collection);
  world.storage.removeItem('something_else');
  await app.ctx._vaultMakeRoom();
  assert.equal(world.storage.getItem(INVENTORY), collection.replaceAll('\u2014', '\\u2014'));
});

for (const place of ['localStorage', 'the vault', 'both, one of them rewritten']) {
  test('an upload v4.18 wrote in the wide form goes up under its own id and is then gone everywhere, found in ' + place, async () => {
    const world = browser({ server: rowServer({}) });
    await world.tab(makeSeed({}));
    const upload = uploadOf('v_old', '{"singles":[{"name":"\u2014"}]}'), key = UPLOAD + 'v_old', raw = JSON.stringify(upload);
    world.idb.vault().set('kept', 'x');
    if (place !== 'localStorage') world.idb.vault().set(key, raw);
    if (place !== 'the vault') { world.storage.setItem(key, raw); world.idb.fail.abort = true; }
    const app = await world.tab();
    world.idb.fail.abort = false;
    assert.deepEqual(plain(app.ctx._pendingVersionUploads()), [upload]);
    const sent = [], fetch = app.sandbox.fetch;
    app.sandbox.fetch = (url, options) => { if (String(url).includes('mutate')) sent.push(syncRequest(options).mutation_id); return fetch(url, options); };
    assert.equal(await app.ctx._flushPendingVersionUploads(), true);
    await app.idle();
    assert.deepEqual(sent, [upload.mutation_id]);
    assert.equal(world.server.data('versions/v_old').data, upload.version.data);
    assert.deepEqual([world.storage.getItem(key), [...world.idb.vault().keys()]], [null, ['kept']]);
    assert.deepEqual(plain((await world.tab()).ctx._pendingVersionUploads()), []);
  });
}

// ── 2. The list of unsent rows ──
// Rows that wait with no marker, in a storage that something unmovable has filled to the last byte.
async function fullOfOther(stale = {}) {
  const world = browser({ server: fakeServer(stale) });
  world.server.online = false;
  await world.tab(makeSeed({ singles: cards(40) }));
  world.storage.setItem(LIST, JSON.stringify({ singles: cards(40).map(row => row.id) }));
  world.storage.setItem('something_else', 'x'.repeat(60000));
  world.storage.limit = world.storage.used();
  return world;
}
// refuse: the browser takes no write of the list, not even its removal
function refuseList(storage) {
  const { setItem, removeItem } = storage;
  storage.setItem = (key, value) => { if (key === LIST) throw new Error('QuotaExceededError'); setItem(key, value); };
  storage.removeItem = key => { if (key === LIST) throw new Error('SecurityError'); removeItem(key); };
  return () => Object.assign(storage, { setItem, removeItem });
}

test('uploaded rows leave the list on disk in a full storage', async () => {
  const world = await fullOfOther();
  const app = await world.tab();
  assert.equal(app.waiting().length, 40);
  world.server.online = true;
  await app.flush();
  assert.deepEqual([app.waiting(), listed(world)], [[], []]);
  assert.equal(app.ctx._syncDiagnostics.failures.local, undefined);
  assert.deepEqual((await world.tab()).waiting(), []);
});

test('in a full storage the list keeps every row that still waits', async () => {
  const world = await fullOfOther({ c1: serverCard('c1', { notes: 'phone' }), c2: serverCard('c2', { notes: 'phone' }) });
  const app = await world.tab();
  app.ctx.clLog = () => false; // the two stale rows cannot be settled
  world.server.online = true;
  await app.flush();
  assert.deepEqual(app.waiting(), ['c1', 'c2']);
  assert.deepEqual((await world.tab()).waiting(), ['c1', 'c2'], 'and only those begin the next start');
});

test('uploads of new rows are ticked off once the conflict copies made with them have moved, and otherwise the dialog says why not', async () => {
  for (const [slack, fits] of [[3250, true], [1000, false]]) {
    const world = browser({ server: fakeServer({ c0: serverCard('c0', { notes: 'phone' }) }) });
    const rows = [...cards(1), ...cards(40, 'new').map(({ _serverVersion, _updatedAt, ...row }) => row)]; // their first version stamps make the collection grow
    const app = await world.tab(makeSeed({ singles: rows }));
    rows.forEach(row => app.edit(row.id, { notes: 'mine' }));
    app.ctx.saveData();
    keysOf(world.storage, MARKER).forEach(key => world.storage.removeItem(key));
    world.storage.limit = world.storage.used() + slack;
    await app.flush();
    assert.deepEqual([app.waiting().length, listed(world).length], fits ? [0, 0] : [41, 41]);
    if (!fits) assert.match(app.ctx._syncDiagnostics.failures.local.detail, /cannot be ticked off here/);
  }
});

test('a list that is too long for the room left is written short', async () => {
  const world = await fullOfOther();
  const app = await world.tab();
  const list = Object.fromEntries(['singles', 'slabs', 'sales', 'etbs', 'boosterBoxes', 'boosterPacks', 'ebayPurchases'].map(key => [key, []]));
  const write = (ids, markers) => { list.singles = ids; assert.equal(app.ctx._writeDirtyList({ _revisions: { singles: { c0: ['a token '.repeat(400)] } }, ...list }, markers), true); };
  world.storage.limit = world.storage.used() + 100;
  write(['c0', 'c1', 'c2'], [{ table: 'singles', id: 'c1' }, { table: 'slabs', id: 'c2' }]);
  assert.equal(world.storage.getItem(LIST), '{"singles":["c0","c2"]}');
  write(['c0'], [{ table: 'singles', id: 'c0' }]);
  assert.equal(world.storage.getItem(LIST), null);
});

test('a list the browser will not change is not passed off as synced, and is put right by the next write that works', async () => {
  const world = await fullOfOther();
  const app = await world.tab();
  const allow = refuseList(world.storage);
  world.server.online = true;
  await app.flush();
  assert.deepEqual([app.waiting(), listed(world).length], [[], 40]);
  assert.match(app.ctx._syncDiagnostics.failures.local.detail, /still listed here and go up again after a reload/);
  assert.equal(app.ctx._syncDiagIndicatorState('ok'), 'error');
  world.storage.limit = LIMIT;
  assert.equal(app.ctx.saveData(), true);
  assert.equal(app.ctx._persistInventoryCacheDirect('x'), true);
  assert.ok(app.ctx._syncDiagnostics.failures.local, 'another write that works does not hide it');
  allow();
  app.edit('c5', { notes: 'later' });
  assert.deepEqual(listed(world), ['c5']);
  assert.equal(app.ctx._syncDiagnostics.failures.local, undefined);
});

test('an id another tab lists while an upload is still to be ticked off is not taken for that upload', async () => {
  const world = await fullOfOther();
  const app = await world.tab();
  const allow = refuseList(world.storage);
  world.server.online = true;
  await app.flush();
  allow();
  world.storage.limit = LIMIT;
  world.storage.setItem(LIST, JSON.stringify({ singles: ['c7'] })); // written by a tab that had no room for a marker
  app.ctx._persistDirty();
  assert.deepEqual(listed(world), ['c7']);
});

test('a token left in the list without a marker goes with the upload of its row, unless the stored row differs from what went up', async () => {
  const world = browser();
  await world.tab(makeSeed({ singles: cards(3) }));
  world.storage.setItem(LIST, JSON.stringify({ singles: ['c0', 'c1'], _revisions: { singles: { c0: ['tab_gone:1'], c1: ['tab_open:1'] } } }));
  const app = await world.tab();
  const cache = JSON.parse(world.storage.getItem(INVENTORY));
  cache.singles.find(row => row.id === 'c1').notes = 'typed in the other tab';
  world.storage.setItem(INVENTORY, JSON.stringify(cache));
  await app.flush();
  assert.deepEqual(JSON.parse(world.storage.getItem(LIST)).singles, ['c1']);
  assert.deepEqual(JSON.parse(world.storage.getItem(LIST))._revisions.singles, { c1: ['tab_open:1'] });
});

// ── 3. Rows with several differing markers ──
async function twoMarkersEach(count = 30, slack = 0) {
  const world = browser({ server: fakeServer() });
  await world.tab(makeSeed({ singles: cards(count) }));
  world.older = [];
  cards(count).forEach((row, index) => ['older', 'newer'].forEach((notes, nth) => {
    const token = notes + ':' + index, rowJson = JSON.stringify({ ...row, notes });
    if (!nth) world.older.push(rowJson);
    world.storage.setItem(MARKER + token, JSON.stringify({ table: 'singles', id: row.id, token, owner: notes, createdAt: 1000 + nth, rowJson }));
  }));
  world.storage.setItem('something_else', 'x'.repeat(50000));
  world.storage.limit = world.storage.used() - slack;
  return world;
}
const olderCopies = app => plain(app.ctx.clLoad()).flatMap(entry => { const at = entry.extra.indexOf('snapshots: '); return at < 0 ? [] : JSON.parse(entry.extra.slice(at + 11)).map(item => item.rowJson); });

for (const slack of [0, 6000]) test('older edits of the same row go straight to the vault when storage is ' + (slack ? 'over its limit' : 'full') + ', so one start is enough', async () => {
  const world = await twoMarkersEach(30, slack);
  const app = await world.tab();
  assert.deepEqual(olderCopies(app).sort(), [...world.older].sort(), 'every older edit has one copy');
  assert.equal(keysOf(world.storage, MARKER).filter(key => key.includes('older')).length, 0);
  assert.equal(app.row('c4').notes, 'newer');
  await app.flush();
  assert.deepEqual([app.waiting(), listed(world), keysOf(world.storage, MARKER)], [[], [], []]);
  const next = await world.tab();
  assert.deepEqual(next.waiting(), []);
  assert.deepEqual(olderCopies(next).sort(), [...world.older].sort());
});

for (const [what, fail] of [['cannot be written', world => { world.idb.fail.abort = true; }], ['comes back damaged', world => { world.idb.fail.write = value => value.slice(0, -1); }],
  ['does not answer', world => { world.idb.fail.open = 'hang'; }]]) {
  test('an older edit whose vault copy ' + what + ' keeps its marker', async () => {
    const world = await twoMarkersEach(5);
    const before = keysOf(world.storage, MARKER).map(key => [key, world.storage.getItem(key)]);
    fail(world);
    const app = await world.tab();
    for (let round = 0; round < 6; round++) { app.timers.flush(timer => timer.delay === 1500 || timer.delay === 5000); await app.idle(); }
    assert.deepEqual(before.filter(([key, raw]) => world.storage.getItem(key) !== raw), []);
    assert.equal(app.waiting().length, 5);
  });
}

// ── 4. Snapshots the cloud has not confirmed ──
const old = { id: 'v_old', name: 'Before import', ts: 5000, data: JSON.stringify(makeSeed({ singles: [card('kept', { notes: '\u2014' })] })) };
const legacyVersions = async options => {
  const world = browser({ server: rowServer({ 'singles/kept': { data: serverCard('kept', { notes: 'now' }), row_version: 3 } }), ...options });
  await world.tab(makeSeed({ singles: [card('kept', { notes: 'now' })] }));
  world.storage.setItem(VERSIONS, JSON.stringify([old, { id: 'v_cloud', name: 'cloud', ts: 4000, data: '{}', _serverVersion: 2 }]));
  return world;
};
const inList = (world, id = 'v_old') => JSON.parse(world.storage.getItem(VERSIONS)).find(version => version.id === id);

test('an unconfirmed snapshot moves to the vault, stays there through list writes, and is listed and restored from it', async () => {
  const world = await legacyVersions();
  let app = await world.tab();
  assert.deepEqual(inList(world), { id: 'v_old', name: 'Before import', ts: 5000, _inVault: true });
  assert.equal(JSON.parse(world.idb.vault().get(DATA + 'v_old')).data, old.data);
  assert.equal(inList(world, 'v_cloud').data, '{}', 'a confirmed one is left alone');
  assert.equal(app.ctx.loadVersions().find(version => version.id === 'v_old').data, old.data);
  await app.ctx._saveVersionWithName('another');
  assert.equal(inList(world).data, undefined, 'no list write brings it back into localStorage');
  app.ctx._cacheVersions([]);
  assert.equal(inList(world)._inVault, true, 'and none drops it');
  app = await world.tab();
  app.ctx.renderVerList();
  assert.match(app.document.getElementById('ver-list').innerHTML, /Before import.*1 singles.*Cloud copy unverified/s);
  app.ctx.kjrConfirm = async () => true;
  await app.ctx.restoreVersion('v_old');
  await app.idle();
  assert.equal(app.row('kept').notes, '\u2014');
});

test('a tab that has not seen the move reads the vault before it says a snapshot cannot be reached', async () => {
  const world = await legacyVersions();
  world.idb.fail.open = 'error';
  const waiting = await world.tab();
  waiting.ctx._versionsCache = null;
  world.idb.fail.open = null;
  await world.tab();
  waiting.ctx.kjrConfirm = async () => true;
  await waiting.ctx.restoreVersion('v_old');
  await waiting.idle();
  assert.equal(waiting.row('kept').notes, '\u2014');
});

test('a tab still on v4.18 may write the full copy back into the list, and it is not dropped again before the next move', async () => {
  const world = await legacyVersions();
  let app = await world.tab();
  world.storage.setItem(VERSIONS, JSON.stringify([{ ...old, _inVault: true }]));
  world.idb.vault().delete(DATA + 'v_old');
  app.ctx._cacheVersions(app.ctx.loadVersions());
  assert.equal(inList(world).data, old.data);
  app = await world.tab();
  assert.equal(inList(world).data, undefined);
  assert.equal(app.ctx.loadVersions().find(version => version.id === 'v_old').data, old.data);
});

test('deleting a moved snapshot, or uploading it, removes its vault copy, and only then', async () => {
  for (const way of ['delete', 'upload']) {
    const world = await legacyVersions();
    const app = await world.tab();
    app.ctx.kjrConfirm = async () => true;
    app.ctx.sbDeleteVersion = async () => way === 'delete';
    if (way === 'delete') {
      app.ctx.sbDeleteVersion = async () => false;
      await app.ctx.deleteVersion('v_old');
      await app.idle();
      assert.ok(world.idb.vault().has(DATA + 'v_old'), 'refused by the server, so it is kept');
      app.ctx.sbDeleteVersion = async () => true;
      await app.ctx.deleteVersion('v_old');
    } else assert.equal(await app.ctx.sbSaveVersion(app.ctx.loadVersions().find(version => version.id === 'v_old')), true);
    await app.idle();
    assert.equal(world.idb.vault().has(DATA + 'v_old'), false, way);
    if (way === 'delete') assert.equal(inList(world), undefined);
    else { assert.equal(world.server.data('versions/v_old').data, old.data); assert.ok(inList(world)._serverVersion >= 1); assert.equal(inList(world)._inVault, undefined); }
  }
});

for (const [what, fail] of [['is damaged', world => { world.idb.fail.write = value => value.slice(0, -1); }], ['reads back different', world => { world.idb.fail.read = (key, value) => typeof value === 'string' ? value + ' ' : value; }],
  ['is aborted', world => { world.idb.fail.abort = true; }]]) {
  test('a snapshot whose vault copy ' + what + ' stays in the list, whole', async () => {
    const world = await legacyVersions();
    fail(world);
    const app = await world.tab();
    assert.equal(inList(world).data, old.data);
    assert.equal(app.ctx.loadVersions().find(version => version.id === 'v_old').data, old.data);
  });
}

test('a snapshot whose text in the list changes during the move is not replaced by the older copy', async () => {
  const world = await legacyVersions();
  world.idb.committed = () => { world.storage.setItem(VERSIONS, JSON.stringify([{ ...old, ts: 5001, data: '{"singles":[]}' }])); };
  const app = await world.tab();
  assert.equal(app.ctx.loadVersions().find(version => version.id === 'v_old').data, '{"singles":[]}');
});

test('a snapshot deleted in another tab while it is being moved does not come back', async () => {
  for (let step = 0; step < 12; step++) {
    const world = await legacyVersions();
    world.idb.fail.open = 'error';
    const other = await world.tab();
    world.idb.fail.open = null;
    let left = step;
    const remove = () => { if (left-- !== 0) return; other.ctx._cacheVersions(plain(other.ctx.loadVersions()).filter(version => version.id !== 'v_old'), undefined, 'v_old'); };
    world.idb.committed = remove;
    world.idb.opened = remove;
    const app = await world.tab();
    await other.idle();
    world.idb.committed = world.idb.opened = null;
    if (left >= 0) break; // the move is over before this step
    const later = await world.tab();
    assert.equal(later.ctx.loadVersions().some(version => version.id === 'v_old'), false, 'step ' + step);
    assert.equal(app.ctx._readVersionCache().some(version => version.id === 'v_old'), false);
    assert.equal(world.idb.vault().has(DATA + 'v_old'), false, 'nor does a copy of it stay behind, step ' + step);
  }
});

test('cached copies of confirmed snapshots are looked at again once the vault has made room', async () => {
  const world = await legacyVersions();
  world.storage.setItem(VERSIONS, JSON.stringify([{ id: 'v_cloud', name: 'cloud', ts: 4000, data: 'x'.repeat(60000), _serverVersion: 2 }]));
  for (let index = 0; index < 20; index++) world.storage.setItem(RECOVERY + 'c' + index, JSON.stringify({ id: 'c' + index, ts: 1, action: 'conflict', table: '', detail: '', extra: 'x'.repeat(4000) }));
  world.idb.fail.open = 'error';
  const app = await world.tab();
  world.storage.limit = world.storage.used() - 70000;
  assert.throws(() => app.ctx._keepItem('needed', 'x'.repeat(20000)), 'over the limit by more than the cached copy');
  world.idb.fail.open = null;
  await app.ctx._vaultMakeRoom();
  app.ctx._keepItem('needed', 'x'.repeat(20000));
  assert.equal(inList(world, 'v_cloud').data, undefined);
});

// ── 5. Notices that are over ──
const oldNotices = { local: 'Conflict copy could not be saved', delete: 'Conflict recovery could not be saved', write: 'version_conflict' };
async function withNotices(world) {
  const app = await world.tab(makeSeed({ singles: cards(2) }));
  for (const [key, detail] of Object.entries(oldNotices)) app.ctx._syncDiagRecordFailure(key, detail);
  return app;
}
const twoRows = () => rowServer({ 'singles/c0': { data: serverCard('c0'), row_version: 3 }, 'singles/c1': { data: serverCard('c1'), row_version: 3 } });

test('with nothing waiting, a reload drops stored notices, and so does Retry sync', async () => {
  for (const way of ['reload', 'retry']) {
    const world = browser({ server: twoRows() });
    let app = await withNotices(world);
    if (way === 'reload') { app = await world.tab(); app.timers.flush(timer => timer.delay === 2000); }
    else await app.ctx.retrySyncDiagnostics();
    await app.idle();
    assert.deepEqual(failuresOf(app), {}, way);
    assert.deepEqual(JSON.parse(world.storage.getItem(DIAGNOSTICS)).failures, {});
    assert.equal(app.ctx._syncDiagIndicatorState(app.ctx._syncStatus), 'ok');
  }
});

test('a stored notice stays while anything waits, without a pull after it, or when it is newer than the pull', async () => {
  const waits = {
    'a row': app => app.edit('c0', { notes: 'x' }),
    'a marker': (app, world) => world.storage.setItem(MARKER + 'x:1', JSON.stringify({ table: 'singles', id: 'c0', token: 'x:1', rowJson: JSON.stringify(plain(app.row('c0'))) })),
    'the list': (app, world) => world.storage.setItem(LIST, '{"singles":["c0"]}'),
    'a delete': app => app.ctx._queuePendingDelete('singles', 'c0'),
    'a Trash copy': app => app.ctx._queuePendingTrash({ id: 't', data: { originalTable: 'singles', originalId: 'c0', item: plain(app.row('c0')) } }),
    'a transaction': app => app.ctx._queueMutationGroup([app.ctx._upsertOperation('singles', app.row('c0'))]),
  };
  for (const [name, wait] of Object.entries(waits)) {
    const world = browser({ server: twoRows() });
    const app = await withNotices(world);
    await app.ctx._pullSyncState({ force: true });
    wait(app, world);
    app.ctx._syncDiagDropOldFailures();
    assert.deepEqual(Object.keys(failuresOf(app)).sort(), ['delete', 'local', 'write'], name);
  }
  const world = browser({ server: twoRows() });
  const app = await withNotices(world);
  await app.flush();
  assert.equal(Object.keys(failuresOf(app)).length, 3, 'no pull since');
  await app.ctx._pullSyncState({ force: true });
  app.ctx._syncDiagRecordFailure('delete', 'Delete retry remains queued');
  await app.flush();
  assert.deepEqual(Object.keys(failuresOf(app)), ['delete']);
});

// ── 6. Storage use in the Cloud sync dialog ──
test('the dialog says what storage holds, in Safari\'s bytes, largest first, writes nothing and names nothing', async () => {
  const world = await realSize();
  const app = await world.start();
  world.idb.fail.open = 'error';
  world.storage.setItem(RECOVERY + 'cl_secret', JSON.stringify({ id: 'cl_secret', extra: 'private \u2014 words' }));
  world.storage.setItem(UPLOAD + 'v_secret', 'x'.repeat(300000));
  world.storage.setItem('kjr_card_images', '{}');
  world.storage.setItem('someone_elses:token', 'y'.repeat(200000));
  world.storage.limit = world.storage.used() - 10;
  const before = new Map(world.storage._store), vault = new Map(world.idb.vault());
  world.storage.setItem = world.storage.removeItem = () => { throw new Error('it writes'); };
  app.ctx._syncDiagRenderBody();
  const html = app.document.getElementById('sync-diagnostics-body').innerHTML;
  assert.deepEqual([new Map(world.storage._store), new Map(world.idb.vault())], [before, vault]);
  const { here, vault: larger } = plain(app.ctx._storageUse());
  assert.equal(here.bytes, world.storage.used());
  assert.equal(here.kinds.reduce((sum, kind) => sum + kind.bytes, 0), here.bytes);
  assert.deepEqual(here.kinds.map(kind => kind.bytes), here.kinds.map(kind => kind.bytes).sort((a, b) => b - a));
  assert.deepEqual(here.kinds.map(kind => kind.label).sort(), ['Card pictures', 'Changelog and Trash', 'Collection', 'Conflict copies', 'Other', 'Queued row copies', 'Snapshots', 'Waiting uploads']);
  assert.equal(here.kinds[0].label, 'Collection');
  assert.equal(here.kinds.find(kind => kind.label === 'Conflict copies').bytes, 2 * JSON.stringify({ id: 'cl_secret', extra: 'private \u2014 words' }).length + (RECOVERY + 'cl_secret').length + keysOf(world.storage, RECOVERY)
    .filter(key => key !== RECOVERY + 'cl_secret').reduce((sum, key) => sum + key.length + world.storage.getItem(key).length, 0));
  const section = html.slice(html.indexOf('Storage in this browser'), html.indexOf('This copy'));
  assert.match(section, /Total used<\/span><span class="sync-diag-row-value">1\.\d MB of 5 MB/);
  assert.match(section, /Collection<\/span><span class="sync-diag-row-value">1\.2 MB</);
  assert.match(section, /Waiting uploads<\/span><span class="sync-diag-row-value">0\.3 MB \(1\)</);
  assert.match(section, /Larger store<\/span><span class="sync-diag-row-value">\d\.\d MB: 1 waiting upload, 1 snapshot, \d+ conflict copies</);
  assert.deepEqual(larger.kinds.map(kind => kind.count).slice(0, 2), [1, 1]);
  for (const word of ['secret', 'private', 'someone', 'pokeinv', 'token']) assert.equal(section.includes(word), false, word);
});

test('the dialog says when the larger store is empty, unavailable or not read yet', async () => {
  const stateOf = async options => {
    const world = browser(options);
    const app = await world.tab(makeSeed({}));
    app.ctx._syncDiagRenderBody();
    return /Larger store<\/span><span class="sync-diag-row-value">([^<]*)</.exec(app.document.getElementById('sync-diagnostics-body').innerHTML)[1];
  };
  assert.equal(await stateOf({}), 'Empty');
  assert.equal(await stateOf({ idb: null }), 'Unavailable');
  const broken = browser();
  broken.idb.fail.open = 'error';
  assert.equal(await stateOf({ idb: broken.idb }), 'Unavailable');
  const slow = browser();
  slow.idb.fail.open = 'hang';
  assert.equal(await stateOf({ idb: slow.idb }), 'Not read yet');
});
