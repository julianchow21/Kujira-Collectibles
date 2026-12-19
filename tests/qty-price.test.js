'use strict';

// v4.5 (19/12/2026): the quantity price rule. Typing "Pitch Black ETB x2 $180" used to save two ETB rows at S$180 each, a total of S$360 for what was
// S$180 paid. With a quantity above 1 the typed price is now the TOTAL paid and is split across the units, "@X" / "X each" / "$X each" / "$X ea" is the
// price of one unit, and a quantity of 1 is unchanged. The cents of an uneven split go to the first rows so the rows sum exactly to the total. A stored
// cost is always per unit, because every total multiplies it by the quantity. These drive the real functions in the vm sandbox, the way
// tests/quick-entry.test.js does: the pure helpers, the parser's syntax, Quick Entry (every table it writes), the Smart Add modal, and the Add Single form.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, plain } = require('./harness.js');

const ROOT = path.join(__dirname, '..');
const cents = (n) => Math.round(n * 100);
const sumCents = (rows) => rows.reduce((total, n) => total + cents(n), 0);
const isCent = (n) => typeof n === 'number' && Math.round(n * 100) / 100 === n;
// the rows live in the vm sandbox, so an array built from them has the sandbox's Array and must cross over before deepEqual
const costs = (rows, key) => plain(rows.map((r) => r[key]));

async function fresh() {
  const app = await loadApp({ seed: { singles: [], slabs: [] } });
  app.toasts = [];
  app.ctx.toast = (message) => app.toasts.push(String(message));
  return app;
}
async function enter(app, line) {
  app.document.getElementById('cmd-add-input').value = line;
  return app.ctx.cmdAddKey({ key: 'Enter', preventDefault() {} });
}
const rowsOf = (ctx, split) => Array.from({ length: split.qty }, (_, i) => ctx.kjrQtyCostAt(split, i));
const changelog = (ctx) => JSON.parse(ctx.localStorage.getItem('pokeinv_changelog') || '[]');

// ── the pure helpers ──────────────────────────────────────────────────────────────────────────────

test('qty price: a total splits evenly, S$180 for 2 is S$90 each', async () => {
  const { ctx } = await loadApp();
  const split = ctx.kjrQtyCostSplit(180, 2, false);
  assert.deepEqual(plain(split), { qty: 2, each: false, total: 180, unit: 90, bump: 0 });
  assert.deepEqual(rowsOf(ctx, split), [90, 90]);
  assert.equal(ctx.kjrQtyCostUnit(split), 90);
});

test('qty price: an uneven total spreads the cents, S$100 for 3 is 33.34, 33.33, 33.33', async () => {
  const { ctx } = await loadApp();
  const split = ctx.kjrQtyCostSplit(100, 3, false);
  assert.deepEqual(rowsOf(ctx, split), [33.34, 33.33, 33.33]);
  assert.equal(split.total, 100);
  assert.equal(split.bump, 1);
  assert.equal(ctx.kjrQtyCostUnit(split), 33.33, 'one row holding all three keeps the unit to the cent');
  assert.deepEqual(rowsOf(ctx, ctx.kjrQtyCostSplit(100, 7, false)), [14.29, 14.29, 14.29, 14.29, 14.28, 14.28, 14.28]);
  assert.deepEqual(rowsOf(ctx, ctx.kjrQtyCostSplit(0.05, 10, false)), [0.01, 0.01, 0.01, 0.01, 0.01, 0, 0, 0, 0, 0]);
  assert.deepEqual(rowsOf(ctx, ctx.kjrQtyCostSplit(0, 3, false)), [0, 0, 0], 'a free pickup stays free');
});

test('qty price: for any total and quantity the rows sum exactly to the total, to the cent, with the extra cents on the first rows', async () => {
  const { ctx } = await loadApp();
  for (const total of [0.01, 0.05, 1, 1.01, 2.5, 33.33, 99.99, 100, 100.01, 180, 250.75, 1234.56, 99999.99]) {
    for (const qty of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 24, 99]) {
      const split = ctx.kjrQtyCostSplit(total, qty, false);
      const rows = rowsOf(ctx, split);
      assert.equal(rows.length, qty);
      assert.equal(sumCents(rows), cents(total), total + ' over ' + qty + ' sums to the total');
      assert.ok(rows.every(isCent), total + ' over ' + qty + ': every row is a number to the cent');
      assert.ok(cents(Math.max(...rows)) - cents(Math.min(...rows)) <= 1, total + ' over ' + qty + ': no row is more than a cent from another');
      assert.deepEqual(rows, [...rows].sort((a, b) => b - a), total + ' over ' + qty + ': the dearer rows come first');
      assert.equal(split.total, total);
    }
  }
});

