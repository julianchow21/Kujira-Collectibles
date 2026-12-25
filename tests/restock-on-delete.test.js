'use strict';
// PKMN-86: deleting a sale linked to inventory offers to put the item back in stock, and restoring that sale can take it out again.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  loadApp, makeSeed, plain, syncRequest, syncSuccessResponse, syncPullResponse, syncOperations,
} = require('./harness.js');

const preview = { hostname: 'localhost', protocol: 'http:' };
const single = extra => ({ id: 'one', name: 'Synthetic single', qty: 1, costPrice: 10, status: 'Available', _serverVersion: 3, ...extra });
const slab = extra => ({ id: 'slab', name: 'Synthetic slab', grader: 'PSA', grade: '10', costPrice: 50, status: 'Available', ...extra });
const etb = extra => ({ id: 'etb', product: 'Synthetic ETB', totalPrice: 60, status: 'In Stock', ...extra });
const box = extra => ({ id: 'box', product: 'Synthetic box', qty: 3, totalPrice: 540, status: 'Unopened Stock', ...extra });
const pack = extra => ({ id: 'pack', product: 'Synthetic pack', qty: 4, unitPrice: 5, totalPrice: 20, status: 'Sealed', ...extra });
const sale = (id, table, rowId, extra) => ({ id, dateSold: '1 Oct 2026', product: 'Sale of ' + rowId, costPrice: 10,
  totalCollected: 20, shippingCost: 0, fees: 0, channel: 'Carousell', profit: 10, inventoryId: rowId, inventoryTable: table, ...extra });

const load = (tables, options = { location: preview }) => loadApp({ seed: makeSeed({ singles: [], ...tables }), ...options });
const row = (app, table) => app.ctx.DB[table][0];
const stock = (app, table) => { const r = row(app, table); return [r.status, r.qty, r.totalPrice]; };
const trashed = (app, id) => app.ctx.DB.trash.filter(e => e.data.originalId === id).at(-1);

// Scripted answers, in order. Anything asked after the script runs out is a "no".
function answer(app, ...answers) {
  const asked = [];
  app.ctx.kjrConfirm = async (msg, opts) => { asked.push({ msg, ok: opts.ok, cancel: opts.cancel }); return answers.shift() === true; };
  return asked;
}
function toasts(app) {
  const seen = [];
  app.ctx.toast = app.ctx.toastError = app.ctx.toastInfo = message => seen.push(message);
  return seen;
}
// The real cart: add the row, price it, confirm. Returns the ids of the new sales.
function sell(app, table, id, units = 1) {
  const current = app.ctx.DB[table].find(r => r.id === id);
  app.ctx.cmdSellResults = [{ ...plain(current), _table: table }];
  app.ctx.cmdSellAddToCart(0);
  const line = app.ctx.cmdSellCart.find(l => l._table === table && l.id === id);
  app.ctx.cmdSellSetPrice(line.id, '250');
  if (units > 1) app.ctx.cmdSellSetQty(line.id, units - 1);
  const before = new Set(app.ctx.DB.sales.map(s => s.id));
  Object.entries({ 'cmd-sell-date': '2026-10-03', 'cmd-sell-ship': '0', 'cmd-sell-fees': '0', 'cmd-sell-channel': 'Carousell', 'cmd-sell-buyer': '' })
    .forEach(([field, value]) => { app.document.getElementById(field).value = value; });
  app.ctx.cmdConfirmSell();
  app.ctx.cmdSellClearCart();
  const ids = app.ctx.DB.sales.filter(s => !before.has(s.id)).map(s => s.id);
  assert.equal(ids.length, units, 'one sale per unit');
  return ids;
}
async function del(app, id, yes = true) {
  const asked = answer(app, true, yes);
  await app.ctx.deleteItem(id, 'sales');
  return asked;
}
async function restore(app, saleId, take = true) {
  const asked = answer(app, take);
  await app.ctx.restoreFromTrash(trashed(app, saleId).id);
  return asked;
}

