'use strict';
// PKMN-92: Health Check lists rows marked Sold with no sale behind them, and rows a cancelled sale may have left short. Read-only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeSeed, plain } = require('./harness.js');

const preview = { hostname: 'localhost', protocol: 'http:' };
const LOST = 'atomic mutation cancelled, latest local create preserved here: ';
const FIXED = 'sale not recorded, stock put back, copy kept here: ';
const KEPT = 'server copy kept, attempted local change preserved here using the latest local bytes: ';
const AT = new Date(2026, 10, 3, 12, 0, 0).getTime(); // local noon, so the printed day is the same in every time zone
const TABLES = ['singles', 'slabs', 'etbs', 'boosterBoxes', 'boosterPacks'];

const row = (id, extra) => ({ id, name: 'Synthetic ' + id, product: 'Synthetic ' + id, status: 'Sold', qty: 1, set: 'Base', ...extra });
const sale = (id, table, inventoryId, extra) => ({ id, product: 'Other', inventoryTable: table, inventoryId, ...extra });
let logged = 0;
const entry = (table, extra, ts = AT) => ({ id: 'cl_' + (++logged), ts, action: 'conflict', table, detail: '', extra });
const lost = (saleId, table, inventoryId, ts) => entry('sales', LOST + JSON.stringify(sale(saleId, table, inventoryId)), ts);
const trashed = item => ({ id: 'trash_' + item.id, data: { originalTable: 'sales', originalId: item.id, item, reason: 'manual' } });

async function load(tables = {}, log) {
  const { trash, ...rest } = tables;
  const localStorage = log ? { pokeinv_changelog: log } : {};
  const app = await loadApp({ seed: makeSeed({ singles: [], ...rest }), location: preview, localStorage });
  if (trash) app.ctx.DB.trash.push(...trash);
  return app;
}
const result = ctx => {
  const { sold, short } = ctx.kjrSoldWithoutSale();
  return plain({
    sold: sold.map(r => [r.table, r.row.id, r.why]),
    short: short.map(r => [r.table, r.row.id, r.units]),
  });
};
const findings = ctx => {
  let found;
  const render = ctx._renderHealthResults;
  ctx._renderHealthResults = list => { found = plain(list); };
  ctx.runHealthCheck();
  ctx._renderHealthResults = render;
  return {
    sold: found.find(f => f.message.includes('marked Sold with no sale')),
    short: found.find(f => f.message.includes('may be short in stock')),
  };
};

test('each reason, in reason order then table order', async () => {
  const { ctx } = await load({
    singles: [row('plain'), row('named', { name: ' Mew 151 ' }), row('binned'), row('cancelled')],
    slabs: [row('slabLost'), row('exact', { name: 'Umbreon' })],
    sales: [
      { id: 's_named', product: '  MEW 151 reverse holo ' },
      { id: 's_exact', product: 'umbreon', inventoryId: '' },
      { id: 's_longer', product: 'Synthetic plainer' }, // no space after the name, not the same item
    ],
    trash: [trashed(sale('s_bin', 'singles', 'binned'))],
  }, [lost('s_c', 'singles', 'cancelled'), lost('s_d', 'slabs', 'slabLost')]);
  const cancelled = 'its sale was cancelled by a sync conflict on 3 Nov 2026';
  const named = 'a sale with the same name has no link to an item';
  assert.deepEqual(result(ctx).sold, [
    ['singles', 'cancelled', cancelled],
    ['slabs', 'slabLost', cancelled],
    ['singles', 'binned', 'its sale is in Trash'],
    ['singles', 'named', named],
    ['slabs', 'exact', named],
    ['singles', 'plain', 'no sale found'],
  ]);
});

test('the first reason that applies wins, and the newest cancelled sale gives the date', async () => {
  const { ctx } = await load({
    singles: [row('a', { name: 'Mew' })],
    sales: [{ id: 's_named', product: 'Mew' }],
    trash: [trashed(sale('s_bin', 'singles', 'a'))],
  }, [lost('s_old', 'singles', 'a', AT - 86400000 * 40), lost('s_new', 'singles', 'a')]);
  assert.deepEqual(result(ctx).sold, [['singles', 'a', 'its sale was cancelled by a sync conflict on 3 Nov 2026']]);
});