test('qty price: a per-unit price is not split, and the total is the price times the quantity', async () => {
  const { ctx } = await loadApp();
  const split = ctx.kjrQtyCostSplit(90, 2, true);
  assert.deepEqual(plain(split), { qty: 2, each: true, total: 180, unit: 90, bump: 0 });
  assert.deepEqual(rowsOf(ctx, split), [90, 90]);
  assert.equal(ctx.kjrQtyCostUnit(split), 90);
  const odd = ctx.kjrQtyCostSplit(33.33, 3, true);
  assert.deepEqual(rowsOf(ctx, odd), [33.33, 33.33, 33.33]);
  assert.equal(odd.total, 99.99, 'the total is rounded to the cent, not 99.99000000000001');
  assert.equal(ctx.kjrQtyCostSplit(12.345, 2, true).unit, 12.345, 'a typed per-unit price is kept as typed');
});

test('qty price: a quantity of 1 is unchanged, whatever way the price was typed', async () => {
  const { ctx } = await loadApp();
  for (const each of [false, true]) {
    for (const qty of [1, 0, '1', undefined, null, NaN]) {
      const split = ctx.kjrQtyCostSplit(9.999, qty, each);
      assert.deepEqual(plain(split), { qty: 1, each: false, total: 9.999, unit: 9.999, bump: 0 });
      assert.equal(ctx.kjrQtyCostAt(split, 0), 9.999, 'not rounded, not split');
      assert.equal(ctx.kjrQtyCostUnit(split), 9.999);
    }
  }
});

test('qty price: no usable price is no cost, never a zero', async () => {
  const { ctx } = await loadApp();
  for (const amount of ['', null, undefined, NaN, 'abc', -5, Infinity]) {
    assert.strictEqual(ctx.kjrQtyCostSplit(amount, 3, false), null, String(amount));
    assert.strictEqual(ctx.kjrQtyCostAt(null, 0), '');
    assert.strictEqual(ctx.kjrQtyCostUnit(null), '');
  }
  assert.equal(ctx.kjrQtyCostSplit('90', 2, false).unit, 45, 'a numeric string is read');
});

test('qty price: the preview line shows the maths, with the cents and the per-unit price said plainly', async () => {
  const { ctx } = await loadApp();
  const text = (amount, qty, each, oneRow) => ctx.kjrQtyCostText({ costSplit: ctx.kjrQtyCostSplit(amount, qty, each) }, oneRow);
  assert.equal(text(180, 2, false), '2 × S$90 = S$180 total');
  assert.equal(text(90, 2, true), '2 × S$90 each = S$180 total');
  assert.equal(text(100, 3, false), '3 × S$33.33 (+1c on the first row) = S$100 total');
  assert.equal(text(100, 7, false), '7 × S$14.28 (+1c on the first 4 rows) = S$100 total');
  assert.equal(text(100, 3, false, true), '3 × S$33.33 (rounded) = S$100 total', 'a Booster row holds them all');
  assert.equal(text(90.5, 2, true), '2 × S$90.50 each = S$181 total');
  assert.equal(text(9, 1, false), '', 'a quantity of 1 needs no maths');
  assert.equal(ctx.kjrQtyCostText(null), '');
  assert.equal(ctx.kjrQtyCostText({ costSplit: null }), '');
});

// ── the parser's syntax ───────────────────────────────────────────────────────────────────────────

test('qty price parse: a bare $ with a quantity is the total, and "total" beside it is dropped from the name', async () => {
  const { ctx } = await loadApp();
  for (const line of ['Pitch Black ETB x2 $180', 'Pitch Black ETB x2 $180 total', 'Pitch Black ETB x2 total $180', 'Pitch Black ETB 2x $180', 'x2 Pitch Black ETB paid $180']) {
    const p = ctx.parseSmartLine(line);
    assert.equal(p.name, 'Pitch Black ETB', line);
    assert.equal(p.targetTable, 'etbs', line);
    assert.equal(p.qty, 2, line);
    assert.equal(p.costPrice, 180, line + ': costPrice is the amount as typed');
    assert.equal(p.priceEach, false, line);
    assert.deepEqual(rowsOf(ctx, p.costSplit), [90, 90], line);
  }
});