test('acceptance: delete the sale of a sold single and answer Yes, the row is Available at its old quantity and the sale is in Trash', async () => {
  const app = await load({ singles: [single()] });
  const [id] = sell(app, 'singles', 'one');
  assert.equal(row(app, 'singles').status, 'Sold');
  assert.equal(app.ctx.DB.sales.length, 1);
  const seen = toasts(app);
  const asked = await del(app, id);
  assert.equal(row(app, 'singles').status, 'Available');
  assert.equal(row(app, 'singles').qty, 1);
  assert.equal(app.ctx.DB.sales.length, 0);
  assert.equal(trashed(app, id).data.reason, 'restocked');
  assert.equal(asked.length, 2);
  assert.match(asked[1].msg, /Put back in stock\?.*\n\nSynthetic single: 0 in stock now, 1 after$/);
  assert.deepEqual([asked[1].ok, asked[1].cancel], ['Put back', 'Leave as sold']);
  assert.equal(seen.at(-1), 'Moved to trash · 1 item back in stock');
  const log = JSON.parse(app.localStorage.getItem('pokeinv_changelog'));
  assert.equal(log.filter(e => e.action === 'edit' && e.extra === 'status: Sold → Available · back in stock (sale deleted)').length, 1);
});

test('through the real prompt, the restock question waits for its own answer', async () => {
  const app = await load({ singles: [single({ status: 'Sold' })], sales: [sale('s1', 'singles', 'one')] });
  const dialog = app.document.getElementById('kjr-confirm-dialog');
  // As in a browser: close() fires the close event a task later, after the next prompt may already be open.
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; setImmediate(() => dialog.dispatchEvent({ type: 'close' })); };
  const click = () => app.document.getElementById('kjr-confirm-ok').onclick();
  const done = app.ctx.deleteItem('s1', 'sales');
  click();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(dialog.open, true);
  assert.match(app.document.getElementById('kjr-confirm-msg').innerHTML, /Put back in stock\?/);
  assert.equal(app.ctx.DB.sales.length, 1);
  click();
  await done;
  assert.equal(row(app, 'singles').status, 'Available');
});

test('No deletes only the sale', async () => {
  const app = await load({ singles: [single()] });
  const [id] = sell(app, 'singles', 'one');
  const before = plain(row(app, 'singles'));
  const seen = toasts(app);
  await del(app, id, false);
  assert.deepEqual(plain(row(app, 'singles')), before);
  assert.equal(app.ctx.DB.sales.length, 0);
  assert.equal(trashed(app, id).data.reason, 'single');
  assert.equal(seen.at(-1), 'Moved to trash · view in 🗑 tab');
});

test('an unlinked sale asks nothing extra', async () => {
  const app = await load({ sales: [{ ...sale('s1'), inventoryId: undefined, inventoryTable: undefined }] });
  const asked = await del(app, 's1');
  assert.equal(asked.length, 1);
  assert.equal(app.ctx.DB.sales.length, 0);
  assert.equal(trashed(app, 's1').data.reason, 'single');
});

test('a slab and an ETB only change status', async () => {
  for (const [table, seed, status] of [['slabs', slab(), 'Available'], ['etbs', etb(), 'In Stock']]) {
    const app = await load({ [table]: [seed] });
    const [id] = sell(app, table, seed.id);
    const sold = plain(row(app, table));
    await del(app, id);
    assert.deepEqual(plain(row(app, table)), { ...sold, status });
  }
});

test('a single of three, one sold then deleted, is back to three', async () => {
  const app = await load({ singles: [single({ qty: 3 })] });
  const [id] = sell(app, 'singles', 'one');
  assert.equal(row(app, 'singles').qty, 2);
  await del(app, id);
  assert.equal(row(app, 'singles').qty, 3);
  assert.equal(row(app, 'singles').status, 'Available');
});

test('a single of two sold in one cart comes back one sale at a time', async () => {
  const app = await load({ singles: [single({ qty: 2 })] });
  const [first, second] = sell(app, 'singles', 'one', 2);
  assert.equal(row(app, 'singles').status, 'Sold');
  await del(app, first);
  assert.deepEqual([row(app, 'singles').status, row(app, 'singles').qty], ['Available', 1]);
  const asked = await del(app, second);
  assert.match(asked[1].msg, /1 in stock now, 2 after/);
  assert.deepEqual([row(app, 'singles').status, row(app, 'singles').qty], ['Available', 2]);
});

test('one box of three at 540, sold then deleted, is three at 540 with its status unchanged', async () => {
  const app = await load({ boosterBoxes: [box({ status: 'Reserved', unopened: 1 })] });
  const [id] = sell(app, 'boosterBoxes', 'box');
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Reserved', 2, 360]);
  await del(app, id);
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Reserved', 3, 540]);
});

