'use strict';
// PKMN-92: when the server refuses one row of a queued sale (or eBay completion), it commits nothing, so every other row goes back to its state before it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { ROOT, loadApp, makeSeed, createLocalStorage, plain, jsonResponse, syncRequest } = require('./harness.js');

const DB_KEYS = { booster_boxes: 'boosterBoxes', booster_packs: 'boosterPacks', ebay_purchases: 'ebayPurchases' };
const dbKey = table => DB_KEYS[table] || table;
const tblName = key => Object.keys(DB_KEYS).find(table => DB_KEYS[table] === key) || key;
const GROUP_PREFIX = '_kjrMutationGroupV2:';
const MARKER_PREFIX = 'pokeinv_dirty_v2:';

// The Worker's contract in memory: compare-and-set per row, every conflicting row reported, nothing committed on a conflict, one receipt per mutation id.
function fakeServer(seed, from) {
  const [rows, trash, tombstones, receipts] = ['rows', 'trash', 'tombstones', 'receipts'].map(name => new Map(from ? structuredClone([...from[name]]) : []));
  let clock = Date.parse('2026-10-05T00:00:00.000Z');
  const stamp = () => new Date(clock += 1000).toISOString();
  const api = {
    rows, trash, tombstones, receipts, requests: [], online: true,
    copy: () => fakeServer({}, api),
    data: (table, id) => rows.has(table + '/' + id) ? plain(rows.get(table + '/' + id).data) : null,
    // Another device saves the row.
    edit(table, id, change) {
      const row = rows.get(table + '/' + id);
      row.data = { ...row.data, ...change };
      row.row_version++;
      row.updated_at = stamp();
    },
    remove(table, id) {
      const row = rows.get(table + '/' + id);
      rows.delete(table + '/' + id);
      tombstones.set(table + '/' + id, { table, id, row_version: row.row_version + 1, deleted_at: stamp() });
    },
    sent: () => api.requests.flatMap(request => request.operations),
    async fetch(url, opts) {
      if (!api.online) throw new TypeError('offline');
      if (String(url).includes('/sync/v2/pull')) {
        const tables = { singles: [], slabs: [], sales: [], etbs: [], booster_boxes: [], booster_packs: [], ebay_purchases: [], trash: [...trash.values()].map(plain) };
        rows.forEach((row, key) => tables[key.split('/')[0]].push(plain(row)));
        return jsonResponse({ ok: true, client_protocol: 2, tables, tombstones: [...tombstones.values()] });
      }
      if (!String(url).includes('/sync/v2/mutate')) throw new TypeError('offline');
      const request = syncRequest(opts);
      api.requests.push(request);
      if (receipts.has(request.mutation_id)) return jsonResponse(receipts.get(request.mutation_id));
      if (request.operations.some(op => op.type === 'delete' && op.expected_version < 1)) return jsonResponse({ ok: false, code: 'invalid_operation' }, 400);
      const conflicts = [];
      for (const op of request.operations) {
        const key = op.table + '/' + op.id, row = rows.get(key), tombstone = tombstones.get(key);
        const ok = op.type === 'restore' ? !row && tombstone && tombstone.row_version === op.tombstone_version
          : (row ? row.row_version : 0) === op.expected_version && !tombstone;
        if (!ok) conflicts.push({ table: op.table, id: op.id, current: row ? plain(row) : null, tombstone: tombstone || null });
      }
      if (conflicts.length) return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id, conflicts }, 409);
      const results = [];
      for (const op of request.operations) {
        const key = op.table + '/' + op.id, updated_at = stamp();
        const row_version = (op.type === 'restore' ? op.tombstone_version : op.expected_version) + 1;
        const result = { type: op.type, table: op.table, id: op.id, row_version, updated_at };
        if (op.type === 'delete') {
          rows.delete(key);
          tombstones.set(key, { table: op.table, id: op.id, row_version, deleted_at: updated_at });
          trash.set(op.trash.id, { id: op.trash.id, data: op.trash.data, row_version: 1, updated_at });
          results.push({ ...result, deleted_at: updated_at }, { type: 'upsert', table: 'trash', id: op.trash.id, row_version: 1, updated_at });
          continue;
        }
        if (op.type === 'restore') { tombstones.delete(key); trash.delete(op.trash_id); }
        rows.set(key, { id: op.id, data: plain(op.data), row_version, updated_at });
        results.push(result);
      }
      const body = { ok: true, mutation_id: request.mutation_id, results };
      receipts.set(request.mutation_id, body);
      return jsonResponse(body);
    },
  };
  Object.entries(seed).forEach(([key, list]) => list.forEach(({ id, ...data }) =>
    rows.set(tblName(key) + '/' + id, { id, data: plain(data), row_version: 4, updated_at: stamp() })));
  return api;
}

const slab = (id, extra) => ({ id, name: 'Slab ' + id, type: 'slab', grader: 'PSA', grade: '10', costPrice: 50, status: 'Available', ...extra });
const single = (id, extra) => ({ id, name: 'Single ' + id, type: 'raw', set: 'Base', language: 'EN', condition: 'Near Mint', qty: 1, costPrice: 10, status: 'Available', ...extra });
const etb = (id, extra) => ({ id, product: 'ETB ' + id, totalPrice: 60, status: 'In Stock', ...extra });
const box = (id, extra) => ({ id, product: 'Box ' + id, qty: 3, totalPrice: 540, status: 'Unopened Stock', ...extra });
const pack = (id, extra) => ({ id, product: 'Pack ' + id, qty: 4, unitPrice: 5, totalPrice: 20, status: 'Sealed', ...extra });

// A signed-in device that has pulled these rows.
async function open(tables, options = {}) {
  const server = options.server || fakeServer(tables);
  const app = await loadApp({ seed: options.storage ? null : makeSeed({ singles: [] }), fetch: server.fetch, ...options });
  app.server = server;
  app.toasts = [];
  app.ctx.toast = (message, dur, look) => app.toasts.push({ message: String(message), dur, look });
  app.ctx.toastError = message => app.ctx.toast(message, 6000, true);
  app.ctx.toastInfo = message => app.ctx.toast(message, 2800, 'info');
  server.requests.length = 0;
  return app;
}
const row = (app, key, id) => app.ctx.DB[key].find(item => item.id === id);
// What this change says to the user, without the messages of the sale itself.
const said = app => app.toasts.filter(item => /not (recorded|completed)/.test(item.message));
const flush = async app => { await app.ctx._flushDirtyToSupabase(); await app.settle(); };
const groups = app => plain(app.ctx._readMutationGroups());

// The real cart. items: [table, id, units, price]
function sell(app, items, date = '2026-10-06') {
  for (const [table, id, units = 1, price = '100'] of items) {
    app.ctx.cmdSellResults = [{ ...plain(row(app, table, id)), _table: table }];
    app.ctx.cmdSellAddToCart(0);
    const line = app.ctx.cmdSellCart.find(item => item._table === table && item.id === id);
    assert.ok(line, 'the cart took ' + table + '/' + id);
    app.ctx.cmdSellSetPrice(line.id, price);
    if (units > 1) app.ctx.cmdSellSetQty(line.id, units - 1);
  }
  const before = new Set(app.ctx.DB.sales.map(sale => sale.id));
  Object.entries({ 'cmd-sell-date': date, 'cmd-sell-ship': '0', 'cmd-sell-fees': '0', 'cmd-sell-channel': 'Carousell', 'cmd-sell-buyer': '' })
    .forEach(([field, value]) => { app.document.getElementById(field).value = value; });
  app.ctx.cmdConfirmSell();
  app.ctx.cmdSellClearCart();
  return app.ctx.DB.sales.filter(sale => !before.has(sale.id)).map(plain);
}

