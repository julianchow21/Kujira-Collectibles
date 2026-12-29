'use strict';
// v4.4 same-value conflicts. The Worker compares row versions, not values, so
// two devices writing identical synced data (the art backfill setting the same
// tcgdexId, for example) still get version_conflict on the second write. That
// conflict settles quietly: server copy and version adopted, dirty cleared, no
// Changelog conflict and no toast. Any real difference keeps the full notice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, jsonResponse, syncRequest, syncSuccessResponse } = require('./harness.js');

const STAMP = '2026-12-14T03:00:00.000Z';

async function hostedApp(singles, extraSeed) {
  const app = await loadApp({ seed: { singles, ...(extraSeed || {}) } });
  app.toasts = [];
  app.requests = [];
  app.ctx.toast = (m) => app.toasts.push(String(m));
  app.ctx.toastError = (m) => app.toasts.push('ERR ' + String(m));
  app.fetchMock.calls.length = 0;
  // The offline start-up pull records a read failure. Start each case clean.
  app.ctx._syncDiagnostics.failures = {};
  app.ctx._syncDiagnostics.successes = { read: null, write: null };
  app.ctx._syncDiagPersist();
  app.ctx._syncStatus = 'idle';
  return app;
}

// Conflicts for the listed rows, a normal acknowledgement for a batch that has none.
function answerConflictsThenAccept(app, conflicts) {
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    const sent = new Set(request.operations.map(op => op.table + '/' + op.id));
    const hits = conflicts.filter(item => sent.has(item.table + '/' + item.id));
    if (!hits.length) return syncSuccessResponse(opts);
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id, conflicts: hits }, 409);
  });
}

function writeFailureCode(app) {
  const failure = app.ctx._syncDiagnostics.failures.write;
  return failure ? failure.code : null;
}

// What the Worker stores for a row: synced fields only, no id, no _ fields.
function serverData(row) {
  const data = {};
  for (const [key, value] of Object.entries(row)) {
    if (key !== 'id' && !key.startsWith('_')) data[key] = value;
  }
  return JSON.parse(JSON.stringify(data));
}

function conflict(id, data, rowVersion, table) {
  return { table: table || 'singles', id,
    current: { id, data, row_version: rowVersion, updated_at: STAMP }, tombstone: null };
}

// Answers every mutate with version_conflict for the listed rows that were sent.
function answerConflicts(app, conflicts) {
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    const sent = new Set(request.operations.map(op => op.table + '/' + op.id));
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: conflicts.filter(item => sent.has(item.table + '/' + item.id)) }, 409);
  });
}

function conflictLog(app) {
  return app.ctx.clLoad().filter(entry => entry.action === 'conflict');
}

function conflictToasts(app) {
  return app.toasts.filter(message => message.includes('Sync conflict'));
}

function isDirty(app, table, id) {
  return app.grab('_dirty')._dirty[table].has(id);
}

function markerFor(app, table, id) {
  const { localStorage } = app;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith('pokeinv_dirty_v2:')) continue;
    const marker = JSON.parse(localStorage.getItem(key));
    if (marker.table === table && marker.id === id) return marker;
  }
  return null;
}

function single(id) {
  return { id, name: 'Zapdos 42', set: 'Base Set', language: 'EN', type: 'raw', condition: 'Near Mint',
    qty: 1, costPrice: 10, marketPrice: 15, status: 'Available', tcgdexId: 'base1-42',
    _serverVersion: 3, _updatedAt: '2026-12-01T00:00:00.000Z' };
}