test('qty price parse: @X, @$X, X each, X ea, $X each, $X ea, $X/ea, each $X and ea $X are the price of one unit', async () => {
  const { ctx } = await loadApp();
  for (const line of [
    'Pitch Black ETB x2 @90', 'Pitch Black ETB x2 @$90', 'Pitch Black ETB x2 @ 90', 'Pitch Black ETB x2 90 each', 'Pitch Black ETB x2 90 ea',
    'Pitch Black ETB x2 $90 each', 'Pitch Black ETB x2 $90 ea', 'Pitch Black ETB x2 $90/ea', 'Pitch Black ETB x2 $90 EACH', 'Pitch Black ETB $90 each x2',
    'Pitch Black ETB x2 each $90', 'Pitch Black ETB x2 ea $90', 'Pitch Black ETB x2 each paid $90',
  ]) {
    const p = ctx.parseSmartLine(line);
    assert.equal(p.name, 'Pitch Black ETB', line + ': the price words are not left in the name');
    assert.equal(p.targetTable, 'etbs', line);
    assert.equal(p.qty, 2, line);
    assert.equal(p.costPrice, 90, line);
    assert.equal(p.priceEach, true, line);
    assert.deepEqual(rowsOf(ctx, p.costSplit), [90, 90], line);
    assert.equal(p.costSplit.total, 180, line);
  }
});

test('qty price parse: a quantity of 1 is unchanged, with or without "each"', async () => {
  const { ctx } = await loadApp();
  for (const [line, name] of [['Eevee 173 EN NM $9', 'Eevee 173'], ['Eevee 173 EN NM $9 each', 'Eevee 173'], ['Eevee 173 EN NM @9', 'Eevee 173'], ['Eevee 173 x1 $9', 'Eevee 173']]) {
    const p = ctx.parseSmartLine(line);
    assert.equal(p.name, name, line);
    assert.equal(p.qty, 1, line);
    assert.equal(p.costPrice, 9, line);
    assert.deepEqual(plain(p.costSplit), { qty: 1, each: false, total: 9, unit: 9, bump: 0 }, line);
  }
});

test('qty price parse: no price leaves no split, and a card number is never read as a price', async () => {
  const { ctx } = await loadApp();
  const none = ctx.parseSmartLine('Pikachu V JP NM x3');
  assert.equal(none.costPrice, '');
  assert.strictEqual(none.costSplit, null);
  assert.equal(none.qty, 3);
  const numbered = ctx.parseSmartLine('Eevee 173 x2 $20');
  assert.equal(numbered.name, 'Eevee 173');
  assert.equal(numbered.costPrice, 20);
  assert.equal(numbered.priceEach, false);
  const stray = ctx.parseSmartLine('Pikachu 25 $.');
  assert.equal(stray.costPrice, '', 'a "$." is no price, and never NaN');
  assert.equal(stray.name, 'Pikachu 25', 'and it is still taken out of the name');
  assert.strictEqual(stray.costSplit, null);
  assert.equal(ctx.parseSmartLine('Pikachu 25 $. $12').costPrice, 12, 'the first real amount is the price');
});

test('qty price parse: words that only look like the price words stay in the name', async () => {
  const { ctx } = await loadApp();
  assert.equal(ctx.parseSmartLine('Pokemon Each Card $5').name, 'Pokemon Each Card');
  assert.equal(ctx.parseSmartLine('Easy Booster Pack $5').name, 'Easy Booster Pack');
  for (const name of ['Beach Ball Pikachu', 'Sea Dragon', 'Pea Pod']) {
    const p = ctx.parseSmartLine(name + ' x2 $10');
    assert.equal(p.name, name, name + ': "each" and "ea" inside a word are not the price word');
    assert.equal(p.priceEach, false, name);
  }
  const eclipse = ctx.parseSmartLine('Total Eclipse Booster Pack x2 $10');
  assert.equal(eclipse.name, 'Total Eclipse Booster Pack');
  assert.equal(eclipse.targetTable, 'boosterPacks');
  assert.equal(eclipse.priceEach, false);
});