test('a box sold out in two sales returns to the exact total whichever sale is deleted first', async () => {
  for (const total of [540, 100]) {
    for (const reverse of [false, true]) {
      const app = await load({ boosterBoxes: [box({ totalPrice: total })] });
      const ids = [...sell(app, 'boosterBoxes', 'box'), ...sell(app, 'boosterBoxes', 'box', 2)];
      assert.equal(row(app, 'boosterBoxes').status, 'Sold');
      for (const id of reverse ? ids.reverse() : ids) await del(app, id);
      assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 3, total]);
    }
  }
});

test('a box sale from before v4.13 sold the whole row, so only the status flips', async () => {
  const app = await load({ boosterBoxes: [box({ status: 'sold' })], sales: [sale('s1', 'boosterBoxes', 'box')] });
  const asked = await del(app, 's1');
  assert.match(asked[1].msg, /Synthetic box: 0 in stock now, 3 after/);
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 3, 540]);

  const active = await load({ boosterBoxes: [box()], sales: [sale('s1', 'boosterBoxes', 'box')] });
  assert.equal((await del(active, 's1')).length, 1, 'an active row has nothing to flip');
});

test('a box with one costed and one older sale counts the costed sale only, and marks only that one restocked', async () => {
  const app = await load({ boosterBoxes: [box({ status: 'Sold', qty: 1, totalPrice: 180 })],
    sales: [sale('old', 'boosterBoxes', 'box'), sale('new', 'boosterBoxes', 'box', { inventoryCost: 180 })] });
  app.ctx.selectedIds.sales.add('old');
  app.ctx.selectedIds.sales.add('new');
  answer(app, true, true);
  await app.ctx.deleteSelected('sales');
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 1, 180]);
  assert.equal(trashed(app, 'new').data.reason, 'restocked');
  assert.equal(trashed(app, 'old').data.reason, 'bulk');
});

test('a pack sale gives back its cost when it carries one, and only its quantity when it does not', async () => {
  const app = await load({ boosterPacks: [pack({ qty: 2, totalPrice: 10 })] });
  const ids = sell(app, 'boosterPacks', 'pack', 2);
  assert.deepEqual([row(app, 'boosterPacks').status, row(app, 'boosterPacks').qty], ['Sold', 0]);
  await del(app, ids[0]);
  assert.deepEqual(stock(app, 'boosterPacks'), ['Sealed', 1, 5]);
  await del(app, ids[1]);
  assert.deepEqual(stock(app, 'boosterPacks'), ['Sealed', 2, 10]);

  const old = await load({ boosterPacks: [pack({ qty: 0, totalPrice: 20, status: 'Sold' })], sales: [sale('s1', 'boosterPacks', 'pack')] });
  await del(old, 's1');
  assert.deepEqual(stock(old, 'boosterPacks'), ['Sealed', 1, 20]);
});

test('a blank total stays blank', async () => {
  const app = await load({ boosterBoxes: [box({ totalPrice: '' })], sales: [sale('s1', 'boosterBoxes', 'box', { inventoryCost: 0 })] });
  await del(app, 's1');
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 4, '']);
  await restore(app, 's1');
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 3, '']);
});

test('opened, traded, missing and dealer-controlled rows are not asked about', async () => {
  const cases = [
    ['boosterBoxes', box({ status: 'Opened' })],
    ['singles', single({ status: 'Traded' })],
    ['singles', null],
    ['slabs', slab({ status: 'Sold', dealerCopyId: 'copy-1' })],
    ['slabs', slab({ status: 'Available' })],
  ];
  for (const [table, seed] of cases) {
    const app = await load({ [table]: seed ? [seed] : [], sales: [sale('s1', table, seed ? seed.id : 'gone')] });
    const before = plain(app.ctx.DB[table]);
    assert.equal((await del(app, 's1')).length, 1);
    assert.deepEqual(plain(app.ctx.DB[table]), before);
    assert.equal(trashed(app, 's1').data.reason, 'single');
  }
});