test('acceptance: A conflicts, so no sale is recorded, A is the server copy, and B is Available here and on the server', async () => {
  const app = await open({ slabs: [slab('A'), slab('B')] });
  const sales = sell(app, [['slabs', 'A'], ['slabs', 'B']]);
  assert.equal(sales.length, 2);
  app.server.edit('slabs', 'A', { notes: 'changed on the phone' });

  await flush(app);
  await flush(app);

  const [first, second, ...more] = app.server.requests;
  assert.deepEqual(first.operations.map(op => [op.table, op.id, op.data.status]).slice(0, 2), [['slabs', 'A', 'Sold'], ['slabs', 'B', 'Sold']]);
  assert.equal(first.operations.filter(op => op.table === 'sales').length, 2);
  assert.deepEqual(second.operations.map(op => [op.type, op.table, op.id, op.expected_version, op.data.status]),
    [['upsert', 'slabs', 'B', 4, 'Available']], 'the next payload uploads B as Available and nothing else');
  assert.deepEqual(more, []);
  assert.equal(app.ctx.DB.sales.length, 0);
  assert.equal(row(app, 'slabs', 'A').status, 'Available');
  assert.equal(row(app, 'slabs', 'A').notes, 'changed on the phone');
  assert.equal(row(app, 'slabs', 'A')._serverVersion, 5);
  assert.equal(row(app, 'slabs', 'B').status, 'Available');
  assert.equal(app.server.data('slabs', 'B').status, 'Available');
  assert.equal([...app.server.rows.keys()].some(key => key.startsWith('sales/')), false);
});

// What the user can still see and what the server holds must agree once everything has synced.
function settled(app) {
  assert.deepEqual(groups(app), []);
  for (const key of ['singles', 'slabs', 'sales', 'etbs', 'boosterBoxes', 'boosterPacks', 'ebayPurchases']) {
    const local = Object.fromEntries(app.ctx.DB[key].map(({ id, ...data }) => [id, plain(app.ctx._stripInternalData(data))]));
    const remote = Object.fromEntries([...app.server.rows.values()].filter(r => app.server.rows.get(tblName(key) + '/' + r.id) === r).map(r => [r.id, plain(r.data)]));
    assert.deepEqual(local, remote, key + ' agree with the server');
    assert.deepEqual([...app.ctx._dirty[key]], [], key + ' has nothing left to upload');
  }
  assert.deepEqual(markers(app), []);
}
const markers = app => [...app.localStorage._store].filter(([key]) => key.startsWith(MARKER_PREFIX)).map(([, raw]) => JSON.parse(raw));
const data = item => plain(item && Object.fromEntries(Object.entries(item).filter(([key]) => !key.startsWith('_'))));
const names = app => plain(app.ctx.DB.sales.map(sale => sale.product));
const copies = (app, lead) => plain(app.ctx.clLoad()).filter(entry => entry.action === 'conflict' && entry.extra.startsWith(lead)).map(entry => JSON.parse(entry.extra.slice(lead.length)));
const SALE_LEAD = 'sale not recorded, stock put back, copy kept here: ';
const ITEM_LEAD = 'purchase not completed, new item removed, copy kept here: ';
const lines = app => plain(app.ctx.clLoad()).filter(entry => entry.action === 'edit').map(entry => entry.detail + ' | ' + entry.extra);
// An edit as every editor ends it: the row, its dirty mark, the save.
function edit(app, key, id, change) {
  Object.assign(row(app, key, id), change);
  app.ctx.markDirty(key, id);
  app.ctx.saveData();
}
const reopen = (app, options = {}) => open({}, { server: app.server, storage: app.localStorage, ...options });
async function dropSale(app, id, putBack = false) {
  const answers = [true, putBack];
  app.ctx.kjrConfirm = async () => answers.shift() === true;
  await app.ctx.deleteItem(id, 'sales');
  await app.settle();
}
// A is in every cart below, and another device changes it before the sale syncs.
async function conflictOnA(tables, items) {
  const app = await open({ ...tables, slabs: [slab('A'), ...(tables.slabs || [])] });
  const sales = sell(app, [['slabs', 'A'], ...items]);
  app.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  return { app, sales };
}

test('an item added offline then sold is kept and uploaded, not deleted with the sale', async () => {
  const app = await open({ slabs: [slab('A')] });
  app.server.online = false;
  app.ctx.DB.slabs.push(slab('N'));
  edit(app, 'slabs', 'N', { notes: 'bought today' });
  sell(app, [['slabs', 'A'], ['slabs', 'N']]);
  assert.equal(groups(app)[0].operations.find(op => op.id === 'N').expected_version, 0);
  app.server.online = true;
  app.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  await flush(app);
  assert.deepEqual(data(row(app, 'slabs', 'N')), slab('N', { notes: 'bought today' }));
  assert.equal(app.server.data('slabs', 'N').status, 'Available');
  settled(app);
});

test('every kind of stock is back exactly as it was: status, quantity and total', async () => {
  const stock = {
    slabs: [slab('S')], etbs: [etb('E')],
    singles: [single('one'), single('three', { qty: 3, costPrice: 11 }), single('text', { qty: '2', costPrice: 12 }), (({ qty, ...rest }) => rest)(single('noqty'))],
    boosterBoxes: [box('part'), box('odd', { totalPrice: 100 }), box('all'), (({ totalPrice, ...rest }) => rest)(box('unit', { unitPrice: 180 }))],
    boosterPacks: [pack('some'), pack('empty', { qty: 2, totalPrice: 10 })],
  };
  const items = [['slabs', 'S'], ['etbs', 'E'], ['singles', 'one'], ['singles', 'three', 2], ['singles', 'text', 2], ['singles', 'noqty'],
    ['boosterBoxes', 'part'], ['boosterBoxes', 'odd', 2], ['boosterBoxes', 'all', 3], ['boosterBoxes', 'unit'], ['boosterPacks', 'some', 3], ['boosterPacks', 'empty', 2]];
  // One at a time (each lot has its own name, so a single only ever sells from its own row), then all in one cart.
  for (const cart of [...items.map(item => [item]), items]) {
    const { app } = await conflictOnA(stock, cart);
    const label = cart.map(item => item.slice(0, 2).join('/')).join(', ');
    for (const [key, id] of cart) assert.notDeepEqual(data(row(app, key, id)), plain(stock[key].find(item => item.id === id)), label + ' was taken out of stock');
    await flush(app);
    for (const [key, id] of cart) {
      const before = stock[key].find(item => item.id === id);
      assert.deepEqual(data(row(app, key, id)), before, label);
      assert.deepEqual({ id, ...app.server.data(tblName(key), id) }, before, label + ' on the server');
    }
    assert.equal(app.ctx.DB.sales.length, 0);
    settled(app);
  }
});