test('same-value: identical synced data adopts the server copy and version with no Changelog entry or toast', async () => {
  const local = single('sv1');
  const app = await hostedApp([local]);
  app.ctx.markDirty('singles', 'sv1', app.ctx.DB.singles[0]);
  answerConflicts(app, [conflict('sv1', serverData(local), 4)]);

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(result.status, 'confirmed', 'the flush ends as a clean one does');
  assert.equal(app.ctx._syncStatus, 'ok');
  assert.equal(writeFailureCode(app), null, 'no version_conflict failure points at a missing Changelog entry');
  assert.equal(app.ctx._syncDiagIndicatorState(app.ctx._syncStatus), 'ok', 'the sync pill reads Synced');
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].operations[0].expected_version, 3, 'the write named the version it read');
  const adopted = app.ctx.DB.singles.find(row => row.id === 'sv1');
  assert.equal(adopted._serverVersion, 4, 'the server version is adopted');
  assert.equal(adopted._updatedAt, STAMP);
  assert.equal(adopted.tcgdexId, 'base1-42');
  assert.equal(isDirty(app, 'singles', 'sv1'), false, 'the dirty flag clears as on the restore path');
  assert.equal(markerFor(app, 'singles', 'sv1'), null, 'the durable dirty marker is removed');
  assert.equal(conflictLog(app).length, 0, 'no Changelog conflict entry');
  assert.equal(app.toasts.filter(message => message.startsWith('ERR')).length, 0, 'no error toast');
  const cached = JSON.parse(app.localStorage.getItem('pokeinventory_v3')).singles.find(row => row.id === 'sv1');
  assert.equal(cached._serverVersion, 4, 'the adopted copy is in the local cache');

  app.requests.length = 0;
  const again = await app.ctx._flushDirtyToSupabase();
  assert.equal(again.status, 'idle', 'nothing is left to upload');
  assert.equal(app.requests.length, 0);
});

test('same-value: key order, undefined values and local underscore fields are not a difference', async () => {
  const local = {
    id: 'sv2', name: 'Charizard 4', set: 'Base Set', qty: 1, marketPrice: 420.5, tcgdexId: 'base1-4',
    priceHistory: [
      { date: '2026-12-01', price: 400, unit: 'USD', source: 'tcgdex', confidence: 'high' },
      { date: '2026-12-14', price: 420.5, unit: 'USD', source: 'tcgdex', confidence: 'high' },
    ],
    meta: { b: 2, a: 1, _nested: 'user data' },
    _serverVersion: 7, _tcgdexPricedDate: '2026-12-14', _tcgdexMissDate: '2026-12-13',
    _tcgdexResolvedName: 'Charizard',
  };
  const app = await hostedApp([local]);
  const row = app.ctx.DB.singles[0];
  row.notes = undefined;
  row.meta.skip = undefined;
  app.ctx.markDirty('singles', 'sv2', row);
  const server = {
    meta: { _nested: 'user data', a: 1, b: 2 },
    priceHistory: [
      { confidence: 'high', source: 'tcgdex', unit: 'USD', price: 400, date: '2026-12-01' },
      { confidence: 'high', source: 'tcgdex', unit: 'USD', price: 420.5, date: '2026-12-14' },
    ],
    tcgdexId: 'base1-4', marketPrice: 420.5, qty: 1, set: 'Base Set', name: 'Charizard 4',
  };
  answerConflicts(app, [conflict('sv2', server, 8)]);

  await app.ctx._flushDirtyToSupabase();

  const adopted = app.ctx.DB.singles.find(item => item.id === 'sv2');
  assert.equal(adopted._serverVersion, 8);
  assert.equal(isDirty(app, 'singles', 'sv2'), false);
  assert.equal(conflictLog(app).length, 0);
  assert.equal(conflictToasts(app).length, 0);
  assert.equal(adopted.priceHistory.length, 2);
  assert.equal(adopted.meta._nested, 'user data', 'a nested underscore key is user data and is kept');
  for (const field of ['_tcgdexPricedDate', '_tcgdexMissDate', '_tcgdexResolvedName']) {
    assert.equal(adopted[field], undefined, field + ' is dropped, as the restore path drops it');
  }
});