test('a bulk delete across tables asks once, lists five rows and marks only restocked sales', async () => {
  const slabs = Array.from({ length: 6 }, (_, n) => slab({ id: 'slab' + n, name: 'Slab ' + n, status: 'Sold' }));
  const app = await load({ slabs, etbs: [etb({ status: 'Sold' })],
    sales: [...slabs.map(s => sale('sale-' + s.id, 'slabs', s.id)), sale('sale-etb', 'etbs', 'etb'), sale('sale-gone', 'singles', 'gone')] });
  app.ctx.DB.sales.forEach(s => app.ctx.selectedIds.sales.add(s.id));
  const seen = toasts(app);
  const asked = answer(app, true, true);
  await app.ctx.deleteSelected('sales');
  assert.equal(asked.length, 2);
  const lines = asked[1].msg.split('\n\n')[1].split('\n');
  assert.equal(lines.length, 6);
  assert.equal(lines[5], 'and 2 more');
  assert.ok(app.ctx.DB.slabs.every(s => s.status === 'Available'));
  assert.equal(app.ctx.DB.etbs[0].status, 'In Stock');
  assert.equal(app.ctx.DB.sales.length, 0);
  assert.equal(trashed(app, 'sale-slab5').data.reason, 'restocked');
  assert.equal(trashed(app, 'sale-etb').data.reason, 'restocked');
  assert.equal(trashed(app, 'sale-gone').data.reason, 'bulk');
  assert.equal(seen.at(-1), '8 moved to trash · 7 items back in stock');
});

test('a pending sync transaction stops the whole delete with nothing changed', async () => {
  for (const bulk of [false, true]) {
    const app = await load({ slabs: [slab({ _serverVersion: 1 })], sales: [sale('free', 'singles', 'gone', { _serverVersion: 1 })] }, {});
    const [id] = sell(app, 'slabs', 'slab');
    const before = plain({ slabs: app.ctx.DB.slabs, sales: app.ctx.DB.sales });
    answer(app, true, true);
    if (bulk) {
      app.ctx.selectedIds.sales.add(id);
      app.ctx.selectedIds.sales.add('free');
      await app.ctx.deleteSelected('sales');
    } else await app.ctx.deleteItem(id, 'sales');
    assert.deepEqual(plain({ slabs: app.ctx.DB.slabs, sales: app.ctx.DB.sales }), before);
    assert.equal(app.localStorage.getItem('_kjrPendingTrashWrites'), null);
    assert.equal(app.ctx._readDeleteState().state.pending.length, 0);
  }
});

test('one Undo reverses the sale removal and the restock together', async () => {
  const app = await load({ boosterBoxes: [box()] });
  const [id] = sell(app, 'boosterBoxes', 'box');
  await del(app, id);
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 3, 540]);
  assert.equal(await app.ctx.undoLast(), true);
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 2, 360]);
  assert.deepEqual(plain(app.ctx.DB.sales.map(s => s.id)), [id]);
});

test('a row that changes while the delete is being prepared is left alone and named', async () => {
  const app = await load({ singles: [single({ status: 'Sold' })], sales: [sale('s1', 'singles', 'one')] });
  const original = app.ctx._preflightSourceDeletes;
  app.ctx._preflightSourceDeletes = async sources => { const targets = await original(sources); row(app, 'singles').status = 'Traded'; return targets; };
  const seen = toasts(app);
  await del(app, 's1');
  assert.equal(row(app, 'singles').status, 'Traded');
  assert.equal(app.ctx.DB.sales.length, 0);
  assert.equal(seen.at(-1), 'Moved to trash · stock left as it is for Synthetic single');
});

test('a second tap on Delete puts the item back once', async () => {
  const app = await load({ singles: [single({ qty: 2 })], sales: [sale('s1', 'singles', 'one')] });
  app.ctx.kjrConfirm = async () => true;
  await Promise.all([app.ctx.deleteItem('s1', 'sales'), app.ctx.deleteItem('s1', 'sales')]);
  assert.equal(row(app, 'singles').qty, 3);
});

test('a Trash copy that cannot be saved leaves the stock alone', async () => {
  const app = await load({ slabs: [slab({ status: 'Sold', _serverVersion: 1 })], sales: [sale('s1', 'slabs', 'slab', { _serverVersion: 1 })] }, {});
  const set = app.localStorage.setItem.bind(app.localStorage);
  app.localStorage.setItem = (key, value) => { if (key === '_kjrPendingTrashWrites') throw new Error('synthetic storage full'); return set(key, value); };
  await del(app, 's1');
  assert.equal(row(app, 'slabs').status, 'Sold');
  assert.equal(app.ctx.DB.sales.length, 1);
});