test('two of three items in conflict, then all of them', async () => {
  for (const refused of [['A', 'B'], ['A', 'B', 'C']]) {
    const app = await open({ slabs: [slab('A'), slab('B'), slab('C')] });
    sell(app, [['slabs', 'A'], ['slabs', 'B'], ['slabs', 'C']]);
    refused.forEach(id => app.server.edit('slabs', id, { notes: 'phone ' + id }));
    await flush(app);
    for (const id of ['A', 'B', 'C']) {
      assert.deepEqual(data(row(app, 'slabs', id)), slab(id, refused.includes(id) ? { notes: 'phone ' + id } : {}));
    }
    assert.equal(app.ctx.DB.sales.length, 0);
    assert.equal(app.ctx.clLoad().filter(entry => entry.extra.startsWith('server copy kept')).length, refused.length, 'each refused row keeps its Changelog copy');
    settled(app);
    assert.equal(said(app).length, 1);
    assert.equal(said(app)[0].message, refused.length === 2
      ? 'Sale not recorded: "Slab A", "Slab B" were changed on another device. Back in stock: Slab C. Log the sale again if it still stands. Details are in History.'
      : 'Sale not recorded: "Slab A", "Slab B", "Slab C" were changed on another device. Log the sale again if it still stands. Details are in History.');
  }
});

test('an edit made after the sale is kept while the sale is taken back', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B')], singles: [single('C', { qty: 3 })], boosterBoxes: [box('D')] },
    [['slabs', 'B'], ['singles', 'C'], ['boosterBoxes', 'D']]);
  edit(app, 'slabs', 'B', { notes: 'new note', listPrice: 300 });
  edit(app, 'singles', 'C', { qty: 7 });
  edit(app, 'boosterBoxes', 'D', { totalPrice: 400, marketPrice: 200 });
  await flush(app);
  assert.deepEqual(data(row(app, 'slabs', 'B')), slab('B', { notes: 'new note', listPrice: 300 }));
  assert.deepEqual(data(row(app, 'singles', 'C')), single('C', { qty: 7 }));
  assert.deepEqual(data(row(app, 'boosterBoxes', 'D')), box('D', { qty: 3, totalPrice: 400, marketPrice: 200 }));
  settled(app);
  assert.equal(said(app)[0].message, 'Sale not recorded: "Slab A" was changed on another device. Back in stock: Slab B, Box D. ' +
    'Check Single C, Box D: they were edited after the sale, so some of it was left as it is. Log the sale again if it still stands. Details are in History.');
});

test('a status set by hand after the sale stays', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B')] }, [['slabs', 'B']]);
  edit(app, 'slabs', 'B', { status: 'Traded' });
  await flush(app);
  assert.equal(row(app, 'slabs', 'B').status, 'Traded');
  settled(app);
  assert.equal(said(app)[0].message, 'Sale not recorded: "Slab A" was changed on another device. ' +
    'Check Slab B: it was edited after the sale, so some of it was left as it is. Log the sale again if it still stands. Details are in History.');
});

test('an edit from before the sale that never synced still uploads', async () => {
  const app = await open({ slabs: [slab('A'), slab('B')] });
  edit(app, 'slabs', 'B', { notes: 'typed just before', costPrice: 55 });
  sell(app, [['slabs', 'A'], ['slabs', 'B']]);
  app.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  await flush(app);
  assert.deepEqual({ id: 'B', ...app.server.data('slabs', 'B') }, slab('B', { notes: 'typed just before', costPrice: 55 }));
  settled(app);
});

for (const reload of [false, true]) {
  test('a sale deleted while it waited, left as sold, keeps its units sold' + (reload ? ' after a reload' : ''), async () => {
    let { app, sales } = await conflictOnA({ slabs: [slab('B')], singles: [single('C', { qty: 3 })], boosterBoxes: [box('D', { totalPrice: 100 })], boosterPacks: [pack('E')] },
      [['slabs', 'B'], ['singles', 'C', 2], ['boosterBoxes', 'D', 2], ['boosterPacks', 'E', 4]]);
    const of = id => sales.filter(sale => sale.inventoryId === id);
    app.server.online = false;
    for (const sale of [of('B')[0], of('C')[0], of('D')[0], of('E')[0], of('E')[1]]) await dropSale(app, sale.id);
    assert.equal(row(app, 'slabs', 'B').status, 'Sold');
    if (reload) app = await reopen(app);
    app.server.online = true;
    await flush(app);
    assert.equal(row(app, 'slabs', 'B').status, 'Sold', 'its only sale is gone, so it stays as it is');
    assert.deepEqual(data(row(app, 'singles', 'C')), single('C', { qty: 2 }));
    assert.deepEqual(data(row(app, 'boosterBoxes', 'D')), box('D', { qty: 2, totalPrice: Math.round(10000 - of('D')[0].inventoryCost * 100) / 100 }));
    assert.deepEqual(data(row(app, 'boosterPacks', 'E')), pack('E', { qty: 2, totalPrice: 10 }));
    assert.deepEqual(names(app), []);
    for (const [key, id] of [['slabs', 'B'], ['singles', 'C'], ['boosterBoxes', 'D'], ['boosterPacks', 'E']]) {
      assert.deepEqual({ id, ...app.server.data(tblName(key), id) }, data(row(app, key, id)), id + ' on the server');
    }
    assert.equal([...app.server.rows.keys()].some(key => key.startsWith('sales/')), false);
    const gone = new Set([of('B')[0], of('C')[0], of('D')[0], of('E')[0], of('E')[1]].map(sale => sale.id));
    assert.deepEqual(copies(app, SALE_LEAD).map(sale => sale.id).sort(), sales.filter(sale => !gone.has(sale.id)).map(sale => sale.id).sort(),
      'a deleted sale has its Trash copy, not a second one that says the stock went back');
    assert.match(said(app)[0].message, /Back in stock: Single C, Box D, Pack E\. Check Slab B, Single C, Box D and 1 more: they were edited/);
  });
}

test('after the rollback the item sells, syncs, comes back and is taken out again as usual', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B')], boosterBoxes: [box('D')] }, [['slabs', 'B'], ['boosterBoxes', 'D']]);
  await flush(app);
  settled(app);
  const [saleB, saleD] = sell(app, [['slabs', 'B'], ['boosterBoxes', 'D']]);
  await flush(app);
  assert.equal(app.server.data('slabs', 'B').status, 'Sold');
  assert.deepEqual([app.server.data('booster_boxes', 'D').qty, app.server.data('booster_boxes', 'D').totalPrice], [2, 360]);
  settled(app);
  for (const sale of [saleB, saleD]) await dropSale(app, sale.id, true);
  await flush(app);
  assert.equal(app.server.data('slabs', 'B').status, 'Available');
  assert.deepEqual([app.server.data('booster_boxes', 'D').qty, app.server.data('booster_boxes', 'D').totalPrice], [3, 540]);
  settled(app);
  app.ctx.kjrConfirm = async () => true;
  for (const sale of [saleB, saleD]) await app.ctx.restoreFromTrash(app.ctx.DB.trash.find(entry => entry.data.originalId === sale.id).id);
  await flush(app);
  assert.equal(app.server.data('slabs', 'B').status, 'Sold');
  assert.deepEqual([app.server.data('booster_boxes', 'D').qty, app.server.data('booster_boxes', 'D').totalPrice], [2, 360]);
  assert.equal(app.server.data('sales', saleB.id).inventoryId, 'B');
  settled(app);
});