for (const [field, localValue, serverValue] of [
  ['marketPrice', 30, 31],
  ['tcgdexId', 'base1-10', 'base2-10'],
]) {
  test('same-value: a different ' + field + ' keeps the Changelog entry, toast and server copy', async () => {
    const local = { id: 'sv3', name: 'Mewtwo 10', qty: 1, marketPrice: 30, tcgdexId: 'base1-10', _serverVersion: 2 };
    const app = await hostedApp([local]);
    app.ctx.markDirty('singles', 'sv3', app.ctx.DB.singles[0]);
    answerConflicts(app, [conflict('sv3', { ...serverData(local), [field]: serverValue }, 3)]);

    await app.ctx._flushDirtyToSupabase();

    const restored = app.ctx.DB.singles.find(row => row.id === 'sv3');
    assert.equal(restored[field], serverValue, 'the server copy wins');
    assert.equal(restored._serverVersion, 3);
    assert.equal(isDirty(app, 'singles', 'sv3'), false);
    const log = conflictLog(app);
    assert.equal(log.length, 1);
    assert.ok(log[0].extra.includes(JSON.stringify(field) + ':' + JSON.stringify(localValue)),
      'the discarded local value is kept in the Changelog');
    const toasts = conflictToasts(app);
    assert.equal(toasts.length, 1);
    assert.ok(toasts[0].includes('Mewtwo 10'));
  });
}

for (const [label, field, localValue, serverValue] of [
  ['number 1 against string "1"', 'qty', 1, '1'],
  ['string "15" against number 15', 'marketPrice', '15', 15],
  ['null against a missing field', 'notes', null, undefined],
]) {
  test('same-value: no coercion, ' + label + ' is a difference', async () => {
    const local = { id: 'sv4', name: 'Pikachu 58', qty: 1, marketPrice: 15, _serverVersion: 5, [field]: localValue };
    const app = await hostedApp([local]);
    app.ctx.markDirty('singles', 'sv4', app.ctx.DB.singles[0]);
    const server = { ...serverData(local), [field]: serverValue };
    if (serverValue === undefined) delete server[field];
    answerConflicts(app, [conflict('sv4', server, 6)]);

    await app.ctx._flushDirtyToSupabase();

    assert.equal(conflictLog(app).length, 1);
    assert.equal(conflictToasts(app).length, 1);
    assert.equal(app.ctx.DB.singles.find(row => row.id === 'sv4')._serverVersion, 6);
  });
}

test('same-value: priceHistory in a different order is a difference', async () => {
  const history = [
    { date: '2026-12-01', price: 10, unit: 'USD', source: 'tcgdex', confidence: 'high' },
    { date: '2026-12-02', price: 11, unit: 'USD', source: 'tcgdex', confidence: 'high' },
  ];
  const local = { id: 'sv5', name: 'Squirtle 63', marketPrice: 11, priceHistory: history, _serverVersion: 1 };
  const app = await hostedApp([local]);
  app.ctx.markDirty('singles', 'sv5', app.ctx.DB.singles[0]);
  answerConflicts(app, [conflict('sv5', { ...serverData(local), priceHistory: history.slice().reverse() }, 2)]);

  await app.ctx._flushDirtyToSupabase();

  assert.equal(conflictLog(app).length, 1);
  assert.equal(conflictToasts(app).length, 1);
  assert.equal(app.ctx.DB.singles.find(row => row.id === 'sv5').priceHistory[0].date, '2026-12-02');
});