test('qty price parse: a second $ amount is still reported as ignored, and the first one still wins', async () => {
  const { ctx } = await loadApp();
  const p = ctx.parseSmartLine('Eevee 173 x2 $20 $30');
  assert.equal(p.costPrice, 20);
  assert.deepEqual(plain(p._extraPrices), [30]);
  // an "@X" or "X each" with no $ stands in only on a line with no $ amount, so a card number before "each" is never taken for the price
  const mixed = ctx.parseSmartLine('Eevee 173 x2 @10 $30');
  assert.equal(mixed.costPrice, 30, 'a $ amount is the price whenever the line has one');
  assert.equal(mixed.priceEach, false);
  assert.equal(mixed._extraPrices, undefined);
  // a card number sitting right before "each" is not the price either: the $ amount is, and "each $X" says it is per unit
  const numbered = ctx.parseSmartLine('Eevee 173 each x3 $9');
  assert.equal(numbered.name, 'Eevee 173');
  assert.equal(numbered.costPrice, 9);
  assert.equal(numbered.priceEach, true);
  assert.deepEqual(rowsOf(ctx, numbered.costSplit), [9, 9, 9]);
  const short = ctx.parseSmartLine('Eevee 173 ea x3 $9');
  assert.equal(short.name, 'Eevee 173');
  assert.equal(short.priceEach, true, 'ea beside the $ amount says it is per unit');
  const plain173 = ctx.parseSmartLine('Eevee 173 x3 $27');
  assert.equal(plain173.name, 'Eevee 173');
  assert.equal(plain173.costPrice, 27);
  assert.equal(plain173.priceEach, false);
});

test('qty price parse: a slab is one row whatever the quantity says, so it never splits', async () => {
  const { ctx } = await loadApp();
  const p = ctx.parseSmartLine('PSA 10 Charizard ex 223 #119569490 x2 $200');
  assert.equal(p.targetTable, 'slabs');
  assert.equal(p.qty, 2);
  assert.equal(p.costPrice, 200);
  assert.deepEqual(plain(p.costSplit), { qty: 1, each: false, total: 200, unit: 200, bump: 0 });
  assert.equal(ctx.kjrQtyCostText(p), '', 'and the preview does not claim two');
});

// ── Quick Entry, every table it writes ────────────────────────────────────────────────────────────

test('qty price Quick Entry: ETBs, "2 Pitch Black ETBs for $180 total" is two rows at S$90, not S$180 each', async () => {
  const app = await fresh();
  const { ctx } = app;
  await enter(app, 'Pitch Black ETB x2 $180 total');
  assert.equal(ctx.DB.etbs.length, 2);
  for (const row of ctx.DB.etbs) {
    assert.equal(row.product, 'Pitch Black ETB');
    assert.equal(row.totalPrice, 90);
  }
  assert.equal(sumCents(costs(ctx.DB.etbs, 'totalPrice')), cents(180), 'the rows add up to what was paid');
  const cached = JSON.parse(ctx.localStorage.getItem('pokeinventory_v3'));
  assert.deepEqual(cached.etbs.map((r) => r.totalPrice), [90, 90], 'the local cache holds the split, not the typed total');
  assert.equal(ctx._dirty.etbs.size, 2, 'both rows are queued for the cloud');
  assert.match(app.toasts.at(-1), /^ETB added ×2 rows: Pitch Black ETB, 2 × S\$90 = S\$180 total$/);
});

test('qty price Quick Entry: ETBs, an uneven total spreads the cents and a per-unit price is kept', async () => {
  const app = await fresh();
  const { ctx } = app;
  await enter(app, 'Crown Zenith ETB x3 $100');
  assert.deepEqual(costs(ctx.DB.etbs, 'totalPrice'), [33.34, 33.33, 33.33]);
  assert.equal(sumCents(costs(ctx.DB.etbs, 'totalPrice')), 10000);
  await enter(app, 'Surging Sparks ETB x2 @$90');
  assert.deepEqual(costs(ctx.DB.etbs.slice(-2), 'totalPrice'), [90, 90]);
  await enter(app, 'Phantasmal Flames ETB x2 $75 each');
  assert.deepEqual(costs(ctx.DB.etbs.slice(-2), 'totalPrice'), [75, 75]);
  await enter(app, 'Mega Evolution ETB $120');
  assert.equal(ctx.DB.etbs.at(-1).totalPrice, 120, 'a quantity of 1 is unchanged');
  await enter(app, 'Prismatic ETB x2');
  assert.deepEqual(costs(ctx.DB.etbs.slice(-2), 'totalPrice'), ['', ''], 'no price, no cost, never a zero');
});