test('a reload, or being offline, before the rollback uploads still ends with the stock back on the server', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B')] }, [['slabs', 'B']]);
  edit(app, 'slabs', 'B', { notes: 'after the sale' });
  assert.equal(await app.ctx._flushMutationGroups(), true); // the connection drops before the ordinary upload
  assert.equal(app.server.data('slabs', 'B').status, 'Available');
  assert.equal(app.server.requests.length, 1);
  const [marker, ...others] = markers(app);
  assert.deepEqual(others, [], 'only the fresh marker is left');
  assert.equal(JSON.parse(marker.rowJson).status, 'Available');
  app.server.online = false;
  await flush(app);
  const reloaded = await reopen(app); // still offline
  assert.deepEqual(data(row(reloaded, 'slabs', 'B')), slab('B', { notes: 'after the sale' }));
  assert.deepEqual(names(reloaded), []);
  app.server.online = true;
  await flush(reloaded);
  assert.equal(app.server.data('slabs', 'B').notes, 'after the sale');
  assert.equal(app.server.data('slabs', 'B').status, 'Available');
  settled(await reopen(reloaded));
});

test('the Sold marker of an earlier page load does not survive the rollback', async () => {
  let { app } = await conflictOnA({ slabs: [slab('B')] }, [['slabs', 'B']]);
  app.server.online = false;
  edit(app, 'slabs', 'B', { notes: 'first load' });
  app = await reopen(app);
  edit(app, 'slabs', 'B', { listPrice: 99 }); // the first load's marker, Sold with its note, stays beside this one
  assert.equal(markers(app).filter(marker => marker.id === 'B').length, 2);
  app.server.online = true;
  assert.equal(await app.ctx._flushMutationGroups(), true);
  assert.deepEqual(markers(app).filter(marker => marker.id === 'B').map(marker => JSON.parse(marker.rowJson).status), ['Available', 'Available']);
  assert.deepEqual(data(row(app, 'slabs', 'B')), slab('B', { notes: 'first load', listPrice: 99 }));
});

test('page loads between the sale and the rollback leave nothing waiting to upload', async () => {
  let { app } = await conflictOnA({ slabs: [slab('B')] }, [['slabs', 'B']]);
  app.server.online = false;
  for (let load = 0; load < 3; load++) app = await reopen(app);
  app.server.online = true;
  await flush(app);
  settled(app);
  settled(await reopen(app));
});

// One cart that uses every branch: a whole item, part of a box, an edited row, and a sale deleted while it waited.
async function busyCart() {
  const { app, sales } = await conflictOnA({ slabs: [slab('B')], singles: [single('C', { qty: 3 })], boosterBoxes: [box('D')] },
    [['slabs', 'B'], ['singles', 'C', 2], ['boosterBoxes', 'D', 2]]);
  edit(app, 'slabs', 'B', { notes: 'edited since' });
  app.server.online = false;
  await dropSale(app, sales.find(sale => sale.inventoryId === 'C').id);
  app.server.online = true;
  return app;
}
function busyCartDone(app, label) {
  assert.deepEqual(data(row(app, 'slabs', 'A')), slab('A', { notes: 'changed on the phone' }), label);
  assert.deepEqual(data(row(app, 'slabs', 'B')), slab('B', { notes: 'edited since' }), label);
  assert.deepEqual(data(row(app, 'singles', 'C')), single('C', { qty: 2 }), label);
  assert.deepEqual(data(row(app, 'boosterBoxes', 'D')), box('D'), label);
  assert.deepEqual(names(app), [], label);
  for (const [key, id] of [['slabs', 'A'], ['slabs', 'B'], ['singles', 'C'], ['boosterBoxes', 'D']]) {
    assert.deepEqual({ id, ...app.server.data(tblName(key), id) }, data(row(app, key, id)), label + ', ' + id + ' on the server');
  }
  assert.equal([...app.server.rows.keys()].some(key => key.startsWith('sales/')), false, label);
  assert.deepEqual(groups(app), [], label);
}
// Runs fn while every storage write goes through hook(kind, key, value, write).
function hookWrites(storage, hook) {
  const set = storage.setItem, remove = storage.removeItem;
  storage.setItem = (key, value) => hook('set', String(key), String(value), () => set.call(storage, key, value));
  storage.removeItem = key => hook('remove', String(key), null, () => remove.call(storage, key));
  return () => { storage.setItem = set; storage.removeItem = remove; };
}

test('a crash after any storage write of the rollback ends in the same place', async () => {
  const app = await busyCart();
  const start = [...app.localStorage._store], server = app.server.copy(), log = [];
  const cancel = app.sandbox._cancelMutationGroup;
  app.sandbox._cancelMutationGroup = (...args) => {
    const unhook = hookWrites(app.localStorage, (kind, key, value, write) => { log.push([kind, key, value]); write(); });
    try { return cancel(...args); } finally { unhook(); }
  };
  await flush(app);
  busyCartDone(app, 'no crash');
  assert.ok(log.length > 20, 'the writes were seen');
  for (let written = 0; written <= log.length; written++) {
    const storage = createLocalStorage();
    start.forEach(([key, value]) => storage.setItem(key, value));
    log.slice(0, written).forEach(([kind, key, value]) => kind === 'set' ? storage.setItem(key, value) : storage.removeItem(key));
    const again = await open({}, { server: server.copy(), storage });
    await flush(again);
    await flush(again);
    const label = 'crash after write ' + written + ' of ' + log.length + ' (' + (log[written - 1] || []).slice(0, 2).join(' ') + ')';
    busyCartDone(again, label);
    const saved = copies(again, SALE_LEAD);
    assert.equal(new Set(saved.map(sale => sale.id)).size, 5, label);
    assert.equal(saved.length, 5, label + ', no second copy');
  }
});

const memory = app => plain({ rows: app.ctx.DB, dirty: app.ctx._dirty, revisions: app.ctx._dirtyRevisions, tombstones: app.ctx._serverTombstones, undo: app.ctx.undoStack });
// Sync diagnostics record the failure itself, the rest is the user's data.
const disk = app => Object.fromEntries([...app.localStorage._store].filter(([key]) => !/diag/i.test(key)));

test('a storage write that fails leaves the sale, the stock and storage as they were, and still queued', async () => {
  const count = { total: Infinity };
  let refusedOnce = 0;
  for (let failing = 1; failing <= count.total; failing++) {
    const app = await busyCart();
    const cancel = app.sandbox._cancelMutationGroup;
    let result, before, seen = 0, failed = '';
    app.sandbox._cancelMutationGroup = (...args) => {
      before = [memory(app), disk(app)];
      const unhook = hookWrites(app.localStorage, (kind, key, value, write) => {
        if (++seen === failing) { failed = kind + ' ' + key; throw new Error('quota'); }
        write();
      });
      try { result = cancel(...args); } finally { unhook(); }
      return result;
    };
    await app.ctx._flushMutationGroups();
    if (failing === 1) assert.equal(result, null);
    const label = 'write ' + failing + ' (' + failed + ')';
    if (!failed) { count.total = 0; assert.ok(result); break; }
    if (!result) {
      refusedOnce++;
      assert.deepEqual(memory(app), before[0], label);
      assert.deepEqual(disk(app), before[1], label);
      assert.equal(groups(app).length, 1, label);
      assert.deepEqual(said(app), [], label);
    }
    app.sandbox._cancelMutationGroup = cancel;
    await flush(app);
    busyCartDone(app, label);
  }
  assert.ok(refusedOnce > 15, 'most writes are needed, ' + refusedOnce);
});