test('the name is escaped in both questions', async () => {
  const app = await load({ slabs: [slab({ name: '<img src=x onerror=1>', status: 'Sold' })], sales: [sale('s1', 'slabs', 'slab')] });
  const asked = await del(app, 's1');
  const again = await restore(app, 's1');
  for (const msg of [asked[1].msg, again[0].msg]) {
    assert.ok(msg.includes('&lt;img src=x onerror=1&gt;'));
    assert.ok(!msg.includes('<img'));
  }
});

test('restore with Take out takes one unit out again, and delete, restore, delete repeats on the same numbers', async () => {
  // An emptied box row keeps the quantity and total of its last lot, so after a restore it holds the one unit taken out, not the lot of three.
  const cases = [
    ['singles', single(), 1], ['singles', single({ qty: 3 }), 1], ['slabs', slab(), 1], ['etbs', etb(), 1],
    ['boosterBoxes', box(), 1], ['boosterBoxes', box({ totalPrice: 100 }), 3, ['Sold', 1, 33.34]],
    ['boosterPacks', pack(), 1], ['boosterPacks', pack({ qty: 1, totalPrice: 5 }), 1],
  ];
  for (const [table, seed, units, emptied] of cases) {
    const app = await load({ [table]: [seed] });
    const [id] = sell(app, table, seed.id, units);
    const sold = stock(app, table);
    await del(app, id);
    const back = stock(app, table);
    for (let pass = 0; pass < 2; pass++) {
      const asked = await restore(app, id);
      assert.equal(asked.length, 1);
      assert.match(asked[0].msg, /Take it out of stock again\?/);
      assert.deepEqual([asked[0].ok, asked[0].cancel], ['Take out', 'Leave in stock']);
      assert.equal(app.ctx.DB.sales.filter(s => s.id === id).length, 1);
      assert.deepEqual(stock(app, table), emptied || sold, table + ' after restore');
      await del(app, id);
      assert.deepEqual(stock(app, table), back, table + ' after the second delete');
    }
  }
});

test('restore of a box sale from before v4.13 marks the whole row Sold again', async () => {
  const app = await load({ boosterBoxes: [box({ status: 'Sold' })], sales: [sale('s1', 'boosterBoxes', 'box')] });
  await del(app, 's1');
  await restore(app, 's1');
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Sold', 3, 540]);
});

test('restore with Leave in stock brings back the sale only', async () => {
  const app = await load({ boosterBoxes: [box()] });
  const [id] = sell(app, 'boosterBoxes', 'box');
  await del(app, id);
  await restore(app, id, false);
  assert.deepEqual(stock(app, 'boosterBoxes'), ['Unopened Stock', 3, 540]);
  assert.equal(app.ctx.DB.sales.length, 1);
});

test('restore after the item was sold again restores the sale without asking and says so', async () => {
  const app = await load({ slabs: [slab()] });
  const [id] = sell(app, 'slabs', 'slab');
  await del(app, id);
  sell(app, 'slabs', 'slab');
  const seen = toasts(app);
  const asked = await restore(app, id);
  assert.equal(asked.length, 0);
  assert.equal(app.ctx.DB.sales.length, 2);
  assert.equal(row(app, 'slabs').status, 'Sold');
  assert.equal(seen.at(-1), 'Sale restored. Synthetic slab is not in stock, so stock was left as it is.');
});

test('a sale trashed by Mark as available also offers to take the item out on restore', async () => {
  const app = await load({ slabs: [slab({ status: 'Sold' })], sales: [sale('s1', 'slabs', 'slab')] });
  answer(app, true);
  await app.ctx.markStatus('slabs', 'slab', 'Available');
  assert.equal(trashed(app, 's1').data.reason, 'item-re-availed');
  assert.equal((await restore(app, 's1')).length, 1);
  assert.equal(row(app, 'slabs').status, 'Sold');
});

test('a sale deleted any other way restores without a question', async () => {
  for (const bulk of [false, true]) {
    const app = await load({ slabs: [slab({ status: 'Sold' })], sales: [sale('s1', 'slabs', 'slab')] });
    answer(app, true, false);
    if (bulk) { app.ctx.selectedIds.sales.add('s1'); await app.ctx.deleteSelected('sales'); }
    else await app.ctx.deleteItem('s1', 'sales');
    assert.equal((await restore(app, 's1')).length, 0);
    assert.equal(app.ctx.DB.sales.length, 1);
    assert.equal(row(app, 'slabs').status, 'Sold');
  }
});