test('qty price Quick Entry: singles, one row per unit, each with its own share and a quantity of 1', async () => {
  const app = await fresh();
  const { ctx } = app;
  await enter(app, 'Pikachu V JP NM x3 $100');
  assert.deepEqual(costs(ctx.DB.singles, 'costPrice'), [33.34, 33.33, 33.33]);
  assert.deepEqual(costs(ctx.DB.singles, 'qty'), [1, 1, 1]);
  assert.equal(sumCents(costs(ctx.DB.singles, 'costPrice')), 10000);
  assert.ok(ctx.DB.singles.every((r) => r.listPrice === null), 'only the cost is split, the Carousell price stays blank');
  await enter(app, 'Eevee 173 EN NM x3 $45 each');
  assert.deepEqual(costs(ctx.DB.singles.slice(-3), 'costPrice'), [45, 45, 45]);
  await enter(app, 'Mew 151 EN NM 2x @30');
  assert.deepEqual(costs(ctx.DB.singles.slice(-2), 'costPrice'), [30, 30]);
  await enter(app, 'Snorlax 143 EN NM $9');
  assert.equal(ctx.DB.singles.at(-1).costPrice, 9, 'a quantity of 1 is unchanged');
  await enter(app, 'Ditto 132 EN NM x2');
  assert.deepEqual(costs(ctx.DB.singles.slice(-2), 'costPrice'), ['', ''], 'no price, no cost');
});

test('qty price Quick Entry: the changelog and the toast say what the split did, and the ids stay readable', async () => {
  const app = await fresh();
  const { ctx } = app;
  await enter(app, 'Pikachu V JP NM x3 $100');
  assert.match(app.toasts.at(-1), /^Single added ×3 rows: Pikachu V, 3 × S\$33\.33 \(\+1c on the first row\) = S\$100 total$/);
  const entry = changelog(ctx).find((e) => e.action === 'add' && e.table === 'singles');
  assert.match(entry.extra, /×3 rows, 3 × S\$33\.33 \(\+1c on the first row\) = S\$100 total \(ids: /);
  assert.match(entry.extra, / · via Quick Entry$/);
  const ids = costs(ctx.DB.singles, 'id');
  assert.deepEqual(plain(ctx._kjrQuickEntryIds(entry.extra, new Set(ids))), ids, 'the creation-order reader still finds every id');
});

test('qty price Quick Entry: Booster Boxes and Packs keep one row, Total Price is what was paid and Unit Price is one unit', async () => {
  const app = await fresh();
  const { ctx } = app;
  for (const [table, name, label] of [['boosterBoxes', 'SV8 Booster Box', 'Booster box'], ['boosterPacks', 'SV8 Booster Pack', 'Booster pack']]) {
    const before = ctx.DB[table].length;
    await enter(app, name + ' x3 $15');
    assert.equal(ctx.DB[table].length, before + 1, table + ': one row holds the quantity');
    assert.deepEqual(plain([ctx.DB[table].at(-1).qty, ctx.DB[table].at(-1).unitPrice, ctx.DB[table].at(-1).totalPrice]), [3, 5, 15], table + ' x3 $15');
    assert.match(app.toasts.at(-1), new RegExp('^' + label + ' added ×3: ' + name + ', 3 × S\\$5 = S\\$15 total$'));

    await enter(app, name + ' x3 @$5');
    assert.deepEqual(plain([ctx.DB[table].at(-1).qty, ctx.DB[table].at(-1).unitPrice, ctx.DB[table].at(-1).totalPrice]), [3, 5, 15], table + ' x3 @$5');

    await enter(app, name + ' x3 $5 each');
    assert.deepEqual(plain([ctx.DB[table].at(-1).qty, ctx.DB[table].at(-1).unitPrice, ctx.DB[table].at(-1).totalPrice]), [3, 5, 15], table + ' x3 $5 each');

    await enter(app, name + ' x3 $100');
    const uneven = ctx.DB[table].at(-1);
    assert.deepEqual(plain([uneven.qty, uneven.unitPrice, uneven.totalPrice]), [3, 33.33, 100], table + ': the exact total is kept, the unit is to the cent');
    assert.match(app.toasts.at(-1), /3 × S\$33\.33 \(rounded\) = S\$100 total$/);

    await enter(app, name + ' $8');
    assert.deepEqual(plain([ctx.DB[table].at(-1).qty, ctx.DB[table].at(-1).unitPrice, ctx.DB[table].at(-1).totalPrice]), [1, 8, 8], table + ': a quantity of 1 is unchanged');

    await enter(app, name + ' x2');
    assert.deepEqual(plain([ctx.DB[table].at(-1).qty, ctx.DB[table].at(-1).unitPrice, ctx.DB[table].at(-1).totalPrice]), [2, '', ''], table + ': no price, no cost');
  }
});

test('qty price Quick Entry: a slab is one row at the typed price, the quantity does not split it', async () => {
  const app = await fresh();
  const { ctx } = app;
  await enter(app, 'PSA 10 Charizard ex 223 #119569490 x2 $200');
  assert.equal(ctx.DB.slabs.length, 1);
  assert.equal(ctx.DB.slabs[0].costPrice, 200);
  assert.doesNotMatch(app.toasts.at(-1), /×|total/, 'no claim of two slabs');
});

test('qty price Quick Entry: the preview shows the maths before Enter, and nothing for a quantity of 1 or a slab', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  const preview = (line) => { document.getElementById('cmd-add-input').value = line; ctx.cmdAddPreview(); return document.getElementById('cmd-add-preview').innerHTML; };
  assert.match(preview('Pitch Black ETB x2 $180'), /Qty 2 · .*Cost 2 × S\$90 = S\$180 total/);
  assert.match(preview('Pitch Black ETB x2 @$90'), /Cost 2 × S\$90 each = S\$180 total/);
  assert.match(preview('Pitch Black ETB x2 $90 each'), /Cost 2 × S\$90 each = S\$180 total/);
  assert.match(preview('Crown Zenith ETB x3 $100'), /Cost 3 × S\$33\.33 \(\+1c on the first row\) = S\$100 total/);
  assert.match(preview('SV8 Booster Box x3 $100'), /Cost 3 × S\$33\.33 \(rounded\) = S\$100 total/);
  assert.match(preview('Pikachu V JP NM x3 $45'), /Will be added to Singles/);
  assert.match(preview('Pikachu V JP NM x3 $45'), /Cost 3 × S\$15 = S\$45 total/);
  assert.match(preview('Eevee 173 EN NM $9'), /Cost S\$9</);
  assert.doesNotMatch(preview('Eevee 173 EN NM $9'), /×/);
  assert.doesNotMatch(preview('PSA 10 Charizard ex 223 #119569490 x2 $200'), /×/);
  assert.match(preview('PSA 10 Charizard ex 223 #119569490 x2 $200'), /Cost S\$200/);
});