test('a kind of write that keeps failing keeps the sale queued until storage works again', async () => {
  for (const [kind, prefix] of [['set', 'pokeinventory_v3'], ['set', MARKER_PREFIX], ['set', '_kjrMutationCancelV1:'], ['set', 'pokeinv_conflict_recovery_v1:'],
    ['remove', MARKER_PREFIX], ['remove', GROUP_PREFIX]]) {
    const app = await busyCart();
    const cancel = app.sandbox._cancelMutationGroup;
    let before, result;
    app.sandbox._cancelMutationGroup = (...args) => { before = [memory(app), disk(app)]; result = cancel(...args); return result; };
    const unhook = hookWrites(app.localStorage, (type, key, value, write) => { if (type === kind && key.startsWith(prefix)) throw new Error('quota'); write(); });
    assert.equal(await app.ctx._flushMutationGroups(), false, prefix);
    unhook();
    assert.equal(result, null, prefix);
    assert.deepEqual(memory(app), before[0], prefix);
    // Markers that storage refuses to remove cannot be taken back either. They hold the rolled-back rows, and the retry clears them.
    if (kind === 'set' || prefix !== MARKER_PREFIX) assert.deepEqual(disk(app), before[1], prefix);
    await flush(app);
    busyCartDone(app, prefix);
  }
});

test('a list of unsent rows that cannot be written does not hold up the cancellation, the markers carry every waiting row (v4.19)', async () => {
  const app = await busyCart();
  const unhook = hookWrites(app.localStorage, (type, key, value, write) => { if (type === 'set' && key === 'pokeinv_dirty_v1') throw new Error('quota'); write(); });
  await flush(app);
  unhook();
  busyCartDone(app, 'no list');
});

// The app refuses a second sale on a row with a waiting one. Two tabs can still race into it.
function sellAgain(app, items, date) {
  const pending = app.sandbox._kjrSalePendingChange;
  app.sandbox._kjrSalePendingChange = () => false;
  try { return sell(app, items, date); } finally { app.sandbox._kjrSalePendingChange = pending; }
}

test('a later sale built on the cancelled one is cancelled unsent, an unrelated one still goes out', async () => {
  const { app } = await conflictOnA({ slabs: [slab('F'), slab('G')], singles: [single('C', { qty: 5 })], boosterBoxes: [box('D')] },
    [['singles', 'C', 2], ['boosterBoxes', 'D']]);
  await app.settle(3);
  sellAgain(app, [['singles', 'C'], ['boosterBoxes', 'D', 2], ['slabs', 'F']]);
  await app.settle(3);
  const [unrelated] = sell(app, [['slabs', 'G']]);
  assert.deepEqual([row(app, 'singles', 'C').qty, row(app, 'boosterBoxes', 'D').status, row(app, 'slabs', 'F').status], [2, 'Sold', 'Sold']);
  assert.equal(groups(app).length, 3);
  await flush(app);
  assert.deepEqual(app.server.requests.slice(0, 2).map(request => request.operations.map(op => op.id).filter(id => !id.startsWith('sale_'))), [['A', 'C', 'D'], ['G']]);
  assert.deepEqual(data(row(app, 'singles', 'C')), single('C', { qty: 5 }));
  assert.deepEqual(data(row(app, 'boosterBoxes', 'D')), box('D'));
  assert.deepEqual(data(row(app, 'slabs', 'F')), slab('F'));
  assert.deepEqual(plain(app.ctx.DB.sales.map(sale => sale.id)), [unrelated.id]);
  settled(app);
  assert.equal(said(app)[0].message, '2 sales not recorded: "Slab A" was changed on another device. Back in stock: Slab F, Single C, Box D. ' +
    'Log the sales again if they still stand. Details are in History.');
});

test('a later sale on the refused row itself, and one that hangs on that one, are cancelled too', async () => {
  const app = await open({ singles: [single('A', { qty: 4 }), single('B', { qty: 3 }), single('C', { qty: 2 })] });
  sell(app, [['singles', 'A']]);
  await app.settle(3);
  const second = sellAgain(app, [['singles', 'A'], ['singles', 'B']]);
  await app.settle(3);
  sellAgain(app, [['singles', 'B'], ['singles', 'C']]);
  await dropSale(app, second.find(sale => sale.inventoryId === 'B').id); // left as sold, so that unit of B stays out
  app.server.edit('singles', 'A', { qty: 9 });
  await flush(app);
  assert.equal(app.server.sent().filter(op => op.table === 'sales' && op.type === 'upsert').length, 1, 'only the first sale was ever sent');
  assert.equal(row(app, 'singles', 'A').qty, 9);
  assert.equal(row(app, 'singles', 'B').qty, 2);
  assert.equal(row(app, 'singles', 'C').qty, 2);
  assert.deepEqual(names(app), []);
});

test('units of a later sale the user deleted stay out while the earlier sale is taken back', async () => {
  const { app } = await conflictOnA({ singles: [single('C', { qty: 3 })], boosterPacks: [pack('E')] }, [['singles', 'C'], ['boosterPacks', 'E']]);
  await app.settle(3);
  const later = sellAgain(app, [['singles', 'C', 2], ['boosterPacks', 'E', 3]]);
  app.server.online = false;
  for (const sale of later) await dropSale(app, sale.id);
  app.server.online = true;
  await flush(app);
  assert.deepEqual(data(row(app, 'singles', 'C')), single('C', { qty: 1 }));
  assert.deepEqual(data(row(app, 'boosterPacks', 'E')), pack('E', { qty: 1, totalPrice: 5 }));
});

test('Undo and Redo after the rollback have nothing to bring back', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B'), slab('C')] }, [['slabs', 'B']]);
  app.ctx.snapshotForUndo();
  edit(app, 'slabs', 'C', { notes: 'x' });
  await flush(app);
  const before = memory(app);
  app.toasts.length = 0;
  assert.equal(await app.ctx.undoLast(), false);
  assert.equal(await app.ctx.redoLast(), false);
  assert.deepEqual(app.toasts.map(item => item.message), ['Nothing to undo', 'Nothing to redo']);
  assert.deepEqual(memory(app), before);
});

test('one message a cancelled sale, three names at most, several sales in one toast for 15 seconds', async () => {
  const many = ['B', 'C', 'D', 'E', 'F'];
  const { app } = await conflictOnA({ slabs: many.map(id => slab(id)) }, many.map(id => ['slabs', id]));
  await flush(app);
  assert.deepEqual(said(app), [{ message: 'Sale not recorded: "Slab A" was changed on another device. Back in stock: Slab B, Slab C, Slab D and 2 more. ' +
    'Log the sale again if it still stands. Details are in History.', dur: 15000, look: true }]);

  const two = await open({ slabs: ['A', 'B', 'C', 'D'].map(id => slab(id)) });
  sell(two, [['slabs', 'A'], ['slabs', 'B']]);
  await two.settle(3);
  sell(two, [['slabs', 'C'], ['slabs', 'D']]);
  two.server.edit('slabs', 'A', { notes: 'phone' });
  two.server.remove('slabs', 'C');
  await flush(two);
  assert.equal(said(two).length, 1);
  assert.equal(said(two)[0].message, 'Sale not recorded: "Slab A" was changed on another device. Back in stock: Slab B. Log the sale again if it still stands. Details are in History. ' +
    'Sale not recorded: "Slab C" was changed or deleted on another device. Back in stock: Slab D. Log the sale again if it still stands. Details are in History.');
  assert.equal(row(two, 'slabs', 'C'), undefined);
  settled(two);
});