test('same-value: in a mixed batch only the identical rows go quiet and nothing is lost', async () => {
  const same1 = { ...single('mix1'), name: 'Same One' };
  const differs = { ...single('mix2'), name: 'Differs' };
  const same2 = { ...single('mix3'), name: 'Same Two' };
  const unconflicted = { ...single('mix4'), name: 'Not In Conflict', marketPrice: 99 };
  const app = await hostedApp([same1, differs, same2, unconflicted]);
  for (const row of app.ctx.DB.singles) app.ctx.markDirty('singles', row.id, row);
  answerConflictsThenAccept(app, [
    conflict('mix1', serverData(same1), 4),
    conflict('mix2', { ...serverData(differs), marketPrice: 16 }, 4),
    conflict('mix3', serverData(same2), 4),
  ]);

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(app.requests[0].operations.length, 4, 'all four rows went in one batch');
  const rows = id => app.ctx.DB.singles.find(row => row.id === id);
  for (const id of ['mix1', 'mix2', 'mix3']) {
    assert.equal(rows(id)._serverVersion, 4, id + ' adopts the server version');
    assert.equal(isDirty(app, 'singles', id), false, id + ' is no longer dirty');
  }
  assert.equal(rows('mix2').marketPrice, 16);
  const log = conflictLog(app);
  assert.equal(log.length, 1, 'only the differing row reaches the Changelog');
  assert.equal(log[0].detail, 'Differs');
  assert.ok(log[0].extra.includes('"marketPrice":15'), 'its discarded local value is preserved');
  const toasts = conflictToasts(app);
  assert.equal(toasts.length, 1);
  assert.ok(toasts[0].includes('Differs'));
  assert.deepEqual(app.requests.slice(1).map(request => request.operations.map(op => op.id)), [['mix4']],
    'the row the rejected batch did not commit goes again on its own, in the same flush (PKMN-111)');
  assert.equal(rows('mix4').marketPrice, 99);
  assert.equal(rows('mix4')._serverVersion, 4);
  assert.equal(isDirty(app, 'singles', 'mix4'), false);
  assert.equal(markerFor(app, 'singles', 'mix4'), null);
  assert.equal(result.status, 'error', 'a real conflict still ends the flush as an error');
  assert.equal(writeFailureCode(app), 'version_conflict');
});

test('same-value: if the local cache cannot be saved the row is put back and stays dirty', async () => {
  const local = single('sv6');
  const app = await hostedApp([local]);
  const row = app.ctx.DB.singles[0];
  app.ctx.markDirty('singles', 'sv6', row);
  answerConflicts(app, [conflict('sv6', serverData(local), 4)]);
  const cacheBefore = app.localStorage.getItem('pokeinventory_v3');
  const realSet = app.localStorage.setItem.bind(app.localStorage);
  app.localStorage.setItem = (key, value) => {
    if (key === 'pokeinventory_v3') throw new Error('storage full');
    return realSet(key, value);
  };

  await app.ctx._flushDirtyToSupabase();
  app.localStorage.setItem = realSet;

  const kept = app.ctx.DB.singles.find(item => item.id === 'sv6');
  assert.equal(kept, row, 'the local row object is put back');
  assert.equal(kept._serverVersion, 3);
  assert.equal(isDirty(app, 'singles', 'sv6'), true, 'the write retries on the next flush');
  assert.ok(markerFor(app, 'singles', 'sv6'));
  assert.equal(app.localStorage.getItem('pokeinventory_v3'), cacheBefore);
  assert.equal(conflictLog(app).length, 0);
  assert.equal(conflictToasts(app).length, 0);
});

test('same-value: an edit made during the upload that matches the server copy settles quietly and clears', async () => {
  const local = single('sv12');
  const app = await hostedApp([local]);
  const row = app.ctx.DB.singles[0];
  app.ctx.markDirty('singles', 'sv12', row);
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    // The user's later edit lands while the old bytes are in flight. Another
    // device already saved exactly that value.
    row.marketPrice = 16;
    app.ctx.markDirty('singles', 'sv12', row);
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: [conflict('sv12', { ...serverData(local), marketPrice: 16 }, 4)] }, 409);
  });

  await app.ctx._flushDirtyToSupabase();

  assert.equal(app.requests[0].operations[0].data.marketPrice, 15, 'the older bytes were the ones sent');
  const adopted = app.ctx.DB.singles.find(item => item.id === 'sv12');
  assert.equal(adopted.marketPrice, 16);
  assert.equal(adopted._serverVersion, 4);
  assert.equal(isDirty(app, 'singles', 'sv12'), false, 'the in-flight edit token is cleared too');
  assert.equal(markerFor(app, 'singles', 'sv12'), null);
  assert.equal(conflictLog(app).length, 0);
  assert.equal(conflictToasts(app).length, 0);
});