// ── the Smart Add modal ───────────────────────────────────────────────────────────────────────────

test('qty price Smart Add: the preview shows the maths per line, and a quantity of 1 or a slab shows the price as before', async () => {
  const { ctx, document } = await fresh();
  document.getElementById('smart-add-input').value = ['Pikachu 25 EN x2 $90', 'Eevee 173 EN NM x2 @$40', 'Mew 151 EN NM x3 $100', 'Snorlax 143 EN NM $9', 'PSA 9 Mew 151 #123456789 x2 $60'].join('\n');
  ctx.previewSmartAdd();
  const html = document.getElementById('smart-add-preview-list').innerHTML;
  assert.match(html, /Cost: 2 × S\$45 = S\$90 total/);
  assert.match(html, /Cost: 2 × S\$40 each = S\$80 total/);
  assert.match(html, /Cost: 3 × S\$33\.33 \(\+1c on the first row\) = S\$100 total/);
  assert.match(html, /Cost: S\$9</);
  assert.match(html, /Cost: S\$60</, 'the slab keeps its typed price');
  assert.equal((html.match(/×/g) || []).length, 3, 'only the three lines with a quantity show the maths');
});

test('qty price Smart Add: saving splits the total across the rows, and a slab and a quantity of 1 save as typed', async () => {
  const { ctx, document } = await fresh();
  document.getElementById('smart-add-input').value = ['Pikachu 25 EN x2 $90', 'Eevee 173 EN NM x2 @$40', 'Mew 151 EN NM x3 $100', 'Snorlax 143 EN NM $9', 'Ditto 132 EN NM x2', 'PSA 9 Mew 151 #123456789 x2 $60'].join('\n');
  ctx.previewSmartAdd();
  ctx.saveSmartAdd();
  const bySingle = (name) => costs(ctx.DB.singles.filter((r) => r.name === name), 'costPrice');
  assert.deepEqual(bySingle('Pikachu 25'), [45, 45]);
  assert.deepEqual(bySingle('Eevee 173').slice(0, 2), [40, 40]);
  assert.deepEqual(bySingle('Mew 151'), [33.34, 33.33, 33.33]);
  assert.equal(sumCents(bySingle('Mew 151')), 10000);
  assert.deepEqual(bySingle('Snorlax 143'), [9]);
  assert.deepEqual(bySingle('Ditto 132'), ['', '']);
  assert.ok(ctx.DB.singles.every((r) => r.qty === 1 && r.listPrice === null));
  assert.equal(ctx.DB.slabs.length, 1);
  assert.equal(ctx.DB.slabs[0].costPrice, 60, 'a slab is one row at the typed price');
});

