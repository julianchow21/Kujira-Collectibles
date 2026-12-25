'use strict';
// PKMN-85: the market price of a sealed row is the price of ONE unit. totalPrice stays the cost of the whole row.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, makeSeed, plain } = require('./harness.js');

const INDEX = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const preview = { hostname: 'localhost', protocol: 'http:' };
const box = extra => ({ id: 'box', product: 'Synthetic box', qty: 3, totalPrice: 540, marketPrice: 250, status: 'Unopened Stock', ...extra });
const pack = extra => ({ id: 'pack', product: 'Synthetic pack', qty: 3, unitPrice: 180, totalPrice: 540, marketPrice: 250, status: 'Sealed', ...extra });
const etb = extra => ({ id: 'etb', product: 'Synthetic ETB', totalPrice: 540, marketPrice: 750, status: 'In Stock', ...extra });
const load = (tables, options = {}) => loadApp({ seed: makeSeed({ singles: [], ...tables }), location: preview, ...options });

const chart = (ctx, source) => {
  const [[, values]] = ctx._cbAggregate(ctx._cbItemsForSource(source, ''), ['condition'], ['costPrice', 'marketPrice', 'pnl', 'itemCount'], source, 'desc', 'all');
  return plain(values);
};
const cents = n => Math.round(n * 100) / 100;
// Every reader of a sealed row's value and cost, for one table
function figures(ctx, table) {
  const key = { etbs: 'mktEtb', boosterBoxes: 'mktBb', boosterPacks: 'mktBp' }[table];
  const stats = ctx.computeDashboardStats();
  const sealed = ctx.kjrOvExposureStats(ctx.DB).buckets.find(b => b.key === 'sealed');
  const ai = plain(ctx._buildAnalystSnapshot());
  const charted = chart(ctx, table);
  return {
    dashboard: [stats[key], cents(stats.mktSealed - stats.invCostSealed)],
    exposure: [sealed.market, sealed.gain],
    ai: [ai.totals.market_sealed_sgd, ai.totals.market_sealed_sgd - ai.totals.cost_sealed_sgd],
    chart: [cents(charted.marketPrice), cents(charted.pnl)],
    chartCost: cents(charted.costPrice),
  };
}
const agree = (ctx, table, value, gain) => {
  const f = figures(ctx, table);
  for (const reader of ['dashboard', 'exposure', 'ai', 'chart']) assert.deepEqual(f[reader], [value, gain], table + ' ' + reader);
  assert.equal(f.chartCost, cents(value - gain), table + ' chart cost');
};

test('acceptance: 3 boxes paid S$540 at S$250 each are worth S$750, a gain of S$210, on every reader', async () => {
  const { ctx, document } = await load({ boosterBoxes: [box()] });
  agree(ctx, 'boosterBoxes', 750, 210);
  for (const source of ['all_inventory', 'everything']) {
    const c = chart(ctx, source);
    assert.deepEqual([c.costPrice, c.marketPrice, c.pnl], [540, 750, 210], 'chart source ' + source);
  }
  const [row] = plain(ctx._buildAnalystSnapshot()).sealed;
  assert.deepEqual([row.qty, row.cost_sgd, row.market_sgd, row.market_unit_sgd, row.roi_on_cost_pct], [3, 540, 750, 250, 38.9]);
  ctx.renderBoosterBoxes();
  assert.match(document.getElementById('kjr-bbbp-stats').innerHTML, /Total Sealed<\/div><div class="inv-stat-value">S\$750</);
});

test('acceptance: packs too, to the cent', async () => {
  const { ctx } = await load({ boosterPacks: [pack()] });
  agree(ctx, 'boosterPacks', 750, 210);
  const other = await load({ boosterPacks: [pack({ marketPrice: '33.34', totalPrice: 90.01 })] });
  const stats = other.ctx.computeDashboardStats();
  assert.equal(stats.mktBp, 100.02);
  assert.equal(other.ctx.kjrOvExposureStats(other.ctx.DB).total.gain, 10.01);
  assert.equal(cents(chart(other.ctx, 'boosterPacks').pnl), 10.01);
});

test('an ETB with a stray qty counts once', async () => {
  const { ctx } = await load({ etbs: [etb({ qty: 9 })] });
  agree(ctx, 'etbs', 750, 210);
  assert.equal(chart(ctx, 'etbs').itemCount, 9, 'Item Count is as it was');
  assert.equal(plain(ctx._buildAnalystSnapshot()).sealed[0].qty, 1);
});

test('an unpriced row costs its total once wherever cost stands in, and stays null in the AI payload', async () => {
  for (const [table, row] of [['boosterBoxes', box], ['boosterPacks', pack]]) {
    const { ctx } = await load({ [table]: [row({ marketPrice: '' })] });
    const f = figures(ctx, table);
    assert.deepEqual([f.dashboard, f.exposure, f.chart, f.chartCost], [[540, 0], [540, 0], [540, 0], 540], table);
    const ai = plain(ctx._buildAnalystSnapshot());
    assert.equal(ai.totals.cost_sealed_sgd, 540, 'not 1,620');
    assert.equal(ai.totals.market_sealed_sgd, 0);
    assert.equal(ai.totals.sealed_priced_count, 0);
    assert.deepEqual([ai.sealed[0].market_sgd, ai.sealed[0].market_unit_sgd, ai.sealed[0].roi_on_cost_pct], [null, null, null]);
  }
});

