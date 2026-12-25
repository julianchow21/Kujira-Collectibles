'use strict';
// PKMN-84: selling part of a Booster Box (or Pack) row charges only the units sold and keeps the rest, with their cost, in stock.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  loadApp, makeSeed, plain, jsonResponse, syncRequest, syncSuccessResponse,
} = require('./harness.js');

const box = extra => ({ id: 'box-row', product: 'Synthetic box', qty: 3, totalPrice: 540,
  status: 'Unopened Stock', _serverVersion: 4, ...extra });
const pack = extra => ({ id: 'pack-row', product: 'Synthetic pack', qty: 4, unitPrice: 5, totalPrice: 20,
  status: 'Sealed', _serverVersion: 2, ...extra });
const preview = { hostname: 'localhost', protocol: 'http:' };
const fill = (app, values) => Object.entries(values).forEach(([id, value]) => {
  app.document.getElementById(id).value = value;
});
const seeded = (row, options = {}) => {
  const table = row.id === 'pack-row' ? 'boosterPacks' : 'boosterBoxes';
  return loadApp({ seed: makeSeed({ [table]: [row] }), ...options });
};
function pick(app, table, id) {
  const current = app.ctx.DB[table].find(row => row.id === id);
  app.ctx.cmdSellResults = [{ ...plain(current), _table: table }];
  app.ctx.cmdSellAddToCart(0);
}
function addToCart(app, table, id, price = '250', qty = 1) {
  pick(app, table, id);
  const line = app.ctx.cmdSellCart.find(row => row._table === table && row.id === id);
  assert.ok(line, 'the actual add-to-cart flow creates a reviewed line');
  app.ctx.cmdSellSetPrice(line.id, price);
  if (qty > 1) app.ctx.cmdSellSetQty(line.id, qty - 1);
  return line;
}
function confirm(app) {
  fill(app, { 'cmd-sell-date': '2026-10-03', 'cmd-sell-ship': '0', 'cmd-sell-fees': '0',
    'cmd-sell-channel': 'Carousell', 'cmd-sell-buyer': 'Synthetic buyer' });
  app.ctx.cmdConfirmSell();
}
function sell(app, table, qty = 1, price = '250') {
  const id = table === 'boosterPacks' ? 'pack-row' : 'box-row';
  addToCart(app, table, id, price, qty);
  confirm(app);
  app.ctx.cmdSellClearCart();
}
async function sync(app) {
  app.fetchMock.route('/sync/v2/mutate', (_url, options) => syncSuccessResponse(options));
  assert.equal(await app.ctx._flushMutationGroups(), true);
}
const rowOf = (app, table = 'boosterBoxes') => app.ctx.DB[table][0];
const salesOf = app => plain(app.ctx.DB.sales);
const toCents = value => Math.round(value * 100);
const sum = values => values.reduce((total, value) => total + toCents(value), 0) / 100;

test('sealed part sale: one of three boxes takes a third of the cost and leaves two in stock', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes');
  const sales = salesOf(app);
  assert.equal(sales.length, 1);
  assert.equal(sales[0].costPrice, 180);
  assert.equal(sales[0].profit, 70);
  assert.equal(sales[0].inventoryCost, 180);
  assert.equal(sales[0].inventoryId, 'box-row');
  assert.equal(sales[0].inventoryTable, 'boosterBoxes');
  assert.equal(rowOf(app).status, 'Unopened Stock');
  assert.equal(rowOf(app).qty, 2);
  assert.equal(rowOf(app).totalPrice, 360);
});

test('sealed part sale: two of three, then the last one, keeping the last lot on the Sold row', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes', 2);
  assert.deepEqual(salesOf(app).map(sale => sale.costPrice), [180, 180]);
  assert.equal(rowOf(app).qty, 1);
  assert.equal(rowOf(app).totalPrice, 180);
  await sync(app);
  sell(app, 'boosterBoxes');
  assert.equal(salesOf(app).length, 3);
  assert.equal(sum(salesOf(app).map(sale => sale.costPrice)), 540);
  assert.equal(rowOf(app).status, 'Sold');
  assert.equal(rowOf(app).qty, 1);
  assert.equal(rowOf(app).totalPrice, 180);
});