// ── the Add Single form: one row that keeps its quantity ──────────────────────────────────────────

function fillSingle(document, { name = 'Pikachu V', qty = '1', cost = '' }) {
  document.getElementById('ms-name').value = name;
  document.getElementById('ms-qty').value = qty;
  document.getElementById('ms-cost').value = cost;
}

test('qty price Add Single: adding opens on Total paid, and the toggle only shows for a quantity above 1', async () => {
  const { ctx, document } = await fresh();
  ctx.openAddSingle();
  assert.equal(document.getElementById('ms-cost-total').checked, true, 'Total paid is the default');
  assert.equal(document.getElementById('ms-cost-each').checked, false);
  assert.equal(document.getElementById('ms-cost-basis').hidden, true, 'one card needs no toggle');
  document.getElementById('ms-qty').value = '3';
  document.getElementById('ms-cost').value = '90';
  ctx.kjrSingleCostSync();
  assert.equal(document.getElementById('ms-cost-basis').hidden, false);
  assert.equal(document.getElementById('ms-cost-hint').textContent, '3 × S$30 = S$90 total');
  document.getElementById('ms-cost-total').checked = false;
  document.getElementById('ms-cost-each').checked = true;
  ctx.kjrSingleCostSync();
  assert.equal(document.getElementById('ms-cost-hint').textContent, '3 × S$90 each = S$270 total');
  document.getElementById('ms-qty').value = '1';
  ctx.kjrSingleCostSync();
  assert.equal(document.getElementById('ms-cost-basis').hidden, true);
  assert.equal(document.getElementById('ms-cost-hint').textContent, '');
  document.getElementById('ms-qty').value = '3';
  document.getElementById('ms-cost').value = '';
  ctx.kjrSingleCostSync();
  assert.equal(document.getElementById('ms-cost-hint').textContent, '', 'no cost, no maths');
});

test('qty price Add Single: Total paid is split by the quantity, so 3 cards for S$90 store S$30 each on one row', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  ctx.openAddSingle();
  fillSingle(document, { qty: '3', cost: '90' });
  await ctx.saveSingle();
  assert.equal(ctx.DB.singles.length, 1);
  const row = ctx.DB.singles[0];
  assert.equal(row.qty, 3);
  assert.equal(row.costPrice, 30, 'stored per unit, as every total expects');
  assert.equal(row.costPrice * row.qty, 90);
  assert.equal(app.toasts.at(-1), 'Added! 3 × S$30 = S$90 total');
});

test('qty price Add Single: Each is stored as typed, and so is any quantity of 1', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  ctx.openAddSingle();
  fillSingle(document, { qty: '3', cost: '30' });
  document.getElementById('ms-cost-total').checked = false;
  document.getElementById('ms-cost-each').checked = true;
  await ctx.saveSingle();
  assert.deepEqual(plain([ctx.DB.singles[0].qty, ctx.DB.singles[0].costPrice]), [3, 30]);
  assert.equal(app.toasts.at(-1), 'Added!');

  ctx.openAddSingle();
  fillSingle(document, { name: 'Eevee 173', qty: '1', cost: '9.5' });
  await ctx.saveSingle();
  assert.deepEqual(plain([ctx.DB.singles[1].qty, ctx.DB.singles[1].costPrice]), [1, 9.5], 'Total paid with one card is the price of the card');

  ctx.openAddSingle();
  fillSingle(document, { name: 'Ditto 132', qty: '4', cost: '' });
  await ctx.saveSingle();
  assert.equal(ctx.DB.singles[2].costPrice, '', 'no cost stays no cost');
});

