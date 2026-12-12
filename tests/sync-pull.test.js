'use strict';
// Sync pull memo (v4.3): an unforced _pullSyncState() dedupes requests that
// are in flight only. Once a pull settles the next call sends a fresh one, a
// load sends at most one pull (the sign-in pull is reused by initDB), and a
// tombstone settles a delete retry locally only when it post-dates the intent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, jsonResponse, syncPullResponse, syncSuccessResponse, syncCalls } = require('./harness.js');

const pulls = fetchMock => fetchMock.calls.filter(call => call.url.includes('/sync/v2/pull')).length;
const tick = () => new Promise(resolve => setImmediate(resolve));

function rowAt(version, name) {
  return { id: 'pull_row', data: { name: name || 'Row v' + version, status: 'Available' },
    row_version: version, updated_at: '2026-12-13T00:00:00.000Z' };
}

test('sync-pull: concurrent unforced pulls share one request, then the slot frees for a fresh pull', async () => {
  const { ctx, fetchMock } = await loadApp();
  let release;
  fetchMock.route('/sync/v2/pull', [
    () => new Promise(resolve => { release = resolve; }),
    () => syncPullResponse({ singles: [rowAt(2)] }),
  ]);
  fetchMock.calls.length = 0;
  const a = ctx._pullSyncState();
  const b = ctx.sbFetchAll('singles');
  const c = ctx.sbFetchAll('slabs');
  await tick();
  assert.equal(pulls(fetchMock), 1, 'callers in flight together share one request');
  release(syncPullResponse({ singles: [rowAt(1)] }));
  const [pulledA, rowsB] = await Promise.all([a, b, c]);
  assert.equal(pulledA.tables.singles[0]._serverVersion, 1);
  assert.equal(rowsB[0]._serverVersion, 1);
  assert.equal(ctx._syncPullPromise, null, 'a settled pull no longer occupies the slot');
  assert.equal(ctx._syncPullLoaded, true, 'success keeps the authoritative evidence flag');

  const later = await ctx.sbFetchAll('singles');
  assert.equal(pulls(fetchMock), 2, 'a later unforced read sends a new pull');
  assert.equal(later[0]._serverVersion, 2);
});

test('sync-pull: a failed unforced pull clears its slot and evidence, and the next call retries', async () => {
  const { ctx, fetchMock } = await loadApp();
  fetchMock.route('/sync/v2/pull', [
    () => { throw new TypeError('offline'); },
    () => syncPullResponse({ singles: [rowAt(3)] }),
  ]);
  fetchMock.calls.length = 0;
  await assert.rejects(() => ctx.sbFetchAll('singles'), /offline/);
  assert.equal(ctx._syncPullPromise, null);
  assert.equal(ctx._syncPullLoaded, false);
  assert.equal(ctx._authoritativeServerRows.size, 0);
  const rows = await ctx.sbFetchAll('singles');
  assert.equal(rows[0]._serverVersion, 3);
  assert.equal(pulls(fetchMock), 2);
});

test('sync-pull: a forced pull waits out an active unforced pull, then sends its own', async () => {
  const { ctx, fetchMock } = await loadApp();
  let release;
  fetchMock.route('/sync/v2/pull', [
    () => new Promise(resolve => { release = resolve; }),
    () => syncPullResponse({ singles: [rowAt(5)] }),
  ]);
  fetchMock.calls.length = 0;
  const active = ctx._pullSyncState();
  const forced = ctx._pullSyncState({ force: true });
  await tick();
  assert.equal(pulls(fetchMock), 1, 'the forced pull does not overlap the active request');
  release(syncPullResponse({ singles: [rowAt(4)] }));
  assert.equal((await active).tables.singles[0]._serverVersion, 4);
  assert.equal((await forced).tables.singles[0]._serverVersion, 5);
  assert.equal(pulls(fetchMock), 2);
  assert.equal(ctx._syncPullPromise, null);
  assert.equal(ctx._syncPullForcePromise, null);
});