test('a blank, zero, negative or unreadable qty counts as one unit', async () => {
  for (const qty of ['', 0, -3, 'x', null, undefined]) {
    const { ctx } = await load({});
    assert.deepEqual(plain(ctx.kjrSealedMarketInfo('boosterBoxes', box({ qty }))), { qty: 1, unit: 250, value: 250, isEstimate: false }, String(qty));
  }
  const { ctx } = await load({ boosterBoxes: [box({ qty: 0 }), box({ id: 'two', qty: '', marketPrice: '' })] });
  assert.equal(ctx.computeDashboardStats().mktBb, 250 + 540);
  assert.equal(cents(chart(ctx, 'boosterBoxes').marketPrice), 790);
});

test('mixed statuses: only stock in hand is valued', async () => {
  const { ctx } = await load({
    boosterBoxes: [box(), box({ id: 'sold', status: 'Sold' }), box({ id: 'open', status: 'Opened' })],
    boosterPacks: [pack(), pack({ id: 'sold', status: 'Sold', qty: 0 })],
  });
  const stats = ctx.computeDashboardStats();
  assert.deepEqual([stats.mktBb, stats.mktBp, stats.mktSealed, stats.invCostSealed], [750, 750, 1500, 1080]);
  assert.equal(ctx.kjrOvExposureStats(ctx.DB).total.market, 1500);
  assert.equal(chart(ctx, 'all_inventory').marketPrice, 1500);
});

const typed = price => [{ date: '2026-12-01', price, source: 'manual' }];
const unitTyped = price => [{ date: '2026-12-26', price, source: 'manual', per: 'unit' }];

test('review list: a price typed before v4.15 on a row of several, and nothing else', async () => {
  const { ctx } = await load({
    boosterBoxes: [
      box({ id: 'old', priceHistory: typed(250) }),
      box({ id: 'no-history' }),
      box({ id: 'fresh', priceHistory: unitTyped(250) }),
      box({ id: 'changed-since', marketPrice: 260, priceHistory: unitTyped(250) }), // an import carries a price and no history entry
      box({ id: 'one', qty: 1 }),
      box({ id: 'sold', status: 'Sold' }),
      box({ id: 'opened', status: 'Opened' }),
      box({ id: 'unpriced', marketPrice: '' }),
    ],
    boosterPacks: [pack({ id: 'reserved', status: 'Reserved' })],
    etbs: [etb({ qty: 5 })],
  });
  assert.deepEqual(plain(ctx.kjrSealedPriceReview().map(r => [r.table, r.row.id])),
    [['boosterBoxes', 'old'], ['boosterBoxes', 'no-history'], ['boosterBoxes', 'changed-since'], ['boosterPacks', 'reserved']]);
});

test('typing a price marks it per unit, clears the finding, and survives reload and sync', async () => {
  const app = await load({ boosterBoxes: [box({ marketPrice: 700, priceHistory: typed(700) })], etbs: [etb()] });
  const { ctx } = app;
  assert.equal(ctx.kjrSealedPriceReview().length, 1);
  ctx.updateField('boosterBoxes', 'box', 'marketPrice', '250');
  ctx.updateField('etbs', 'etb', 'marketPrice', '760');
  assert.equal(ctx.DB.boosterBoxes[0].priceHistory.at(-1).per, 'unit');
  assert.equal('per' in ctx.DB.etbs[0].priceHistory.at(-1), false, 'an ETB row is one unit, nothing to mark');
  assert.equal(ctx.kjrSealedPriceReview().length, 0);
  assert.equal(ctx._stripInternalData(ctx.DB.boosterBoxes[0]).priceHistory.at(-1).per, 'unit', 'in the row sent to the cloud');
  assert.equal(ctx.normalizeRecord('boosterBoxes', ctx.DB.boosterBoxes[0]).priceHistory.at(-1).per, 'unit');
  const reloaded = await loadApp({ storage: app.localStorage, seed: null, location: preview });
  assert.equal(reloaded.ctx.DB.boosterBoxes[0].priceHistory.at(-1).per, 'unit');
  assert.equal(reloaded.ctx.kjrSealedPriceReview().length, 0);
});

const pricingFinding = ctx => { ctx.runHealthCheck(); return plain(ctx._lastHealthFindings).find(f => f.message.includes('booster row')); };