test('the toast is an error that stays 15 seconds, other errors keep their 6', async () => {
  const app = await loadApp({ realToast: true });
  const delays = call => {
    const before = new Set(app.timers.list().map(timer => timer.id));
    call();
    return app.timers.list().filter(timer => !before.has(timer.id)).map(timer => timer.delay);
  };
  assert.deepEqual(delays(() => app.ctx.toast('Sale not recorded', 15000, true)), [15000]);
  assert.equal(app.document.getElementById('toast').classList.contains('toast-error'), true);
  assert.deepEqual(delays(() => app.ctx.toast('Broke', 4000, true)), [6000]);
  assert.deepEqual(delays(() => app.ctx.toastError('Broke')), [6000]);
});

test('the Changelog keeps a copy of each removed sale and a from and to line for each row', async () => {
  const { app, sales } = await conflictOnA({ slabs: [slab('B')], boosterBoxes: [box('D', { totalPrice: 100 })] }, [['slabs', 'B'], ['boosterBoxes', 'D', 2]]);
  const rendered = [];
  ['renderSlabs', 'renderSales', 'renderBoosterBoxes', 'renderDashboard'].forEach(name => {
    const real = app.sandbox[name];
    app.sandbox[name] = (...args) => { rendered.push(name); return real(...args); };
  });
  assert.equal(await app.ctx._flushMutationGroups(), true);
  assert.deepEqual([...new Set(rendered)].sort(), ['renderBoosterBoxes', 'renderDashboard', 'renderSales', 'renderSlabs']);
  const kept = copies(app, SALE_LEAD);
  assert.deepEqual(kept.map(sale => sale.id).sort(), sales.map(sale => sale.id).sort());
  for (const sale of sales) assert.deepEqual(kept.find(item => item.id === sale.id), data(sale));
  const log = lines(app);
  assert.ok(log.includes('Slab B | status: Sold → Available · back in stock (sale not recorded)'), log.join('\n'));
  assert.ok(log.includes('Box D | qty: 1 → 3 · totalPrice: S$33.33 → S$100 · back in stock (sale not recorded)'), log.join('\n'));
  assert.equal(app.ctx.clLoad().some(entry => entry.extra.startsWith('atomic mutation cancelled')), false);
});

test('Quick Sell: the refused item is the server copy and its sale is gone', async () => {
  const app = await open({ singles: [single('Q', { qty: 2 })] });
  await app.ctx.markStatus('singles', 'Q', 'Sold');
  Object.entries({ 'qs-table': 'singles', 'qs-id': 'Q', 'qs-total': '25', 'qs-cost': '10', 'qs-ship': '0', 'qs-fees': '0', 'qs-channel': 'Carousell', 'qs-date': '2026-10-06', 'qs-buyer': '' })
    .forEach(([field, value]) => { app.document.getElementById(field).value = value; });
  app.ctx.confirmQuickSell();
  assert.equal(app.ctx.DB.sales.length, 1);
  app.server.edit('singles', 'Q', { qty: 5 });
  app.toasts.length = 0;
  await flush(app);
  assert.equal(row(app, 'singles', 'Q').qty, 5);
  assert.deepEqual(names(app), []);
  assert.equal(copies(app, SALE_LEAD).length, 1);
  assert.equal(app.server.requests.length, 1, 'nothing else to upload');
  settled(app);
  assert.deepEqual(app.toasts.map(item => item.message), ['Sale not recorded: "Single Q" was changed on another device. Log the sale again if it still stands. Details are in History.']);
});

const purchase = extra => ({ id: 'P', product: 'Purchase P', status: 'Released', totalSgd: 100, ...extra });
async function complete(app, items) {
  app.ctx.kjrOpenCompleteModal('P');
  app.ctx._kjrCompleteCtx.items = items;
  await app.ctx.kjrConfirmCompletion();
}

test('eBay completion: the purchase returns to its earlier state and the items it added are removed', async () => {
  const app = await open({ ebayPurchases: [purchase()] });
  await complete(app, [{ table: 'singles', name: 'New card', cost: 40 }, { table: 'etbs', name: 'New ETB', cost: 60 }]);
  assert.equal(row(app, 'ebayPurchases', 'P').status, 'Completed');
  const added = [app.ctx.DB.singles[0], app.ctx.DB.etbs[0]].map(data);
  edit(app, 'singles', added[0].id, { listPrice: 70 });
  app.server.edit('ebay_purchases', 'P', { tracking: 'T1' });
  app.toasts.length = 0;
  await flush(app);
  assert.deepEqual(plain(row(app, 'ebayPurchases', 'P')), { ...purchase({ tracking: 'T1' }), _serverVersion: 5, _updatedAt: app.server.rows.get('ebay_purchases/P').updated_at });
  assert.deepEqual([app.ctx.DB.singles.length, app.ctx.DB.etbs.length], [0, 0]);
  assert.deepEqual(copies(app, ITEM_LEAD).sort((x, y) => x.createdAtSeq - y.createdAtSeq), [{ ...added[0], listPrice: 70 }, added[1]], 'copies hold the latest bytes');
  settled(app);
  assert.deepEqual(app.toasts, [{ message: 'Purchase not completed: "Purchase P" was changed on another device. The 2 items it added were removed.', dur: 15000, look: true }]);
  app.toasts.length = 0;
  assert.equal(await app.ctx.undoLast(), false);
  // and it can be completed again
  await complete(app, [{ table: 'singles', name: 'New card', cost: 100 }]);
  await flush(app);
  assert.equal(app.server.data('ebay_purchases', 'P').status, 'Completed');
  assert.equal(app.ctx.DB.singles.length, 1);
  settled(app);
});

test('eBay completion: a purchase that is not the refused row loses the completion and its local links, and keeps a later edit', async () => {
  const app = await open({ ebayPurchases: [purchase()] });
  await complete(app, [{ table: 'singles', name: 'New card', cost: 50 }, { table: 'singles', name: 'Other card', cost: 50 }]);
  edit(app, 'ebayPurchases', 'P', { notes: 'left at the door' });
  assert.equal(row(app, 'ebayPurchases', 'P')._linkedInventory.length, 2);
  const taken = app.ctx.DB.singles.find(item => item.name === 'Other card').id;
  app.server.rows.set('singles/' + taken, { id: taken, data: { name: 'Taken id' }, row_version: 3, updated_at: '2026-10-05T01:00:00.000Z' });
  await flush(app);
  const left = plain(row(app, 'ebayPurchases', 'P'));
  assert.deepEqual(data(left), purchase({ notes: 'left at the door' }));
  assert.deepEqual(left._linkedInventory, [{ table: 'singles', id: taken }], 'no link to a removed item');
  assert.deepEqual(plain(app.ctx.DB.singles.map(item => item.name)), ['Taken id']);
});

test('a sale of an item the refused completion added goes with it', async () => {
  const app = await open({ ebayPurchases: [purchase()] });
  await complete(app, [{ table: 'singles', name: 'New card', cost: 100 }]);
  await app.settle(3);
  sellAgain(app, [['singles', app.ctx.DB.singles[0].id]], '2099-01-01');
  app.server.edit('ebay_purchases', 'P', { tracking: 'T1' });
  app.toasts.length = 0;
  await flush(app);
  assert.deepEqual([app.ctx.DB.singles.length, app.ctx.DB.sales.length], [0, 0]);
  assert.equal(copies(app, ITEM_LEAD)[0].status, 'Available');
  assert.equal(copies(app, SALE_LEAD).length, 1);
  settled(app);
  assert.equal(said(app)[0].message, 'Purchase not completed: "Purchase P" was changed on another device. The 1 item it added was removed. ' +
    'A sale of its items was not recorded. Log the sale again if it still stands. Details are in History.');
});