test('sync-pull: an unforced read after a confirmed save returns the new _serverVersion', async () => {
  const server = { version: 1, name: 'Before edit' };
  const { ctx, fetchMock, grab } = await loadApp({
    seed: { singles: [{ id: 'pull_row', name: 'Before edit', status: 'Available', _serverVersion: 1 }] },
  });
  fetchMock.route('/sync/v2/pull', () => syncPullResponse({ singles: [rowAt(server.version, server.name)] }));
  fetchMock.route('/sync/v2/mutate', (url, opts) => {
    server.version = 2;
    server.name = 'After edit';
    return syncSuccessResponse(opts);
  });
  const before = await ctx.sbFetchAll('singles');
  assert.equal(before.find(row => row.id === 'pull_row')._serverVersion, 1);

  const row = grab('DB').DB.singles.find(item => item.id === 'pull_row');
  row.name = 'After edit';
  ctx.markDirty('singles', 'pull_row');
  await ctx.saveAllToSupabase();
  assert.equal(syncCalls(fetchMock).length, 1, 'the edit was sent to the Worker');
  assert.equal(grab('DB').DB.singles.find(item => item.id === 'pull_row')._serverVersion, 2);

  fetchMock.calls.length = 0;
  const after = await ctx.sbFetchAll('singles');
  assert.equal(pulls(fetchMock), 1, 'the default read sends a new pull instead of the page-load snapshot');
  const fresh = after.find(item => item.id === 'pull_row');
  assert.equal(fresh._serverVersion, 2);
  assert.equal(fresh.name, 'After edit');
});

test('sync-pull: initDB reads all seven tables from one pull', async () => {
  const { ctx, fetchMock, grab } = await loadApp({ seed: null });
  fetchMock.route('/sync/v2/pull', () => syncPullResponse({
    singles: [rowAt(1, 'Single')],
    slabs: [{ ...rowAt(1, 'Slab'), id: 'slab_1' }],
    sales: [{ ...rowAt(1, 'Sale'), id: 'sale_1' }],
    etbs: [{ ...rowAt(1, 'ETB'), id: 'etb_1' }],
    booster_boxes: [{ ...rowAt(1, 'Box'), id: 'box_1' }],
    booster_packs: [{ ...rowAt(1, 'Pack'), id: 'pack_1' }],
    ebay_purchases: [{ ...rowAt(1, 'eBay'), id: 'ebay_1' }],
  }));
  fetchMock.calls.length = 0;
  await ctx.initDB();
  assert.equal(pulls(fetchMock), 1, 'one load, one pull');
  const { DB } = grab('DB');
  for (const [key, id] of [['singles', 'pull_row'], ['slabs', 'slab_1'], ['sales', 'sale_1'], ['etbs', 'etb_1'],
    ['boosterBoxes', 'box_1'], ['boosterPacks', 'pack_1'], ['ebayPurchases', 'ebay_1']]) {
    assert.ok(DB[key].some(row => row.id === id), key + ' loaded from the single pull');
  }
});

test('sync-pull: a signed-in load reuses the sign-in pull, so the whole boot sends one pull', async () => {
  const app = await loadApp({
    seed: null, authenticated: false, authGate: true,
    localStorage: {
      _kjrOwnerSessionV1: { access_token: 'owner-access', refresh_token: 'owner-refresh', expires_at: 4102444800, user_id: 'owner-id', session_id: 'boot-session' },
      _kjrOwnerVerifiedV1: { user_id: 'owner-id', session_id: 'boot-session' },
    },
    fetch: async (url) => {
      const u = String(url);
      if (u.includes('/auth/v1/user')) return jsonResponse({ id: 'owner-id' });
      if (u.includes('/sync/v2/pull')) {
        return syncPullResponse({
          singles: [rowAt(7, 'Signed-in row')],
          trash: [{ id: 'trash_boot', data: { originalTable: 'singles', originalId: 'gone', item: { id: 'gone', name: 'Gone' },
            deletedAt: '2026-12-01T00:00:00.000Z' }, row_version: 1, updated_at: '2026-12-01T00:00:00.000Z' }],
        });
      }
      throw new TypeError('offline');
    },
  });
  await app.settle(10);
  assert.equal(app.document.getElementById('kjr-auth-gate').hidden, true, 'the owner session opened');
  assert.equal(app.grab('_kjrOwnerAppStarted')._kjrOwnerAppStarted, true);
  assert.equal(pulls(app.fetchMock), 1, 'initDB reused the sign-in pull');
  assert.equal(app.grab('_kjrStartupPull')._kjrStartupPull, null, 'the handoff is consumed once');
  const { DB } = app.grab('DB');
  assert.equal(DB.singles.find(row => row.id === 'pull_row')._serverVersion, 7);
  assert.ok(DB.trash.some(entry => entry.id === 'trash_boot'), 'server Trash survives initDB resetting the local copy');
});

test('sync-pull: the sign-in handoff is dropped once any later pull starts', async () => {
  const { ctx, fetchMock } = await loadApp();
  fetchMock.route('/sync/v2/pull', () => syncPullResponse({ singles: [rowAt(1)] }));
  const pulled = await ctx._pullSyncState();
  const session = ctx._kjrAuthSession;
  ctx._kjrStartupPull = { pulled, generation: ctx._kjrAuthGeneration, sessionId: session.session_id };
  await ctx._pullSyncState();
  assert.equal(ctx._kjrStartupPull, null);
  ctx._kjrStartupPull = { pulled, generation: ctx._kjrAuthGeneration + 1, sessionId: session.session_id };
  assert.equal(ctx._kjrTakeStartupPull(), null, 'another owner generation never reuses the pull');
  ctx._kjrStartupPull = { pulled, generation: ctx._kjrAuthGeneration, sessionId: session.session_id };
  assert.equal(ctx._kjrTakeStartupPull(), pulled);
  assert.equal(ctx._kjrTakeStartupPull(), null, 'the handoff is single use');
});