test('Health Check: one finding with a line per row', async () => {
  const { ctx } = await load({ boosterBoxes: [box()], boosterPacks: [pack({ marketPrice: 2.5, totalPrice: 5.4 })] });
  const finding = pricingFinding(ctx);
  assert.equal(finding.sev, 'warn');
  assert.equal(finding.area, 'Pricing');
  assert.equal(finding.message, '2 booster row(s) have a market price typed before v4.15. It now counts as the price of one unit.');
  assert.equal(finding.fix, 'If the figure was the total for the row, type the price of one box or pack in the Market (each) cell. If it is already per unit, ignore this finding.');
  assert.deepEqual(finding.details, [
    { label: 'Synthetic box · qty 3 · S$250 each = S$750 · cost S$540', table: 'boosterBoxes', id: 'box' },
    { label: 'Synthetic pack · qty 3 · S$2.50 each = S$7.50 · cost S$5.40', table: 'boosterPacks', id: 'pack' },
  ]);
  const clean = await load({ boosterBoxes: [box({ priceHistory: unitTyped(250) })] });
  assert.equal(pricingFinding(clean.ctx), undefined);
});

test('the stats, the charts and the Health Check change no stored row', async () => {
  const { ctx } = await load({ etbs: [etb({ qty: 9 })], boosterBoxes: [box()], boosterPacks: [pack({ marketPrice: '' })] });
  const state = () => JSON.stringify([ctx.DB.etbs, ctx.DB.boosterBoxes, ctx.DB.boosterPacks,
    ['etbs', 'boosterBoxes', 'boosterPacks'].map(t => [...(ctx._dirty[t] || [])])]);
  const before = state();
  figures(ctx, 'boosterBoxes');
  ctx.renderEtbs(); ctx.renderBoosterBoxes(); ctx.renderBoosterPacks();
  ctx.runHealthCheck();
  assert.equal(state(), before);
});

test('labels: the header says Market (each), and a priced row of several says its total in the cell title', async () => {
  for (const [table, unit] of [['boosterBoxes', 'box'], ['boosterPacks', 'pack']]) {
    assert.ok(INDEX.includes('onclick="kjrSort(\'' + table + '\',\'marketPrice\')" title="Price of one ' + unit + '">Market (each)</th>'), table);
  }
  const { ctx, document } = await load({ boosterBoxes: [box()], boosterPacks: [pack({ qty: 1 })] });
  ctx.renderBoosterBoxes(); ctx.renderBoosterPacks();
  const boxes = document.getElementById('kjr-bb-body').innerHTML;
  assert.match(boxes, /<td data-col-key="marketPrice" class="num" title="S\$250 each × 3 = S\$750"><input/);
  assert.match(boxes, /aria-label="Market price for one box in S\$"/);
  const packs = document.getElementById('kjr-bp-body').innerHTML;
  assert.match(packs, /<td data-col-key="marketPrice" class="num"><input/, 'one pack needs no title');
  assert.match(packs, /aria-label="Market price for one pack in S\$"/);
});

test('a typed price updates the cell title and the sealed total without redrawing the table', async () => {
  const { ctx, document } = await load({ boosterBoxes: [box()] });
  const cell = document.createElement('td');
  const input = document.createElement('input');
  input.setAttribute('data-sealed-price', 'boosterBoxes/box');
  input.parentNode = cell;
  document.querySelectorAll = selector => selector === 'input[data-sealed-price]' ? [input] : [];
  ctx.updateField('boosterBoxes', 'box', 'marketPrice', '300');
  assert.equal(cell.getAttribute('title'), 'S$300 each × 3 = S$900');
  assert.match(document.getElementById('kjr-bbbp-stats').innerHTML, /S\$900/);
  ctx.updateField('boosterBoxes', 'box', 'marketPrice', '');
  assert.equal(cell.getAttribute('title'), null);
  assert.match(document.getElementById('kjr-bbbp-stats').innerHTML, /S\$540/);
});

// The real cart: add the box row, sell one at S$250
function sellOne(app) {
  app.ctx.cmdSellResults = [{ ...plain(app.ctx.DB.boosterBoxes[0]), _table: 'boosterBoxes' }];
  app.ctx.cmdSellAddToCart(0);
  app.ctx.cmdSellSetPrice('box', '250');
  Object.entries({ 'cmd-sell-date': '2026-10-03', 'cmd-sell-ship': '0', 'cmd-sell-fees': '0', 'cmd-sell-channel': 'Carousell', 'cmd-sell-buyer': '' })
    .forEach(([id, value]) => { app.document.getElementById(id).value = value; });
  app.ctx.cmdConfirmSell();
  app.ctx.cmdSellClearCart();
}

test('part sale: 3 boxes at S$250 each, sell 1, the two left are worth S$500', async () => {
  const app = await load({ boosterBoxes: [box()] });
  sellOne(app);
  const row = app.ctx.DB.boosterBoxes[0];
  assert.deepEqual([row.qty, row.marketPrice, row.totalPrice], [2, 250, 360]);
  agree(app.ctx, 'boosterBoxes', 500, 140);
});

test('restock: deleting that sale puts the box back and the row is worth S$750 again', async () => {
  const app = await load({ boosterBoxes: [box()] });
  sellOne(app);
  app.ctx.kjrConfirm = async () => true;
  await app.ctx.deleteItem(app.ctx.DB.sales[0].id, 'sales');
  const row = app.ctx.DB.boosterBoxes[0];
  assert.deepEqual([row.qty, row.marketPrice, row.totalPrice], [3, 250, 540]);
  agree(app.ctx, 'boosterBoxes', 750, 210);
});