test('sealed part sale: all three at once make three sales and leave the row quantity and total', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes', 3);
  assert.deepEqual(salesOf(app).map(sale => [sale.costPrice, sale.inventoryCost]), [[180, 180], [180, 180], [180, 180]]);
  assert.equal(rowOf(app).status, 'Sold');
  assert.equal(rowOf(app).qty, 3);
  assert.equal(rowOf(app).totalPrice, 540);
  assert.equal(app.ctx._readMutationGroups().length, 1);
});

test('sealed part sale: money is conserved to the cent for any order of part sales', async () => {
  for (const total of [100, 0.01, 540]) {
    for (const order of [[1, 1, 1], [2, 1], [1, 2], [3]]) {
      const app = await seeded(box({ totalPrice: total }));
      let sold = 0;
      for (const qty of order) {
        sell(app, 'boosterBoxes', qty);
        sold += qty;
        if (sold < 3) {
          const costs = sum(salesOf(app).map(sale => sale.costPrice));
          assert.equal(toCents(costs) + toCents(rowOf(app).totalPrice), toCents(total), total + ' ' + order);
          await sync(app);
        }
      }
      assert.equal(salesOf(app).length, 3);
      assert.equal(sum(salesOf(app).map(sale => sale.costPrice)), total, total + ' ' + order);
      assert.equal(rowOf(app).status, 'Sold');
    }
  }
});

test('sealed part sale: uneven cents go to the first boxes sold', async () => {
  const app = await seeded(box({ totalPrice: 100 }));
  assert.deepEqual(plain(app.ctx.kjrSealedUnitCosts(rowOf(app), 'boosterBoxes')), [33.34, 33.33, 33.33]);
  sell(app, 'boosterBoxes');
  assert.equal(salesOf(app)[0].costPrice, 33.34);
  assert.equal(rowOf(app).totalPrice, 66.66);
});

test('sealed part sale: the cart steps to the quantity, previews the same cost and refuses a fourth', async () => {
  const app = await seeded(box({ totalPrice: 100, carousellPrice: 50 }));
  const messages = [];
  app.ctx.toast = text => messages.push(text);
  pick(app, 'boosterBoxes', 'box-row');
  pick(app, 'boosterBoxes', 'box-row');
  const line = app.ctx.cmdSellCart[0];
  assert.equal(line.qty, 2);
  assert.equal(line.availQty, 3);
  assert.equal(line.price, 50);
  assert.equal(app.ctx.cmdLineCost(line), 66.67);
  const list = app.document.getElementById('cmd-sell-cart-list').innerHTML;
  assert.match(list, /class="sell-qty"/);
  assert.match(list, /3 avail/);
  assert.match(app.document.getElementById('cmd-sell-profit-preview').innerHTML, /Cost: <strong>S\$67</);
  pick(app, 'boosterBoxes', 'box-row');
  pick(app, 'boosterBoxes', 'box-row');
  assert.equal(line.qty, 3);
  assert.equal(messages.at(-1), 'Only 3 boxes available');
  app.ctx.cmdSellSetQty('box-row', 5);
  assert.equal(line.qty, 3);

  const one = await seeded(box({ qty: 1 }));
  one.ctx.toast = text => messages.push(text);
  pick(one, 'boosterBoxes', 'box-row');
  pick(one, 'boosterBoxes', 'box-row');
  assert.equal(messages.at(-1), 'Only 1 box available');
});

test('sealed part sale: the search line shows one box cost above a quantity of 1 and is unchanged at 1', async () => {
  const app = await seeded(box());
  const meta = extra => {
    app.ctx.cmdSellResults = [{ ...box(extra), _table: 'boosterBoxes' }];
    app.ctx.renderCmdSellResults();
    return app.document.getElementById('cmd-sell-preview').innerHTML;
  };
  assert.match(meta({}), /Qty: 3 boxes · Cost: S\$180\/box/);
  assert.match(meta({ totalPrice: 100 }), /Cost: S\$33\.34\/box/);
  assert.match(meta({ totalPrice: '' }), /Qty: 3 boxes · Cost: S\$-\/box/);
  assert.match(meta({ qty: 1 }), /Status: Unopened Stock · Cost: S\$540/);
});

test('sealed part sale: a blank quantity is one box', async () => {
  const row = box({ totalPrice: 180 });
  delete row.qty;
  const app = await seeded(row);
  sell(app, 'boosterBoxes');
  assert.equal(salesOf(app)[0].costPrice, 180);
  assert.equal(rowOf(app).status, 'Sold');
  assert.equal(rowOf(app).totalPrice, 180);
});