test('same-value: saveAllToSupabase settles an identical row with no Changelog entry or conflict toast', async () => {
  const local = single('sv7');
  const app = await hostedApp([local]);
  app.ctx.markDirty('singles', 'sv7', app.ctx.DB.singles[0]);
  answerConflicts(app, [conflict('sv7', serverData(local), 4)]);

  await app.ctx.saveAllToSupabase();

  assert.equal(app.requests.length, 1);
  assert.equal(app.ctx.DB.singles.find(row => row.id === 'sv7')._serverVersion, 4);
  assert.equal(isDirty(app, 'singles', 'sv7'), false, 'the dirty flag clears through the returned tokens');
  assert.equal(markerFor(app, 'singles', 'sv7'), null);
  assert.equal(conflictLog(app).length, 0);
  assert.equal(app.toasts.length, 0, 'no toast at all, neither a conflict nor "Cloud sync failed"');
  assert.notEqual(app.ctx._syncStatus, 'error');
  assert.equal(writeFailureCode(app), null, 'no write failure is left behind');
});

test('same-value: a delete rejected by an identical server copy keeps the full notice', async () => {
  const local = single('sv8');
  const app = await hostedApp([local]);
  const snapshot = JSON.parse(JSON.stringify(app.ctx.DB.singles[0]));
  const operation = { type: 'delete', table: 'singles', id: 'sv8', expected_version: 3,
    trash: { id: 'trash_sv8', data: { originalTable: 'singles', originalId: 'sv8', item: snapshot } } };

  const resolution = app.ctx._resolveSyncConflict(conflict('sv8', serverData(local), 4), operation);

  assert.equal(resolution.ok, true);
  assert.equal(app.ctx.DB.singles.find(row => row.id === 'sv8')._serverVersion, 4);
  assert.equal(conflictLog(app).length, 1, 'the rejected delete is reported, the row is back');
  assert.equal(conflictToasts(app).length, 1);
});

test('same-value: a queued sale whose stock row matches the server keeps the full notice', async () => {
  const stock = { id: 'sv9', name: 'Lapras 10', qty: 2, status: 'Available', _serverVersion: 4 };
  const app = await hostedApp([stock]);
  const row = app.ctx.DB.singles[0];
  const next = { ...JSON.parse(JSON.stringify(row)), qty: 1 };
  const sale = { id: 'sale_sv9', product: 'Lapras 10', totalCollected: 20, inventoryId: 'sv9', inventoryTable: 'singles' };
  const group = app.ctx._queueMutationGroup([
    app.ctx._upsertOperation('singles', next),
    app.ctx._upsertOperation('sales', sale),
  ]);
  assert.ok(group);
  row.qty = 1;
  app.ctx.DB.sales.unshift(sale);
  app.ctx.markDirty('singles', 'sv9');
  app.ctx.markDirty('sales', 'sale_sv9');
  // Another device already saved the same stock bytes, so only the sale differs.
  answerConflicts(app, [conflict('sv9', serverData(next), 5)]);

  assert.equal(await app.ctx._flushMutationGroups(), true);

  assert.equal(app.ctx.DB.singles.find(item => item.id === 'sv9')._serverVersion, 5);
  assert.equal(app.ctx.DB.sales.some(item => item.id === 'sale_sv9'), false, 'the cancelled sale is rolled back');
  const log = conflictLog(app);
  assert.ok(log.some(entry => entry.extra.startsWith('server copy kept')), 'the stock conflict is still logged');
  assert.ok(log.some(entry => entry.extra.startsWith('sale not recorded, stock put back, copy kept here: ') && entry.extra.includes('sale_sv9')));
  assert.equal(app.toasts.filter(message => message.startsWith('Sale not recorded: "Lapras 10" was changed on another device.')).length, 1,
    'the toast is the only signal that the sale was rolled back');
});