// A stand-in for the Worker: deletes make a Trash row and a tombstone, a restore consumes both.
function serve(app) {
  const operations = [], trash = new Map(), tombstones = new Map();
  app.fetchMock.route('/sync/v2/mutate', (_url, options) => {
    for (const op of syncRequest(options).operations) {
      operations.push(op);
      const key = op.table + '/' + op.id;
      if (op.type === 'delete') {
        trash.set(op.trash.id, { id: op.trash.id, data: op.trash.data, row_version: 1, updated_at: '2026-09-04T00:00:00.000Z' });
        tombstones.set(key, { table: op.table, id: op.id, row_version: op.expected_version + 1, deleted_at: '2026-09-04T00:00:00.000Z' });
      }
      if (op.type === 'restore') { trash.delete(op.trash_id); tombstones.delete(key); }
    }
    return syncSuccessResponse(options);
  });
  app.fetchMock.route('/sync/v2/pull', () => syncPullResponse({ trash: [...trash.values()] }, [...tombstones.values()]));
  return operations;
}
const synced = () => load({ singles: [single({ status: 'Sold' })], sales: [sale('s1', 'singles', 'one', { _serverVersion: 2 })] }, {});

test('live: the server gets reason restocked with the allowed keys only, and the inventory row uploads on its current version', async () => {
  const app = await synced();
  const operations = serve(app);
  await del(app, 's1');
  await app.ctx._flushDirtyToSupabase();
  const deletion = operations.find(op => op.type === 'delete' && op.table === 'sales');
  assert.equal(deletion.trash.data.reason, 'restocked');
  assert.deepEqual(Object.keys(deletion.trash.data).sort(), ['deletedAt', 'item', 'originalId', 'originalTable', 'reason']);
  assert.deepEqual(deletion.trash.data.item, plain({ ...sale('s1', 'singles', 'one'), _serverVersion: 2 }), 'the sale row, unmodified');
  const upload = operations.find(op => op.table === 'singles');
  assert.equal(upload.expected_version, 3);
  assert.equal(upload.data.status, 'Available');
  assert.equal(syncOperations(app.fetchMock).filter(op => op.table === 'singles').length, 1);
});

test('live: delete, restore with Take out, delete again', async () => {
  const app = await synced();
  const operations = serve(app);
  for (let pass = 0; pass < 2; pass++) {
    await del(app, 's1');
    await app.ctx._flushDirtyToSupabase();
    assert.equal(row(app, 'singles').status, 'Available');
    assert.equal(app.ctx.DB.sales.length, 0);
    const asked = await restore(app, 's1');
    assert.equal(asked.length, 1);
    assert.equal(row(app, 'singles').status, 'Sold');
    assert.equal(row(app, 'singles').qty, 1);
    assert.equal(app.ctx.DB.sales.length, 1);
    await app.ctx._flushDirtyToSupabase();
  }
  assert.deepEqual(operations.filter(op => op.table === 'singles').map(op => [op.expected_version, op.data.status]),
    [[3, 'Available'], [4, 'Sold'], [5, 'Available'], [6, 'Sold']]);
});

test('live: a pending transaction on the row stops Take out before anything is queued', async () => {
  const app = await synced();
  serve(app);
  await del(app, 's1');
  await app.ctx._flushDirtyToSupabase();
  sell(app, 'singles', 'one');
  // the row is sold again in a queued transaction, then made active by hand, so only the pending check can stop the restore
  row(app, 'singles').status = 'Available';
  const groups = app.ctx._readMutationGroups().length;
  await restore(app, 's1');
  assert.equal(app.ctx._readMutationGroups().length, groups);
  assert.equal(app.ctx.DB.sales.some(s => s.id === 's1'), false);
  assert.equal(row(app, 'singles').status, 'Available');
});

test('offline, then reload, keeps both the removed sale and the returned item', async () => {
  const app = await synced();
  await del(app, 's1');
  const reloaded = await loadApp({ seed: null, storage: app.localStorage });
  assert.equal(reloaded.ctx.DB.singles[0].status, 'Available');
  assert.equal(reloaded.ctx.DB.sales.length, 0);
});