// ── a second tab on the same storage ──
async function during(storage, run) {
  const events = [];
  const unhook = hookWrites(storage, (kind, key, value, write) => {
    const oldValue = storage.getItem(key);
    write();
    if (oldValue !== value) events.push({ type: 'storage', key, oldValue, newValue: value });
  });
  try { await run(); } finally { unhook(); }
  return events;
}
async function twoTabs(tables) {
  const first = await open(tables);
  const second = await reopen(first);
  const act = async (tab, run, tell = true) => {
    const events = await during(first.localStorage, run);
    if (tell) events.forEach(event => (tab === first ? second : first).sandbox.dispatchEvent(event));
    return events;
  };
  return { first, second, act };
}

for (const told of [true, false]) {
  test('second tab: the tab that made the sale does not bring it back' + (told ? '' : ', even when it heard nothing'), async () => {
    const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B'), slab('C')], singles: [single('D', { qty: 3 })] });
    await act(second, () => { sell(second, [['slabs', 'A'], ['slabs', 'B'], ['singles', 'D']]); });
    first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
    await act(second, () => { edit(second, 'slabs', 'B', { notes: 'typed in the second tab' }); });
    await act(first, async () => { assert.equal(await first.ctx._flushMutationGroups(), true); }, told);
    assert.deepEqual(names(first), []);
    if (told) assert.deepEqual(names(second), []);
    // The second tab saves and syncs something of its own.
    await act(second, async () => { edit(second, 'slabs', 'C', { notes: 'unrelated' }); await flush(second); });
    assert.deepEqual(names(second), []);
    assert.equal(row(second, 'slabs', 'B').status, 'Available');
    assert.equal(row(second, 'slabs', 'B').notes, 'typed in the second tab');
    assert.equal(row(second, 'singles', 'D').qty, 3);
    second.toasts.length = 0;
    assert.equal(second.ctx.undoStack.length, 0);
    await act(first, () => flush(first));
    await act(second, () => flush(second));
    assert.equal(first.server.sent().filter(op => op.table === 'sales').length, 3, 'only the refused transaction ever carried the sales');
    assert.equal([...first.server.rows.keys()].some(key => key.startsWith('sales/')), false);
    assert.equal(first.server.data('slabs', 'B').status, 'Available');
    assert.equal(first.server.data('singles', 'D').qty, 3);
    assert.equal(first.server.data('slabs', 'A').status, 'Available');
    const fresh = await reopen(first);
    assert.deepEqual(names(fresh), []);
    assert.equal(row(fresh, 'slabs', 'B').status, 'Available');
    await flush(fresh);
    settled(fresh);
  });
}

test('second tab: an idle tab that writes its old copy to storage does not put Sold or the sale back', async () => {
  const first = await open({ slabs: [slab('A'), slab('B')] });
  sell(first, [['slabs', 'A'], ['slabs', 'B']]);
  const third = await reopen(first); // loaded after the sale, so it holds Sold and the sale
  assert.equal(row(third, 'slabs', 'B').status, 'Sold');
  first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  assert.equal(await first.ctx._flushMutationGroups(), true);
  const events = await during(first.localStorage, () => { third.ctx.saveData(); });
  events.forEach(event => first.sandbox.dispatchEvent(event));
  assert.deepEqual(names(first), []);
  assert.equal(row(first, 'slabs', 'B').status, 'Available');
  const fresh = await reopen(first);
  assert.deepEqual(names(fresh), []);
  assert.equal(row(fresh, 'slabs', 'B').status, 'Available');
  await flush(fresh);
  settled(fresh);
});

test('second tab: a sale made after the rollback is not mistaken for the cancelled one', async () => {
  const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B')] });
  await act(first, () => { sell(first, [['slabs', 'A'], ['slabs', 'B']]); });
  first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  await act(first, () => flush(first));
  await act(first, () => { sell(first, [['slabs', 'B']]); });
  await act(first, () => flush(first));
  await act(second, () => flush(second));
  const fresh = await reopen(first);
  for (const app of [first, fresh]) {
    assert.equal(row(app, 'slabs', 'B').status, 'Sold');
    assert.equal(app.ctx.DB.sales.length, 1);
    settled(app);
  }
  assert.equal(row(second, 'slabs', 'B').status, 'Sold');
});

test('second tab: both tabs send the same sale, the later answer finds it settled', async () => {
  const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B')] });
  await act(first, () => { sell(first, [['slabs', 'A'], ['slabs', 'B']]); });
  first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  let release;
  const real = first.server.fetch;
  second.fetchMock.setDefault(async (url, opts) => { const answer = await real(url, opts); await new Promise(resolve => { release = resolve; }); return answer; });
  const waiting = second.ctx._flushMutationGroups();
  await second.settle(3);
  assert.equal(await first.ctx._flushMutationGroups(), true);
  second.fetchMock.setDefault(real);
  release();
  assert.equal(await waiting, true);
  assert.deepEqual(names(second), []);
  assert.equal(copies(first, SALE_LEAD).length, 2, 'one copy a sale');
  assert.deepEqual(said(second), []);
  await flush(first);
  await flush(second);
  assert.equal(first.server.data('slabs', 'B').status, 'Available');
  settled(await reopen(first));
});

test('second tab: an edit of the sale waiting there gets its own Changelog copy', async () => {
  const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B')] });
  await act(second, () => { sell(second, [['slabs', 'A'], ['slabs', 'B']]); });
  const id = second.ctx.DB.sales[0].id;
  await act(second, () => { edit(second, 'sales', id, { buyer: 'typed in the second tab' }); });
  first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  await act(first, () => flush(first));
  assert.deepEqual(copies(first, SALE_LEAD).filter(sale => sale.id === id).map(sale => sale.buyer).sort(), ['', 'typed in the second tab']);
  await act(second, () => flush(second));
  settled(await reopen(first));
});

test('a removed sale that is imported again from its copy stays', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B')] }, [['slabs', 'B']]);
  await flush(app);
  const sale = copies(app, SALE_LEAD).find(item => item.inventoryId === 'B');
  app.ctx.DB.sales.push(structuredClone(sale));
  edit(app, 'slabs', 'B', { status: 'Sold' });
  app.server.online = false;
  await app.settle(3);
  edit(app, 'sales', sale.id, {});
  await flush(app);
  const reloaded = await reopen(app);
  app.server.online = true;
  await flush(reloaded);
  for (const tab of [app, reloaded]) {
    assert.deepEqual(plain(tab.ctx.DB.sales.map(item => item.id)), [sale.id]);
    assert.equal(row(tab, 'slabs', 'B').status, 'Sold');
  }
  assert.equal(app.server.data('sales', sale.id).inventoryId, 'B');
  assert.equal(app.server.data('slabs', 'B').status, 'Sold');
});

test('the server already has the sale: it stays, with the ordinary notice and no word that it was not recorded', async () => {
  const app = await open({ slabs: [slab('A')] });
  const [sale] = sell(app, [['slabs', 'A']]);
  const operations = groups(app)[0].operations; // sent once, the answer was lost, and the receipt is gone by the next try
  operations.forEach(op => app.server.rows.set(op.table + '/' + op.id, { id: op.id, data: op.data, row_version: op.expected_version + 1, updated_at: '2026-10-05T01:00:00.000Z' }));
  await flush(app);
  assert.deepEqual(plain(app.ctx.DB.sales.map(item => item.id)), [sale.id]);
  assert.equal(row(app, 'slabs', 'A').status, 'Sold');
  assert.deepEqual(said(app), []);
  assert.equal(app.toasts.some(item => item.message.startsWith('Sync conflict on')), true);
  settled(app);
});