test('all five tables, in any letter case of the status', async () => {
  const { ctx } = await load(Object.fromEntries(TABLES.map((t, i) => [t, [row(t, { status: i % 2 ? 'SOLD' : 'sold' })]])));
  assert.deepEqual(result(ctx).sold, TABLES.map(t => [t, t, 'no sale found']));
});

test('a linked sale gives no finding, a link to another table does not count', async () => {
  const { ctx } = await load({
    singles: [row('a'), row('b')],
    sales: [sale('s1', 'singles', 'a'), sale('s2', 'slabs', 'b')],
  }, [lost('s_c', 'singles', 'a')]);
  assert.deepEqual(result(ctx), { sold: [['singles', 'b', 'no sale found']], short: [] });
  const all = await load({ singles: [row('a')], sales: [sale('s1', 'singles', 'a')] });
  assert.deepEqual(findings(all.ctx), { sold: undefined, short: undefined });
});

test('a Dealer Desk row is skipped in both lists', async () => {
  const { ctx } = await load({
    singles: [row('held', { dealerControlled: true }), row('stock', { dealerCopyId: 'c1', status: 'Available' })],
  }, [lost('s1', 'singles', 'stock')]);
  assert.deepEqual(result(ctx), { sold: [], short: [] });
});

test('the fixed version log does not count: that stock was put back', async () => {
  const { ctx } = await load({ singles: [row('a'), row('b', { status: 'Available' })] }, [
    entry('sales', FIXED + JSON.stringify(sale('s1', 'singles', 'a'))),
    entry('sales', FIXED + JSON.stringify(sale('s2', 'singles', 'b'))),
  ]);
  assert.deepEqual(result(ctx), { sold: [['singles', 'a', 'no sale found']], short: [] });
});

test('a row that conflicted itself within 10 seconds is not evidence, later or for another row it is', async () => {
  const kept = (table, id, ts) => entry(table, KEPT + JSON.stringify({ id }), ts);
  const { ctx } = await load({
    boosterBoxes: ['same', 'edge', 'late', 'other'].map(id => row(id, { status: 'Unopened Stock' })),
  }, [
    lost('s1', 'boosterBoxes', 'same'), kept('boosterBoxes', 'same', AT + 500),
    lost('s2', 'boosterBoxes', 'edge'), kept('boosterBoxes', 'edge', AT - 10000),
    lost('s3', 'boosterBoxes', 'late'), kept('boosterBoxes', 'late', AT + 10001),
    lost('s4', 'boosterBoxes', 'other'), kept('boosterPacks', 'other', AT), kept('boosterBoxes', 'same', AT),
  ]);
  assert.deepEqual(result(ctx).short, [['boosterBoxes', 'late', 1], ['boosterBoxes', 'other', 1]]);
});

test('short rows count each lost sale once, and only while it is missing', async () => {
  const { ctx } = await load({
    singles: [row('two', { status: 'Available', qty: 3 }), row('back', { status: 'Available' })],
    slabs: [row('slab', { status: 'Available' })],
    etbs: [row('etb', { status: 'In Stock' })],
    boosterPacks: [row('pack', { status: 'Sealed', qty: '' })],
    sales: [sale('s_back', 'singles', 'back')],
  }, [
    lost('s1', 'singles', 'two'), lost('s2', 'singles', 'two'), lost('s2', 'singles', 'two', AT - 1000),
    lost('s_back', 'singles', 'back'), lost('s3', 'slabs', 'slab'), lost('s4', 'etbs', 'etb'), lost('s5', 'boosterPacks', 'pack'),
  ]);
  assert.deepEqual(result(ctx).short, [['singles', 'two', 2], ['boosterPacks', 'pack', 1]]);
  const finding = findings(ctx).short;
  assert.equal(finding.sev, 'warn');
  assert.equal(finding.area, 'Sales');
  assert.equal(finding.message, '2 item(s) may be short in stock after a cancelled sale.');
  assert.equal(finding.fix, 'A sync conflict cancelled a sale but its units may not have gone back. Count the item and correct its quantity if needed. Ignore this if you already did.');
  assert.deepEqual(finding.details, [
    { label: 'Synthetic two · Base · qty 3 · 2 unit(s) from a cancelled sale', table: 'singles', id: 'two' },
    { label: 'Synthetic pack · qty 1 · 1 unit(s) from a cancelled sale', table: 'boosterPacks', id: 'pack' },
  ]);
});