function trashEntryFor(row) {
  return {
    id: 'trash_' + row.id,
    data: { originalTable: 'singles', originalId: row.id, item: row, deletedAt: '2026-12-13T00:00:00.000Z' },
    updated_at: '2026-12-13T00:00:00.000Z',
  };
}

test('sync-pull: a session-start tombstone cannot settle a delete queued after that pull', async () => {
  // Pull P (session start) saw row X tombstoned at v5. Another tab or device
  // then restored X, and this tab deletes X again. P is older than the new
  // intent, so the delete must go to the Worker rather than settle locally.
  const row = { id: 'restored_elsewhere', name: 'Restored elsewhere', status: 'Available', _serverVersion: 6 };
  const { ctx, fetchMock } = await loadApp({ seed: { singles: [row] } });
  ctx._serverTombstones = [{ table: 'singles', id: row.id, row_version: 5, deleted_at: '2026-12-12T00:00:00.000Z' }];
  ctx._syncPullLoaded = true;
  ctx._syncPullStartedAt = Date.now() - 60000;
  ctx._queuePendingTrash(trashEntryFor(row));
  fetchMock.route('/sync/v2/mutate', (url, opts) => syncSuccessResponse(opts));
  fetchMock.calls.length = 0;

  assert.equal(await ctx.sbDelete('singles', row.id), true);
  const ops = syncCalls(fetchMock).flatMap(call => JSON.parse(call.opts.body).operations);
  assert.ok(ops.some(op => op.type === 'delete' && op.id === row.id && op.expected_version === 6),
    'the delete intent reached the Worker with the restored revision');
});

test('sync-pull: a newer local revision than the tombstone sends the retry to the Worker', async () => {
  // The pull is newer than the queued intent, but the row this tab holds is
  // at a revision above the tombstone, so a restore landed after it.
  const row = { id: 'newer_than_tombstone', name: 'Newer revision', status: 'Available', _serverVersion: 8 };
  const { ctx, fetchMock, localStorage } = await loadApp({ seed: { singles: [row] } });
  localStorage.setItem('_kjrDeleteStateV2', JSON.stringify({ schema: 2, revision: 'test-revision',
    pending: [{ table: 'singles', id: row.id, ts: Date.now() - 60000, restoreToken: '' }], confirmed: [] }));
  assert.ok(ctx._readDeleteState().valid, 'the seeded delete state is readable');
  ctx._serverTombstones = [{ table: 'singles', id: row.id, row_version: 7, deleted_at: '2026-12-12T00:00:00.000Z' }];
  ctx._syncPullLoaded = true;
  ctx._syncPullStartedAt = Date.now();
  ctx._queuePendingTrash(trashEntryFor(row));
  assert.equal(ctx._tombstoneSettlesDelete('singles', row.id), null);
  fetchMock.route('/sync/v2/mutate', (url, opts) => syncSuccessResponse(opts));
  fetchMock.calls.length = 0;
  assert.equal(await ctx.sbDelete('singles', row.id), true);
  assert.equal(syncCalls(fetchMock).length, 1, 'the Worker decides the retry');
});

test('sync-pull: a lost-acknowledgement retry still settles locally when the pull post-dates the intent', async () => {
  const row = { id: 'lost_ack', name: 'Deleted, ack lost', status: 'Available', _serverVersion: 4 };
  const { ctx, fetchMock, localStorage } = await loadApp({ seed: { singles: [row] } });
  localStorage.setItem('_kjrDeleteStateV2', JSON.stringify({ schema: 2, revision: 'test-revision',
    pending: [{ table: 'singles', id: row.id, ts: Date.now() - 60000, restoreToken: '' }], confirmed: [] }));
  ctx._serverTombstones = [{ table: 'singles', id: row.id, row_version: 5, deleted_at: '2026-12-12T00:00:00.000Z' }];
  ctx._syncPullLoaded = true;
  ctx._syncPullStartedAt = Date.now();
  fetchMock.calls.length = 0;
  assert.equal(await ctx.sbDelete('singles', row.id), true);
  assert.equal(syncCalls(fetchMock).length, 0, 'the proven delete settles without another mutation');
  assert.equal(ctx._readDeleteState().state.pending.some(item => item.id === row.id), false);
});