test('same-value: a row deleted here while its upload was in flight keeps the full notice', async () => {
  const local = single('sv10');
  const app = await hostedApp([local]);
  app.ctx.markDirty('singles', 'sv10', app.ctx.DB.singles[0]);
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.ctx.DB.singles = app.ctx.DB.singles.filter(row => row.id !== 'sv10');
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: [conflict('sv10', serverData(local), 4)] }, 409);
  });

  await app.ctx._flushDirtyToSupabase();

  assert.equal(conflictLog(app).length, 1);
  assert.equal(conflictToasts(app).length, 1);
});

test('same-value: a server tombstone keeps the full notice', async () => {
  const local = single('sv11');
  const app = await hostedApp([local]);
  const operation = app.ctx._upsertOperation('singles', app.ctx.DB.singles[0]);

  const resolution = app.ctx._resolveSyncConflict({ table: 'singles', id: 'sv11', current: null,
    tombstone: { table: 'singles', id: 'sv11', row_version: 4, deleted_at: STAMP } }, operation);

  assert.equal(resolution.ok, true);
  assert.equal(app.ctx.DB.singles.some(row => row.id === 'sv11'), false, 'the server delete wins');
  assert.equal(conflictLog(app).length, 1);
  assert.equal(conflictToasts(app).length, 1);
});

// Round 2: a flush or saveAll whose only conflicts settled quietly must end as a
// clean one does, with its other rows sent. A real conflict or error anywhere
// keeps today's error state and notices.

test('same-value: the other rows of an all-quiet batch are sent again and the flush ends clean', async () => {
  const quiet = { ...single('q1'), name: 'Quiet' };
  const siblingA = { ...single('s1'), name: 'Sibling A', marketPrice: 20 };
  const siblingB = { ...single('s2'), name: 'Sibling B', marketPrice: 21 };
  const app = await hostedApp([quiet, siblingA, siblingB]);
  for (const row of app.ctx.DB.singles) app.ctx.markDirty('singles', row.id, row);
  answerConflictsThenAccept(app, [conflict('q1', serverData(quiet), 4)]);

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(app.requests.length, 2, 'one retry for the rows the rejected batch did not commit');
  assert.deepEqual(app.requests[1].operations.map(op => op.id), ['s1', 's2']);
  assert.deepEqual(app.requests[1].operations.map(op => op.expected_version), [3, 3]);
  const rows = id => app.ctx.DB.singles.find(row => row.id === id);
  assert.equal(rows('q1')._serverVersion, 4);
  assert.equal(rows('s1')._serverVersion, 4, 'the retry was acknowledged');
  assert.equal(rows('s2')._serverVersion, 4);
  for (const id of ['q1', 's1', 's2']) assert.equal(isDirty(app, 'singles', id), false, id + ' is clean');
  assert.equal(result.status, 'confirmed');
  assert.equal(app.ctx._syncStatus, 'ok');
  assert.equal(writeFailureCode(app), null);
  assert.equal(conflictLog(app).length, 0);
  assert.equal(app.toasts.length, 0);
});

test('same-value: a row edited during the rejected batch is not resent with its older bytes', async () => {
  const quiet = { ...single('q2'), name: 'Quiet' };
  const sibling = { ...single('s3'), name: 'Steady' };
  const edited = { ...single('s4'), name: 'Edited Mid Flight' };
  const app = await hostedApp([quiet, sibling, edited]);
  for (const row of app.ctx.DB.singles) app.ctx.markDirty('singles', row.id, row);
  let first = true;
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    if (!first) return syncSuccessResponse(opts);
    first = false;
    const row = app.ctx.DB.singles.find(item => item.id === 's4');
    row.marketPrice = 99;
    app.ctx.markDirty('singles', 's4', row);
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: [conflict('q2', serverData(quiet), 4)] }, 409);
  });

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(app.requests.length, 2);
  assert.deepEqual(app.requests[1].operations.map(op => op.id), ['s3'], 'only the unchanged row is retried');
  const editedRow = app.ctx.DB.singles.find(row => row.id === 's4');
  assert.equal(editedRow.marketPrice, 99, 'the newer edit is kept');
  assert.equal(editedRow._serverVersion, 3, 'and still names the version it read');
  assert.equal(isDirty(app, 'singles', 's4'), true, 'it waits for the next flush');
  assert.equal(result.status, 'pending');
  assert.equal(app.ctx._syncStatus, 'pending', 'pending, not error');
  assert.equal(writeFailureCode(app), null);
});