test('qty price Add Single: an uneven total is said to be rounded, the row stores the cent figure', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  ctx.openAddSingle();
  fillSingle(document, { qty: '3', cost: '100' });
  ctx.kjrSingleCostSync();
  assert.equal(document.getElementById('ms-cost-hint').textContent, '3 × S$33.33 (rounded) = S$100 total. The row stores S$33.33 each, S$99.99 in all.');
  await ctx.saveSingle();
  assert.equal(ctx.DB.singles[0].costPrice, 33.33);
  assert.equal(ctx.DB.singles[0].qty, 3);
});

test('qty price Add Single: editing opens on Each and saves the stored per-unit cost untouched', async () => {
  const row = { id: 'edit-1', name: 'Pikachu V', set: '', language: 'EN', type: 'raw', condition: 'Near Mint', qty: 3, costPrice: 30, marketPrice: '', listPrice: null, datePurchased: '1 Dec 2026', status: 'Available', notes: '', priceHistory: [] };
  const app = await loadApp({ seed: { singles: [row], slabs: [] } });
  const { ctx, document } = app;
  ctx.toast = () => {};
  ctx.openEditSingle('edit-1');
  assert.equal(document.getElementById('ms-cost-each').checked, true, 'the number shown is per unit, so Each');
  assert.equal(document.getElementById('ms-cost-total').checked, false);
  assert.equal(document.getElementById('ms-cost-basis').hidden, false);
  assert.equal(String(document.getElementById('ms-cost').value), '30');
  assert.equal(document.getElementById('ms-cost-hint').textContent, '3 × S$30 each = S$90 total');
  document.getElementById('ms-notes').value = 'a note';
  await ctx.saveSingle();
  const saved = ctx.DB.singles.find((r) => r.id === 'edit-1');
  assert.deepEqual(plain([saved.qty, saved.costPrice, saved.notes]), [3, 30, 'a note'], 'an unrelated edit does not touch the cost');
});

test('qty price Add Single: a form with neither choice set saves the cost as typed, so nothing is ever split by accident', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  fillSingle(document, { qty: '3', cost: '90' });
  document.getElementById('ms-lang').value = 'EN';
  document.getElementById('ms-type').value = 'raw';
  document.getElementById('ms-cond').value = 'Near Mint';
  document.getElementById('ms-status').value = 'Available';
  await ctx.saveSingle();
  assert.deepEqual(plain([ctx.DB.singles[0].qty, ctx.DB.singles[0].costPrice]), [3, 90]);
});

test('qty price Add Single: the page defaults the toggle to Total paid and keeps it hidden until the quantity is above 1', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const total = html.match(/<input[^>]*id="ms-cost-total"[^>]*>/);
  const each = html.match(/<input[^>]*id="ms-cost-each"[^>]*>/);
  assert.ok(total && each, 'both radios are on the page');
  assert.match(total[0], /type="radio"/);
  assert.match(total[0], /name="ms-cost-basis"/);
  assert.match(total[0], /\schecked[\s>]/, 'Total paid is checked in the markup');
  assert.match(each[0], /name="ms-cost-basis"/);
  assert.doesNotMatch(each[0], /\schecked[\s>]/);
  assert.match(html, /id="ms-cost-basis"[^>]*role="radiogroup"[^>]*hidden/, 'hidden until the quantity is above 1');
  assert.match(html, /id="ms-qty"[^>]*oninput="kjrSingleCostSync\(\)"/);
  assert.match(html, /id="ms-cost"[^>]*oninput="kjrSingleCostSync\(\)"/);
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(css, /\.kjr-plan-pair\[hidden\]\{display:none\}/, 'the grid rule cannot override hidden');
});

test('qty price help: the Smart Add copy, the Quick Entry hint and the Guide say a quantity makes the price the total', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /x2 \$180<\/kbd> is the total, <kbd class="cmd-kbd">x2 @\$90<\/kbd> is each/);
  assert.match(html, /\*\*Quantity\*\* - add `x2`, and the price is the total paid/);
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.doesNotMatch(app, /Pikachu V JP NM x3 \$15/, 'no example still reads "x3 $15" as S$15 each');
});