test('Health Check: the Sold finding, one line per row', async () => {
  const { ctx } = await load({ slabs: [row('s', { grader: 'PSA', grade: '10' })], boosterBoxes: [row('box')] });
  const finding = findings(ctx).sold;
  assert.equal(finding.sev, 'warn');
  assert.equal(finding.area, 'Sales');
  assert.equal(finding.message, '2 item(s) are marked Sold with no sale recorded.');
  assert.equal(finding.fix, 'Some may be right, for example sold before sales were linked. If an item is still in stock, set its status back. If it was sold, log the sale. Nothing is changed for you.');
  assert.deepEqual(finding.details, [
    { label: 'Synthetic s · PSA 10 · no sale found', table: 'slabs', id: 's' },
    { label: 'Synthetic box · no sale found', table: 'boosterBoxes', id: 'box' },
  ]);
});

test('malformed and odd log, Trash and row entries never throw', async () => {
  const { ctx } = await load({ singles: [row('a'), row('b', { name: '', product: '' })], sales: [{ id: 's_blank' }] }, [
    entry('sales', LOST + '{not json'),
    entry('sales', LOST + 'null'),
    entry('sales', LOST + '"text"'),
    entry('sales', LOST + '{}'),
    entry('singles', KEPT + '[oops'),
    entry('sales', 42),
    { ...lost('s1', 'singles', 'a'), ts: 'soon' },
    { id: 'cl_bare' },
    null,
  ]);
  ctx.DB.trash.push(null, {}, { data: null }, { data: { originalTable: 'sales' } });
  ctx.DB.singles.push(null);
  assert.deepEqual(result(ctx).sold, [['singles', 'a', 'no sale found'], ['singles', 'b', 'no sale found']]);
});

test('empty data gives no finding', async () => {
  const { ctx } = await load({});
  assert.deepEqual(result(ctx), { sold: [], short: [] });
  for (const table of [...TABLES, 'sales', 'trash']) delete ctx.DB[table];
  assert.deepEqual(result(ctx), { sold: [], short: [] });
});

test('300 rows are all listed', async () => {
  const { ctx } = await load({ singles: Array.from({ length: 300 }, (_, i) => row('r' + i)) });
  const finding = findings(ctx).sold;
  assert.equal(finding.message, '300 item(s) are marked Sold with no sale recorded.');
  assert.equal(finding.details.length, 300);
});

test('HTML in a name is escaped in the rendered results, with no fix button', async () => {
  const name = '<img src=x onerror=alert(1)>';
  const { ctx, document } = await load({ singles: [row('a', { name })] });
  ctx.runHealthCheck();
  const html = document.body._lastInsertedHTML || '';
  assert.match(html, /marked Sold with no sale recorded/);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; · Base · no sale found'));
  assert.equal(html.includes(name), false);
  assert.doesNotMatch(html, /healthBackfillDateAcquired\(\)|healthFixDates\(\)/);
});

test('running the check leaves DB and localStorage byte-identical', async () => {
  const { ctx, localStorage } = await load({
    singles: [row('a'), row('b', { status: 'Available', qty: 2 })],
    boosterBoxes: [row('box')],
    sales: [{ id: 's_named', product: 'Synthetic a' }],
    trash: [trashed(sale('s_bin', 'boosterBoxes', 'box'))],
  }, [lost('s1', 'singles', 'b')]);
  const state = () => JSON.stringify([ctx.DB, [...localStorage._store], TABLES.map(t => [...(ctx._dirty[t] || [])])]);
  const before = state();
  ctx.runHealthCheck();
  assert.equal(state(), before);
  assert.deepEqual(result(ctx).short, [['singles', 'b', 1]], 'the run had something to report');
});