test('same-value: a real error after a quiet batch keeps the error state', async () => {
  const quiet = { ...single('q3'), name: 'Quiet' };
  const slab = { id: 'slab1', name: 'Slab Row', grader: 'PSA', grade: '10', _serverVersion: 2 };
  const app = await hostedApp([quiet], { slabs: [slab] });
  app.ctx.markDirty('singles', 'q3', app.ctx.DB.singles[0]);
  app.ctx.markDirty('slabs', 'slab1', app.ctx.DB.slabs[0]);
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    if (request.operations[0].table === 'slabs') throw new TypeError('offline');
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: [conflict('q3', serverData(quiet), 4)] }, 409);
  });

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(app.ctx.DB.singles[0]._serverVersion, 4, 'the quiet row still settles');
  assert.equal(conflictLog(app).length, 0);
  assert.equal(result.status, 'error');
  assert.equal(app.ctx._syncStatus, 'error');
  assert.equal(writeFailureCode(app), 'network_error');
  assert.equal(isDirty(app, 'slabs', 'slab1'), true);
});

test('same-value: a quiet batch after a real conflict puts the real failure back', async () => {
  const real = { ...single('r1'), name: 'Real Conflict' };
  const slab = { id: 'slab2', name: 'Quiet Slab', grader: 'PSA', grade: '9', _serverVersion: 2 };
  const app = await hostedApp([real], { slabs: [slab] });
  app.ctx.markDirty('singles', 'r1', app.ctx.DB.singles[0]);
  app.ctx.markDirty('slabs', 'slab2', app.ctx.DB.slabs[0]);
  let realFailure = null;
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    if (request.operations[0].table === 'slabs') {
      realFailure = app.ctx._syncDiagnostics.failures.write;
      return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
        conflicts: [conflict('slab2', serverData(slab), 3, 'slabs')] }, 409);
    }
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: [conflict('r1', { ...serverData(real), marketPrice: 16 }, 4)] }, 409);
  });

  await app.ctx._flushDirtyToSupabase();

  assert.ok(realFailure && realFailure.code === 'version_conflict', 'the singles conflict was recorded first');
  assert.equal(app.ctx._syncDiagnostics.failures.write, realFailure, 'the real conflict record is the one left');
  assert.equal(app.ctx._syncStatus, 'error');
  assert.equal(app.ctx.DB.slabs[0]._serverVersion, 3, 'the slab settled quietly');
  assert.equal(conflictLog(app).length, 1);
  assert.equal(conflictToasts(app).length, 1);
});

test('same-value: an older write failure comes back and a clean flush makes it history', async () => {
  const quiet = single('q4');
  const app = await hostedApp([quiet]);
  app.ctx._syncDiagRecordFailure('write', 'network_error');
  const older = app.ctx._syncDiagnostics.failures.write;
  older.at = Date.now() - 60000;
  app.ctx.markDirty('singles', 'q4', app.ctx.DB.singles[0]);
  answerConflicts(app, [conflict('q4', serverData(quiet), 4)]);

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(result.status, 'confirmed');
  assert.equal(app.ctx._syncDiagnostics.failures.write, older, 'the quiet conflict record is retracted');
  assert.equal(app.ctx._syncDiagHasFailure(), false, 'the confirmed flush makes the older failure history');
  assert.equal(app.ctx._syncStatus, 'ok');
});

test('same-value: saveAllToSupabase sends the other rows of an all-quiet batch and reports success', async () => {
  const quiet = { ...single('q5'), name: 'Quiet' };
  const sibling = { ...single('s5'), name: 'Sibling' };
  const app = await hostedApp([quiet, sibling]);
  answerConflictsThenAccept(app, [conflict('q5', serverData(quiet), 4)]);

  await app.ctx.saveAllToSupabase();

  assert.equal(app.requests.length, 2);
  assert.deepEqual(app.requests[1].operations.map(op => op.id), ['s5']);
  assert.equal(app.ctx.DB.singles.find(row => row.id === 's5')._serverVersion, 4);
  assert.deepEqual(app.toasts, ['All data synced to cloud ✓']);
  assert.equal(app.ctx._syncStatus, 'ok');
  assert.equal(writeFailureCode(app), null);
});