test('sealed part sale: a single box sells as before', async () => {
  const app = await seeded(box({ qty: 1, totalPrice: 180 }));
  sell(app, 'boosterBoxes');
  assert.equal(salesOf(app)[0].costPrice, 180);
  assert.equal(salesOf(app)[0].profit, 70);
  assert.equal(rowOf(app).status, 'Sold');
  assert.equal(rowOf(app).qty, 1);
  assert.equal(rowOf(app).totalPrice, 180);
});

test('sealed part sale: an invalid quantity cannot be added', async () => {
  for (const qty of [0, -1, 1.5]) {
    const app = await seeded(box());
    rowOf(app).qty = qty;
    pick(app, 'boosterBoxes', 'box-row');
    assert.equal(app.ctx.cmdSellCart.length, 0, String(qty));
  }
});

test('sealed part sale: a box with only a unit price charges it and keeps the total blank', async () => {
  const app = await seeded(box({ totalPrice: '', unitPrice: 150 }));
  sell(app, 'boosterBoxes');
  assert.equal(salesOf(app)[0].costPrice, 150);
  assert.equal(salesOf(app)[0].inventoryCost, 150);
  assert.equal(rowOf(app).qty, 2);
  assert.equal(rowOf(app).totalPrice, '');
});

test('sealed part sale: a pack part sale lowers the total, and emptying the row keeps it', async () => {
  const app = await seeded(pack());
  sell(app, 'boosterPacks', 1, '10');
  assert.equal(salesOf(app)[0].costPrice, 5);
  assert.equal(salesOf(app)[0].inventoryCost, 5);
  assert.equal(rowOf(app, 'boosterPacks').qty, 3);
  assert.equal(rowOf(app, 'boosterPacks').totalPrice, 15);
  assert.equal(rowOf(app, 'boosterPacks').unitPrice, 5);
  await sync(app);
  sell(app, 'boosterPacks', 3, '10');
  assert.equal(rowOf(app, 'boosterPacks').qty, 0);
  assert.equal(rowOf(app, 'boosterPacks').status, 'Sold');
  assert.equal(rowOf(app, 'boosterPacks').totalPrice, 15);
});

test('sealed part sale: a pack total that drifted from older part sales gives way to the unit price', async () => {
  const app = await seeded(pack({ qty: 3, unitPrice: 10, totalPrice: 50 }));
  sell(app, 'boosterPacks', 1, '12');
  assert.equal(salesOf(app)[0].costPrice, 10);
  assert.equal(rowOf(app, 'boosterPacks').totalPrice, 40);
  const short = await seeded(pack({ qty: 3, unitPrice: 10, totalPrice: 10 }));
  sell(short, 'boosterPacks', 1, '12');
  assert.equal(rowOf(short, 'boosterPacks').totalPrice, 0, 'never below 0');
  const rounded = await seeded(pack({ qty: 3, unitPrice: 33.33, totalPrice: 100 }));
  assert.deepEqual(plain(rounded.ctx.kjrSealedUnitCosts(rowOf(rounded, 'boosterPacks'), 'boosterPacks')), [33.34, 33.33, 33.33],
    'a difference that is only rounding still splits the total');
});

test('sealed part sale: other tables get no inventoryCost', async () => {
  const app = await loadApp({ seed: makeSeed({ etbs: [{ id: 'etb-row', product: 'Synthetic ETB', totalPrice: 60, status: 'In Stock' }] }) });
  addToCart(app, 'etbs', 'etb-row', '80');
  confirm(app);
  assert.equal(salesOf(app).length, 1);
  assert.equal(Object.hasOwn(salesOf(app)[0], 'inventoryCost'), false);
});

test('sealed part sale: undo returns all three boxes, the full total and no sale', async () => {
  const app = await seeded(box(), { location: preview });
  sell(app, 'boosterBoxes');
  assert.equal(rowOf(app).qty, 2);
  assert.equal(await app.ctx.undoLast(), true);
  assert.equal(rowOf(app).qty, 3);
  assert.equal(rowOf(app).totalPrice, 540);
  assert.equal(app.ctx.DB.sales.length, 0);
});