test('the record left for other tabs goes after a week', async () => {
  const { app } = await conflictOnA({ slabs: [slab('B')] }, [['slabs', 'B']]);
  const records = () => [...app.localStorage._store].filter(([key]) => key.startsWith('_kjrMutationCancelV1:'));
  await flush(app);
  const [[key, raw]] = records();
  app.localStorage.setItem(key, JSON.stringify({ ...JSON.parse(raw), ts: Date.now() - 8 * 86400000 }));
  sell(app, [['slabs', 'A'], ['slabs', 'B']]);
  app.server.edit('slabs', 'A', { notes: 'again' });
  await flush(app);
  assert.equal(records().length, 1);
  assert.notEqual(records()[0][0], key);
});

// ── a cancelled sale brought back on purpose ──
const pause = () => new Promise(resolve => setTimeout(resolve, 3)); // the restore is later than the cancellation
const saleIds = app => plain(app.ctx.DB.sales.map(sale => sale.id));
const stored = app => JSON.parse(app.localStorage.getItem('pokeinventory_v3')).sales.map(sale => sale.id);
async function restoreBackup(app) {
  app.ctx.kjrConfirm = async () => true;
  await app.ctx.restoreVersion('backup');
  await app.settle();
}
// A version backup of what is stored now.
const backup = app => app.localStorage.setItem('pokeinv_versions',
  JSON.stringify([{ id: 'backup', name: 'backup', ts: 1, data: app.localStorage.getItem('pokeinventory_v3') }]));

test('a cancelled sale brought back by a version restore and synced stays in the next load and in other tabs', async () => {
  const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B')] });
  await act(first, () => { sell(first, [['slabs', 'A'], ['slabs', 'B']]); backup(first); });
  const ids = saleIds(first).sort();
  first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  await act(first, () => flush(first));
  assert.deepEqual(saleIds(first), []);
  await pause();
  await act(first, async () => { await restoreBackup(first); await flush(first); });
  assert.deepEqual(saleIds(first).sort(), ids);
  assert.ok(first.ctx.DB.sales.every(sale => sale._serverVersion >= 1), 'the server has them');
  assert.equal(markers(first).some(marker => marker.table === 'sales'), false, 'and no marker speaks for them any more');
  assert.deepEqual(saleIds(second).sort(), ids, 'the other tab shows them');
  await act(second, () => { edit(second, 'slabs', 'B', { notes: 'second tab' }); });
  assert.deepEqual(stored(first).sort(), ids, 'and does not write them out of storage');
  // Offline, so the load has only storage to go by and no pull can put them back.
  first.server.online = false;
  const fresh = await reopen(first);
  assert.deepEqual(saleIds(fresh).sort(), ids);
  assert.deepEqual(saleIds(first).sort(), ids);
  assert.ok(ids.every(id => first.server.rows.has('sales/' + id)));
});

test('a cancelled sale brought back but not synced yet is kept by a second tab, a third load, and storage', async () => {
  for (const how of ['restore', 'import']) {
    const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B')] });
    await act(first, () => { sell(first, [['slabs', 'A'], ['slabs', 'B']]); backup(first); });
    const ids = saleIds(first).sort();
    first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
    await act(first, () => flush(first));
    assert.deepEqual([saleIds(first), saleIds(second)], [[], []]);
    const cancelled = copies(first, SALE_LEAD);
    await pause();
    first.server.online = false;
    await act(first, async () => {
      if (how === 'restore') return restoreBackup(first);
      first.ctx.kjrConfirm = async () => true; // only Replace keeps the ids of the file
      const cols = ['id', 'dateSold', 'product', 'costPrice', 'totalCollected', 'inventoryId', 'inventoryTable'];
      Object.entries({ 'import-type': 'sales', 'import-mode': 'replace', 'import-data': [cols, ...cancelled.map(sale => cols.map(col => sale[col]))].map(line => line.join(',')).join('\r\n') })
        .forEach(([field, value]) => { first.document.getElementById(field).value = value; });
      await first.ctx.importData();
    });
    assert.deepEqual(saleIds(first).sort(), ids, how);
    assert.deepEqual(saleIds(second).sort(), ids, how + ', second tab');
    await act(second, () => { edit(second, 'slabs', 'B', { notes: 'second tab' }); });
    assert.deepEqual(stored(first).sort(), ids, how + ', storage after the second tab saved');
    const third = await reopen(first);
    assert.deepEqual(saleIds(third).sort(), ids, how + ', next load');
    first.server.online = true;
    for (const tab of [first, second, third]) await flush(tab);
    assert.ok(ids.every(id => first.server.rows.has('sales/' + id)), how + ', on the server');
    assert.deepEqual(saleIds(await reopen(first)).sort(), ids, how + ', after the sync');
  }
});

test('a tab that never heard of the cancellation gives up its old copy, not the one brought back elsewhere', async () => {
  const { first, second, act } = await twoTabs({ slabs: [slab('A'), slab('B')] });
  await act(second, () => { sell(second, [['slabs', 'A'], ['slabs', 'B']]); });
  await act(first, () => { backup(first); });
  const ids = saleIds(first).sort();
  first.server.edit('slabs', 'A', { notes: 'changed on the phone' });
  await act(first, () => flush(first), false);
  await pause();
  first.server.online = false;
  await act(first, () => restoreBackup(first), false);
  const waiting = markers(first).filter(marker => marker.table === 'sales').map(marker => marker.token).sort();
  assert.equal(waiting.length, 2);
  await act(second, () => flush(second), false); // its first word of either
  assert.deepEqual(saleIds(second).sort(), ids);
  assert.deepEqual(markers(first).filter(marker => marker.table === 'sales').map(marker => marker.token).sort(), waiting, 'the first tab still has them to upload');
  first.server.online = true;
  await flush(first);
  assert.ok(ids.every(id => first.server.rows.has('sales/' + id)));
});

test('a hidden tab holds the message until it is looked at, once, with any later one', async () => {
  const app = await open({ slabs: ['A', 'B', 'C', 'D'].map(id => slab(id)) });
  app.document.hidden = true;
  sell(app, [['slabs', 'A'], ['slabs', 'B']]);
  app.server.edit('slabs', 'A', { notes: 'phone' });
  await flush(app);
  sell(app, [['slabs', 'C'], ['slabs', 'D']]);
  app.server.edit('slabs', 'C', { notes: 'phone' });
  await flush(app);
  assert.deepEqual(said(app), [], 'nobody is looking');
  app.ctx._showMutationCancelNotes(); // a visibilitychange that leaves it hidden
  assert.deepEqual(said(app), []);
  app.document.hidden = false;
  app.ctx._showMutationCancelNotes();
  const tail = 'Log the sale again if it still stands. Details are in History.';
  assert.deepEqual(said(app), [{ message: 'Sale not recorded: "Slab A" was changed on another device. Back in stock: Slab B. ' + tail +
    ' Sale not recorded: "Slab C" was changed on another device. Back in stock: Slab D. ' + tail, dur: 15000, look: true }]);
  app.ctx._showMutationCancelNotes();
  await flush(app);
  assert.equal(said(app).length, 1, 'shown once');
  assert.match(fs.readFileSync(ROOT + '/app.js', 'utf8'), /^document\.addEventListener\('visibilitychange', _showMutationCancelNotes\);$/m);
});