test('same-value: saveAllToSupabase with a real conflict beside a quiet one keeps the failure notice', async () => {
  const quiet = { ...single('q6'), name: 'Quiet' };
  const real = { ...single('r6'), name: 'Real' };
  const sibling = { ...single('s6'), name: 'Sibling' };
  const app = await hostedApp([quiet, real, sibling]);
  answerConflictsThenAccept(app, [
    conflict('q6', serverData(quiet), 4),
    conflict('r6', { ...serverData(real), marketPrice: 16 }, 4),
  ]);

  await app.ctx.saveAllToSupabase();

  assert.equal(app.requests.length, 1, 'nothing is retried');
  assert.equal(app.ctx.DB.singles.find(row => row.id === 's6')._serverVersion, 3);
  assert.ok(app.toasts.some(message => message.startsWith('ERR Cloud sync failed')));
  assert.equal(conflictToasts(app).length, 1);
  assert.ok(conflictToasts(app)[0].includes('Real'));
  assert.equal(conflictLog(app).length, 1);
  assert.equal(app.ctx._syncStatus, 'error');
  assert.equal(writeFailureCode(app), 'version_conflict');
});

test('same-value: a newer write failure recorded before the retraction is left in place', async () => {
  const quiet = single('q7');
  const app = await hostedApp([quiet]);
  app.ctx.markDirty('singles', 'q7', app.ctx.DB.singles[0]);
  answerConflicts(app, [conflict('q7', serverData(quiet), 4)]);
  // The quiet path re-renders the table after the conflict record and before
  // the retraction. Another operation failing at that moment is simulated here.
  app.ctx.renderSingles = () => app.ctx._syncDiagRecordFailure('write', 'server_error');

  await app.ctx._flushDirtyToSupabase();

  assert.equal(app.ctx.DB.singles[0]._serverVersion, 4);
  assert.equal(writeFailureCode(app), 'server_error', 'the newer failure is not retracted');
});

test('same-value: a retry review in progress survives a quiet conflict', async () => {
  const quiet = { ...single('q8'), name: 'Quiet' };
  const edited = { ...single('s8'), name: 'Edited Mid Flight' };
  const app = await hostedApp([quiet, edited]);
  app.ctx._syncDiagRecordFailure('write', 'network_error');
  const older = app.ctx._syncDiagnostics.failures.write;
  older.at = Date.now() - 60000;
  app.ctx._syncDiagRecordRetryReview({ pullConfirmed: true, historicalWriteAt: older.at });
  const review = app.ctx._syncDiagnostics.retryReview;
  assert.equal(app.ctx._syncDiagHasFailure(), false, 'the older failure is held for review');
  for (const row of app.ctx.DB.singles) app.ctx.markDirty('singles', row.id, row);
  app.fetchMock.route('/sync/v2/mutate', (url, opts) => {
    const request = syncRequest(opts);
    app.requests.push(request);
    // Keep one row dirty so the flush cannot confirm and record a success.
    const row = app.ctx.DB.singles.find(item => item.id === 's8');
    row.marketPrice = 99;
    app.ctx.markDirty('singles', 's8', row);
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id,
      conflicts: [conflict('q8', serverData(quiet), 4)] }, 409);
  });

  const result = await app.ctx._flushDirtyToSupabase();

  assert.equal(result.status, 'pending');
  assert.equal(app.ctx._syncDiagnostics.retryReview, review, 'the review is put back');
  assert.equal(app.ctx._syncDiagnostics.failures.write, older);
  assert.equal(app.ctx._syncDiagHasFailure(), false);
  assert.equal(app.ctx._syncStatus, 'pending');
});