test('sealed part sale: offline, the row and the sale queue as one group and survive a reload', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes');
  const groups = plain(app.ctx._readMutationGroups());
  assert.equal(groups.length, 1);
  assert.equal(groups[0].operations.length, 2);
  const [inventory, sale] = groups[0].operations;
  assert.equal(inventory.table, 'booster_boxes');
  assert.equal(inventory.expected_version, 4);
  assert.equal(inventory.data.qty, 2);
  assert.equal(inventory.data.totalPrice, 360);
  assert.equal(sale.table, 'sales');
  assert.equal(sale.data.inventoryCost, 180);
  const reloaded = await loadApp({ seed: null, storage: app.localStorage });
  assert.equal(rowOf(reloaded).qty, 2);
  assert.equal(rowOf(reloaded).totalPrice, 360);
  assert.equal(salesOf(reloaded).length, 1);
  assert.equal(salesOf(reloaded)[0].inventoryCost, 180);
  assert.equal(reloaded.ctx._readMutationGroups().length, 1);
});

test('sealed part sale: a version conflict keeps the server row and removes the optimistic sales', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes', 2);
  app.fetchMock.route('/sync/v2/mutate', (_url, options) => {
    const request = syncRequest(options);
    return jsonResponse({ ok: false, code: 'version_conflict', mutation_id: request.mutation_id, conflicts: [{
      table: 'booster_boxes', id: 'box-row',
      current: { id: 'box-row', data: { product: 'Synthetic box', qty: 5, totalPrice: 900, status: 'Unopened Stock' },
        row_version: 9, updated_at: '2026-09-05T00:00:00.000Z' }, tombstone: null,
    }] }, 409);
  });
  assert.equal(await app.ctx._flushMutationGroups(), true);
  assert.equal(rowOf(app).qty, 5);
  assert.equal(rowOf(app).totalPrice, 900);
  assert.equal(rowOf(app)._serverVersion, 9);
  assert.equal(app.ctx.DB.sales.length, 0);
});

test('sealed part sale: editing a sale keeps inventoryCost', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes');
  await sync(app);
  app.ctx.openEditSale(salesOf(app)[0].id);
  fill(app, { 'msa-total': '260' });
  await app.ctx.saveSale();
  assert.equal(salesOf(app)[0].totalCollected, 260);
  assert.equal(salesOf(app)[0].inventoryCost, 180);
});

async function importSales(app, raw) {
  app.ctx.kjrConfirm = async () => true;
  fill(app, { 'import-type': 'sales', 'import-mode': 'replace', 'import-data': raw });
  await app.ctx.importData();
}

test('sealed part sale: CSV export then import keeps inventoryCost', async () => {
  const app = await seeded(box({ totalPrice: 100 }), { location: preview });
  sell(app, 'boosterBoxes');
  let csv;
  app.ctx.dl = (_name, content) => { csv = content; };
  app.ctx.exportCSV('sales');
  assert.match(csv.split('\r\n')[0], /,notes,inventoryCost$/);
  await importSales(app, csv);
  assert.equal(salesOf(app).length, 1);
  assert.equal(salesOf(app)[0].inventoryCost, 33.34);
});

test('sealed part sale: a CSV without inventoryCost, or with a blank one, imports without the field', async () => {
  for (const raw of [
    'id,dateSold,product,costPrice,totalCollected\r\nold-sale,3 Oct 2026,Synthetic box,180,250',
    'id,dateSold,product,costPrice,totalCollected,inventoryCost\r\nold-sale,3 Oct 2026,Synthetic box,180,250,',
  ]) {
    const app = await loadApp({ seed: makeSeed({ sales: [] }), location: preview });
    await importSales(app, raw);
    assert.equal(salesOf(app).length, 1);
    assert.equal(Object.hasOwn(salesOf(app)[0], 'inventoryCost'), false);
  }
  const app = await loadApp({ seed: makeSeed({ sales: [] }), location: preview });
  await importSales(app, 'id,product,inventoryCost\r\nbad-sale,Synthetic box,-5');
  assert.equal(salesOf(app).length, 0, 'an invalid cost rejects the row');
});

test('sealed part sale: the last box still in stock is not reported as sold twice by the Health Check', async () => {
  const app = await seeded(box());
  sell(app, 'boosterBoxes', 2);
  assert.equal(rowOf(app).qty, 1);
  let findings;
  app.ctx._renderHealthResults = list => { findings = plain(list); };
  app.ctx.runHealthCheck();
  assert.ok(Array.isArray(findings) && findings.length, 'the check returned findings');
  assert.equal(findings.some(finding => /double-counted/.test(finding.message)), false);
});
