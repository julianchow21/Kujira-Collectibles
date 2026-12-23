'use strict';

// v4.6 (19/12/2026): Smart Add saves sealed products to their own tables, and one line's quantity has a limit.
//  1. Before v4.6 the Smart Add modal saved an ETB, Booster Box or Booster Pack line as a Singles row of type 'sealed', where Quick Entry routed it to etbs,
//     boosterBoxes or boosterPacks. Both now build those rows with kjrSealedProductRows, so one line is the same row from either door, with the v4.5 quantity
//     price rule. A sealed PROMO CARD ("Eevee 173 (Sealed)", "Charmander 44 sealed") is a card in its packaging and stays a Singles row of type 'sealed'.
//  2. The Smart Add preview names the destination of a sealed line ("→ ETBs"), and a slab line, which saves ONE slab whatever quantity it carries, no longer
//     prints "Qty: 2".
//  3. "x1000000" could loop a million row creations from Quick Entry or Smart Add (the Add Single form stops at 9999). A line over its limit, 200 rows for Singles
//     and ETBs and 9999 for a Booster Box or Pack row that keeps its quantity, is an error in the preview, nothing saves for it, the other lines still do, and
//     Quick Entry says so and leaves the line in the box. "x" and digits on a line that is not a slab is a quantity, never a cert number.
// These drive the real functions in the vm sandbox, the way tests/qty-price.test.js and tests/quick-entry.test.js do.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain, ROOT } = require('./harness.js');

const TABLES = ['singles', 'slabs', 'etbs', 'boosterBoxes', 'boosterPacks'];
const RENDERS = ['renderSingles', 'renderSlabs', 'renderEtbs', 'renderBoosterBoxes', 'renderBoosterPacks'];

async function fresh() {
  const app = await loadApp({ seed: { singles: [], slabs: [] } });
  app.toasts = [];
  app.ctx.toast = (message, dur, isError) => app.toasts.push({ message: String(message), error: isError === true });
  // which tables were redrawn, and in what order
  app.renders = [];
  for (const name of RENDERS) {
    const real = app.ctx[name];
    app.ctx[name] = (...args) => { app.renders.push(name); return real(...args); };
  }
  return app;
}
const counts = (app) => Object.fromEntries(TABLES.map((t) => [t, app.ctx.DB[t].length]));
const quiet = { singles: 0, slabs: 0, etbs: 0, boosterBoxes: 0, boosterPacks: 0 };
function preview(app, lines) {
  app.document.getElementById('smart-add-input').value = lines.join('\n');
  app.ctx.previewSmartAdd();
  return app.document.getElementById('smart-add-preview-list').innerHTML;
}
function smartAdd(app, lines) {
  const html = preview(app, lines);
  app.ctx.saveSmartAdd();
  return html;
}
async function quick(app, line) {
  app.document.getElementById('cmd-add-input').value = line;
  return app.ctx.cmdAddKey({ key: 'Enter', preventDefault() {} });
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// a row without what differs on every save (its id and its creation order), to compare the same line from both doors
const bare = (rows) => plain(Array.from(rows, ({ id, createdAt, createdAtSeq, ...rest }) => rest));
const changelog = (ctx) => JSON.parse(ctx.localStorage.getItem('pokeinv_changelog') || '[]');

// ── 1. sealed products save to their own tables ───────────────────────────────────────────────────

const SEALED_LINES = [
  { line: 'Pitch Black ETB x2 $180', table: 'etbs', rows: 2, costs: [90, 90] },
  { line: 'Crown Zenith ETB JP x3 $100', table: 'etbs', rows: 3, costs: [33.34, 33.33, 33.33] },
  { line: 'Crown Zenith ETB x2 @$90 date 2026-09-01', table: 'etbs', rows: 2, costs: [90, 90] },
  { line: 'Obsidian Flames Elite Trainer Box $60', table: 'etbs', rows: 1, costs: [60] },
  { line: 'Pitch Black ETB x2', table: 'etbs', rows: 2, costs: ['', ''] },
  { line: 'SV8 Booster Box x3 $100', table: 'boosterBoxes', rows: 1, qty: 3, unit: 33.33, total: 100 },
  { line: 'SV8 Booster Box x3 @$30', table: 'boosterBoxes', rows: 1, qty: 3, unit: 30, total: 90 },
  { line: 'SV8 Booster Box $50', table: 'boosterBoxes', rows: 1, qty: 1, unit: 50, total: 50 },
  { line: 'SV8 Booster Pack JP x4 $8 date 2026-09-02', table: 'boosterPacks', rows: 1, qty: 4, unit: 2, total: 8 },
  { line: 'SV8 Booster Bundle x2 $40 notes: from Carousell', table: 'boosterPacks', rows: 1, qty: 2, unit: 20, total: 40 },
  { line: 'SV8 Blister Packs x2', table: 'boosterPacks', rows: 1, qty: 2, unit: '', total: '' },
];

test('Smart Add: ETB, Booster Box and Booster Pack lines land in their own tables with the split rule, as the same rows Quick Entry saves', async () => {
  const sa = await fresh();
  const qe = await fresh();
  for (const c of SEALED_LINES) {
    const beforeSa = sa.ctx.DB[c.table].length;
    const beforeQe = qe.ctx.DB[c.table].length;
    smartAdd(sa, [c.line]);
    await quick(qe, c.line);
    const made = sa.ctx.DB[c.table].slice(beforeSa);
    assert.equal(made.length, c.rows, c.line + ': rows');
    assert.deepEqual(bare(made), bare(qe.ctx.DB[c.table].slice(beforeQe)), c.line + ': the same row from either door');
    if (c.table === 'etbs') {
      assert.deepEqual(plain(made.map((r) => r.totalPrice)), c.costs, c.line + ': each ETB row holds its own share');
    } else {
      assert.equal(made[0].qty, c.qty, c.line + ': qty');
      assert.equal(made[0].unitPrice, c.unit, c.line + ': unit price');
      assert.equal(made[0].totalPrice, c.total, c.line + ': total price');
    }
  }
  // every product went to its table and none of them to Singles
  assert.equal(sa.ctx.DB.singles.length, 0, 'no sealed product is a Singles row any more');
  assert.equal(sa.ctx.DB.slabs.length, 0);
  assert.deepEqual(counts(sa), counts(qe), 'both doors saved the same number of rows to every table');
  // the field-level shape, from one row of each (the builder is shared, these pin what it writes)
  const etb = sa.ctx.DB.etbs[0];
  assert.deepEqual([etb.status, etb.condition, etb.language, etb.marketPrice], ['In Stock', 'Mint', 'EN', '']);
  assert.equal(etb.product, 'Pitch Black ETB');
  const box = sa.ctx.DB.boosterBoxes[0];
  assert.deepEqual([box.status, box.language], ['Unopened Stock', 'EN']);
  const pack = sa.ctx.DB.boosterPacks[0];
  assert.deepEqual([pack.status, pack.language, pack.date], ['Sealed', 'JP', '2 Sep 2026']);
  assert.equal(sa.ctx.DB.boosterPacks[1].notes, 'from Carousell', 'a note stays on its row');
  assert.equal(sa.ctx.DB.etbs[5].date, '1 Sep 2026', 'a typed date is kept');
});

test('Smart Add sealed rows: stamped, queued for sync, pinned, cached, logged and drawn the way Quick Entry does it', async () => {
  const app = await fresh();
  const { ctx } = app;
  smartAdd(app, ['Pitch Black ETB x2 $180', 'SV8 Booster Box x3 $100', 'SV8 Booster Pack JP x4 $8']);
  const cache = JSON.parse(ctx.localStorage.getItem('pokeinventory_v3'));
  for (const table of ['etbs', 'boosterBoxes', 'boosterPacks']) {
    assert.ok(ctx.DB[table].length > 0, table);
    for (const row of ctx.DB[table]) {
      assert.equal(typeof row.createdAt, 'number', table + ': creation time stamped');
      assert.ok(Number.isInteger(row.createdAtSeq), table + ': creation order stamped');
      assert.ok(ctx._dirty[table].has(row.id), table + ': queued for sync');
      assert.ok(ctx._isRecentlyAdded(table, row.id), table + ': pinned to the top of its tab');
      assert.ok(cache[table].some((r) => r.id === row.id), table + ': in the local cache');
    }
  }
  // only the tabs that got rows are redrawn (Singles and Slabs always were)
  assert.ok(app.renders.includes('renderEtbs') && app.renders.includes('renderBoosterBoxes') && app.renders.includes('renderBoosterPacks'));
  const etbOnly = await fresh();
  smartAdd(etbOnly, ['Pitch Black ETB x2 $180']);
  assert.ok(etbOnly.renders.includes('renderEtbs'));
  assert.ok(!etbOnly.renders.includes('renderBoosterBoxes') && !etbOnly.renders.includes('renderBoosterPacks'), 'an ETB line does not redraw the booster tabs');
  // one changelog line per saved row, tagged with its own table, and a batch line that counts them
  const added = changelog(ctx).filter((e) => e.action === 'add' && e.table);
  assert.deepEqual(plain(added.map((e) => e.table).sort()), ['boosterBoxes', 'boosterPacks', 'etbs', 'etbs']);
  for (const e of added) assert.match(e.extra, / · via Smart Add$/, e.table);
  assert.ok(added.find((e) => e.table === 'etbs').extra.includes('totalPrice=S$90'), 'the changelog shows the row’s share of the price');
  const batch = changelog(ctx).find((e) => e.detail === 'Smart Add batch');
  assert.equal(batch.extra, '0 single(s) + 0 slab(s) + 2 ETB(s) + 3 booster box(es) + 4 booster pack(s) in one batch');
  // the confirmation counts units, a box row holds its whole quantity
  assert.equal(app.toasts.at(-1).message, 'Added 2 ETBs + 3 booster boxes + 4 booster packs!');
  assert.equal(app.toasts.at(-1).error, false);
});

test('Smart Add: card art is queued only for the Singles and Slabs rows of a batch, never for the sealed tables', async () => {
  const app = await fresh();
  const calls = [];
  app.ctx.kjrArtBackfillRows = (table, ids) => calls.push([table, plain(ids)]);
  smartAdd(app, ['Pitch Black ETB x2 $180', 'SV8 Booster Box x3 $100', 'SV8 Booster Pack x2 $10']);
  assert.deepEqual(calls, [], 'a batch of sealed products queues no art');
  smartAdd(app, ['Eevee 173 EN NM $9', 'PSA 9 Mew 151 #123456789 $60', 'Pitch Black ETB x2 $180']);
  assert.deepEqual(calls.map(([table]) => table), ['singles', 'slabs']);
  assert.deepEqual(calls[0][1], plain(app.ctx.DB.singles.map((r) => r.id)));
  assert.deepEqual(calls[1][1], plain(app.ctx.DB.slabs.map((r) => r.id)));
});

test('Smart Add: one batch of every kind saves each line where it belongs, and a count line skips what has an error', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  const html = smartAdd(app, [
    'Eevee 173 EN NM $9', 'Charmander 44 sealed EN $30', 'PSA 9 Mew 151 #123456789 $60',
    'Pitch Black ETB x2 $180', 'SV8 Booster Box x3 $100', 'SV8 Booster Pack JP x4 $8',
    'Pikachu 25 EN x5000 $5',
  ]);
  assert.deepEqual(counts(app), { singles: 2, slabs: 1, etbs: 2, boosterBoxes: 1, boosterPacks: 1 });
  assert.deepEqual(plain(ctx.DB.singles.map((r) => [r.name, r.type])), [['Eevee 173', 'raw'], ['Charmander 44', 'sealed']]);
  assert.equal(ctx.DB.boosterBoxes[0].qty, 3);
  assert.equal(ctx.DB.boosterPacks[0].qty, 4);
  assert.match(text(html), /Quantity 5000 is over the 200 limit for one line/, 'the over-limit line is in the preview as an error');
  assert.equal(app.toasts.at(-1).message, 'Added 2 singles + 1 slab + 2 ETBs + 3 booster boxes + 4 booster packs!');
  assert.equal(document.getElementById('smart-add-count').textContent, '6 items ready to save · 1 line with an error will be skipped');
});

// ── a sealed promo CARD stays a Singles row ───────────────────────────────────────────────────────

const PROMO_LINES = [
  { line: 'Eevee 173 (Sealed)', name: /^Eevee 173/, rows: 1 },
  { line: 'Charmander 44 sealed', name: /^Charmander 44$/, rows: 1 },
  { line: 'Mew ex 53 (Sealed) $12', name: /^Mew ex 53/, rows: 1, costs: [12] },
  { line: 'Charmander 44 sealed JP x2 $30', name: /^Charmander 44$/, rows: 2, costs: [15, 15], language: 'JP' },
];

test('a sealed PROMO CARD stays a Singles row of type sealed in Smart Add and in Quick Entry, only product lines move', async () => {
  const sa = await fresh();
  const qe = await fresh();
  for (const c of PROMO_LINES) {
    const parsed = sa.ctx.parseSmartLine(c.line);
    assert.equal(parsed.targetTable, 'singles', c.line);
    assert.equal(parsed.type, 'sealed', c.line);
    assert.deepEqual(plain(sa.ctx.kjrSealedProductRows(parsed)), [], c.line + ': no sealed product rows');
    // the preview says Singles
    const html = preview(sa, [c.line]);
    assert.match(text(html), /SEALED .*→ Singles/, c.line);
    assert.doesNotMatch(html, /→ (ETBs|Booster)/, c.line);
    // saved from either door
    const beforeSa = sa.ctx.DB.singles.length;
    const beforeQe = qe.ctx.DB.singles.length;
    sa.ctx.saveSmartAdd();
    await quick(qe, c.line);
    for (const [app, before] of [[sa, beforeSa], [qe, beforeQe]]) {
      const made = app.ctx.DB.singles.slice(before);
      assert.equal(made.length, c.rows, c.line);
      for (const row of made) {
        assert.equal(row.type, 'sealed', c.line);
        assert.match(row.name, c.name, c.line);
        assert.equal(row.qty, 1);
        if (c.language) assert.equal(row.language, c.language);
      }
      if (c.costs) assert.deepEqual(plain(made.map((r) => r.costPrice)), c.costs, c.line + ': the v4.5 split');
    }
  }
  for (const app of [sa, qe]) {
    assert.deepEqual([app.ctx.DB.etbs.length, app.ctx.DB.boosterBoxes.length, app.ctx.DB.boosterPacks.length], [0, 0, 0], 'no promo card went to a sealed table');
  }
});

test('kjrSealedProductRows: only an ETB, Booster Box or Booster Pack line makes rows, and it is safe with nothing', async () => {
  const { ctx } = await loadApp();
  for (const line of ['Eevee 173 EN NM $9', 'Eevee 173 (Sealed)', 'PSA 9 Mew 151 #123456789 $60', 'Pikachu 25 x3 $9']) {
    assert.deepEqual(plain(ctx.kjrSealedProductRows(ctx.parseSmartLine(line))), [], line);
  }
  assert.deepEqual(plain(ctx.kjrSealedProductRows(null)), []);
  assert.deepEqual(plain(ctx.kjrSealedProductRows(undefined)), []);
  assert.deepEqual(plain(ctx.kjrSealedProductRows({})), []);
  assert.deepEqual(['etbs', 'boosterBoxes', 'boosterPacks', 'singles', 'slabs', '', undefined].map((t) => ctx.kjrIsSealedProductTable(t)), [true, true, true, false, false, false, false]);
  assert.equal(ctx.kjrSealedProductRows(ctx.parseSmartLine('Pitch Black ETB x3 $100')).length, 3, 'an ETB line makes a row per unit');
  assert.equal(ctx.kjrSealedProductRows(ctx.parseSmartLine('SV8 Booster Box x3 $100')).length, 1, 'a box line keeps its quantity on one row');
});

// ── 2. the Smart Add preview ──────────────────────────────────────────────────────────────────────

test('Smart Add preview: a sealed product line names its destination tab, carries no condition and no set, and keeps the quantity maths', async () => {
  const app = await fresh();
  const etb = text(preview(app, ['Pitch Black ETB x2 $180']));
  assert.match(etb, /SEALED Pitch Black ETB → ETBs · EN · Qty: 2 · Cost: 2 × S\$90 = S\$180 total/);
  assert.doesNotMatch(etb, /Near Mint/, 'a sealed product row has no card condition');
  const box = text(preview(app, ['SV8 Booster Box x3 $100']));
  assert.match(box, /→ Booster Boxes · EN · Qty: 3 · Cost: 3 × S\$33\.33 \(rounded\) = S\$100 total/, 'one row holds the quantity, so it is rounded');
  assert.doesNotMatch(box, /Near Mint|Set:/, 'the set code stays in the product name, not in a Set field it will not save');
  const pack = text(preview(app, ['SV8 Booster Pack JP x4 @$2']));
  assert.match(pack, /→ Booster Packs · JP · Qty: 4 · Cost: 4 × S\$2 each = S\$8 total/);
  assert.match(text(preview(app, ['Obsidian Flames Elite Trainer Box $60'])), /→ ETBs/);
  assert.match(text(preview(app, ['SV8 Booster Bundle $20'])), /→ Booster Packs/);
  // a sealed card keeps its condition, and a raw card or a slab shows no arrow (its badge names it)
  assert.match(text(preview(app, ['Eevee 173 sealed'])), /→ Singles · EN · Near Mint/);
  assert.doesNotMatch(preview(app, ['Eevee 173 EN NM $9']), /→/);
  assert.doesNotMatch(preview(app, ['PSA 9 Mew 151 #123456789 $60']), /→/);
  // the count still counts lines
  assert.equal(app.document.getElementById('smart-add-count').textContent, '1 item ready to save');
});

test('Smart Add preview: a slab line never says "Qty: 2", it says "1 slab" only when a quantity was typed, and a card line keeps its Qty', async () => {
  const app = await fresh();
  const withQty = preview(app, ['PSA 9 Mew 151 #123456789 x2 $60']);
  assert.doesNotMatch(withQty, /Qty/);
  assert.match(text(withQty), /SLAB Mew 151 PSA 9 · Cert: 123456789 · EN · 1 slab · Cost: S\$60/);
  const plainSlab = preview(app, ['PSA 9 Mew 151 #123456789 $60']);
  assert.doesNotMatch(plainSlab, /Qty|1 slab/, 'nothing to say when no quantity was typed');
  assert.match(text(preview(app, ['Pikachu 25 EN x2 $90'])), /Qty: 2 · Cost: 2 × S\$45 = S\$90 total/);
  const lineWithMany = preview(app, ['PSA 9 Mew 151 #123456789 x3 $60', 'Pikachu 25 EN x3 $9']);
  assert.equal((lineWithMany.match(/Qty: 3/g) || []).length, 1, 'only the card line shows a Qty');
  // and it saves one slab, as the preview says
  app.ctx.saveSmartAdd();
  assert.equal(app.ctx.DB.slabs.length, 1);
  assert.equal(app.ctx.DB.singles.length, 3);
});

test('Smart Add help: the generic modal says sealed products have their own tabs and what one line may hold', async () => {
  const { ctx, document } = await fresh();
  ctx.openSmartAdd();
  const help = text(document.getElementById('smart-add-help').innerHTML);
  assert.match(help, /sealed products/);
  assert.match(help, /ETB, Booster Box and Booster Pack lines save to their own tabs/);
  assert.match(help, /up to 200 cards or ETBs, and up to 9999 boxes or packs/);
});

// ── 3. the quantity limit ─────────────────────────────────────────────────────────────────────────

test('quantity limit: the limits are named constants, 200 rows for Singles and ETBs and 9999 for a row that keeps its quantity, none for a slab', async () => {
  const { ctx } = await loadApp();
  assert.equal(ctx.KJR_QTY_MAX_ROWS, 200);
  assert.equal(ctx.KJR_QTY_MAX_ONE_ROW, 9999);
  assert.equal(ctx.validateFieldValue('qty', '9999').ok, true, 'the same ceiling as the Add Single form');
  assert.equal(ctx.validateFieldValue('qty', '10000').ok, false);
  assert.deepEqual(['singles', 'etbs', 'boosterBoxes', 'boosterPacks', 'slabs', '', undefined].map((t) => ctx.kjrQtyLimit(t)), [200, 200, 9999, 9999, 0, 0, 0]);
});

test('quantity limit, parser: a quantity over its limit is an error saying the number and the limit, at the limit it is not, a slab has no limit', async () => {
  const { ctx } = await loadApp();
  const over = (line) => ctx.parseSmartLine(line);
  // every way a quantity is typed, including "x" and 6+ digits that a letter-prefixed cert pattern used to take
  for (const line of ['Pikachu 25 EN x1000000 $5', 'Pikachu EN x 1000000 $5', 'Pikachu 25 EN 1000000x $5', 'Pikachu 25 EN X1000000', 'Pikachu 25 EN x1000000 $5 note: gift']) {
    const p = over(line);
    assert.equal(p._error, 'Quantity 1000000 is over the 200 limit for one line', line);
    assert.equal(p._qtyOver, 200, line);
  }
  assert.equal(over('Pikachu 25 EN x201').qty, 201);
  assert.equal(over('Pikachu 25 EN x201')._error, 'Quantity 201 is over the 200 limit for one line');
  assert.equal(over('Pikachu 25 EN x200')._error, undefined, 'at the limit is allowed');
  assert.equal(over('Pikachu 25 EN x200')._qtyOver, undefined);
  assert.equal(over('Pitch Black ETB x201 $100')._error, 'Quantity 201 is over the 200 limit for one line');
  assert.equal(over('Pitch Black ETB x200 $100')._error, undefined);
  assert.equal(over('Eevee 173 sealed x201')._error, 'Quantity 201 is over the 200 limit for one line', 'a sealed card makes a row per unit as well');
  assert.equal(over('SV8 Booster Box x10000 $100')._error, 'Quantity 10000 is over the 9999 limit for one line');
  assert.equal(over('SV8 Booster Box x9999 $100')._error, undefined);
  assert.equal(over('SV8 Booster Pack x10000')._error, 'Quantity 10000 is over the 9999 limit for one line');
  assert.equal(over('SV8 Booster Pack x9999')._error, undefined);
  assert.equal(over('SV8 Booster Box x250 $100')._error, undefined, 'a box row keeps 250 on one row, nothing loops');
  // a slab line saves one slab whatever it says, so its quantity is never an error
  assert.equal(over('PSA 9 Mew 151 #123456789 x1000000 $60')._error, undefined);
  assert.equal(over('PSA 9 Mew 151 #123456789 x1000000 $60').certNo, '123456789');
  // the number is told as typed, without leading zeros, and a huge one is cut so the message stays readable and parsing does not hang
  assert.equal(over('Pikachu 25 EN x0300')._error, 'Quantity 300 is over the 200 limit for one line');
  const huge = over('Pikachu 25 EN x' + '9'.repeat(400));
  assert.equal(huge._error, 'Quantity 999999999… is over the 200 limit for one line');
  assert.ok(huge._error.length < 80);
  // an earlier error is the one shown, the limit is not stacked on it
  assert.equal(over('Pikachu 25 date 31 Feb 2026 x1000')._error, 'Invalid date');
  assert.equal(over('x1000 $5')._error, 'Could not parse name');
  // and nothing else about a line changed
  const ok = over('Pikachu 25 EN NM x3 $9');
  assert.equal(ok.name, 'Pikachu 25');
  assert.equal(ok.qty, 3);
  assert.equal(ok._error, undefined);
});

test('quantity limit, cert guard: "x" and digits is a quantity off a slab line, and a letter cert is still a cert', async () => {
  const { ctx } = await loadApp();
  const q = ctx.parseSmartLine('Pikachu 25 EN x1000000 $5');
  assert.equal(q.certNo, '', 'not taken for a cert');
  assert.equal(q.qty, 1000000);
  assert.equal(q.name, 'Pikachu 25');
  // a letter-prefixed cert off a slab line is read as before
  const cert = ctx.parseSmartLine('Eevee 173 P12345678 $9');
  assert.equal(cert.certNo, 'P12345678');
  assert.equal(cert.name, 'Eevee 173');
  // a real cert after an x-quantity is still found
  const both = ctx.parseSmartLine('Eevee 173 x2 P12345678 $9');
  assert.equal(both.qty, 2);
  assert.equal(both.certNo, 'P12345678');
  // on a slab line the x token is read as it always was
  const slab = ctx.parseSmartLine('TAG 10 Eevee 173 X1234567 $9');
  assert.equal(slab.type, 'slab');
  assert.equal(slab.certNo, 'X1234567');
  assert.equal(ctx.parseSmartLine('TAG 9 Eevee 173 cert L6786028 $81').certNo, 'L6786028');
  assert.equal(ctx.parseSmartLine('PSA 10 Charizard ex 223 #119569490 $850').certNo, '119569490');
});

test('Smart Add: a line over its limit is an error in the preview and is not saved, while the other lines save', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  const t0 = Date.now();
  const html = smartAdd(app, [
    'Pikachu 25 EN x1000000 $5',       // over 200
    'Eevee 173 EN NM x2 $10',          // fine
    'Pitch Black ETB x201 $100',       // over 200
    'Crown Zenith ETB x2 $50',         // fine
    'SV8 Booster Box x10000 $100',     // over 9999
    'SV8 Booster Pack x3 $9',          // fine
    'PSA 9 Mew 151 #123456789 $60',    // fine
  ]);
  assert.ok(Date.now() - t0 < 2000, 'no runaway loop');
  const t = text(html);
  assert.match(t, /ERR Pikachu 25 EN x1000000 \$5 Quantity 1000000 is over the 200 limit for one line/);
  assert.match(t, /ERR Pitch Black ETB x201 \$100 Quantity 201 is over the 200 limit for one line/);
  assert.match(t, /ERR SV8 Booster Box x10000 \$100 Quantity 10000 is over the 9999 limit for one line/);
  assert.equal((html.match(/sa-badge-error/g) || []).length, 3, 'three error rows');
  assert.equal(document.getElementById('smart-add-count').textContent, '4 items ready to save · 3 lines with an error will be skipped');
  assert.equal(document.getElementById('smart-add-save-btn').disabled, false);
  assert.deepEqual(counts(app), { singles: 2, slabs: 1, etbs: 2, boosterBoxes: 0, boosterPacks: 1 });
  assert.deepEqual(plain(ctx.DB.singles.map((r) => [r.name, r.costPrice])), [['Eevee 173', 5], ['Eevee 173', 5]]);
  assert.deepEqual(plain(ctx.DB.etbs.map((r) => [r.product, r.totalPrice])), [['Crown Zenith ETB', 25], ['Crown Zenith ETB', 25]]);
  assert.equal(ctx.DB.boosterPacks[0].qty, 3);
  assert.equal(app.toasts.at(-1).message, 'Added 2 singles + 1 slab + 2 ETBs + 3 booster packs!');
  // the skipped lines are not in the changelog either
  assert.ok(changelog(ctx).every((e) => !/Pikachu 25|x1000000|x201|x10000/.test(e.detail + e.extra)));
});

test('Smart Add: when every line is over its limit the Save button is off and a save does nothing', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  const html = preview(app, ['Pikachu 25 EN x1000000 $5', 'Pitch Black ETB x500 $100']);
  assert.equal((html.match(/sa-badge-error/g) || []).length, 2);
  assert.equal(document.getElementById('smart-add-save-btn').disabled, true);
  assert.equal(document.getElementById('smart-add-count').textContent, '0 items ready to save · 2 lines with an error will be skipped');
  const undoBefore = ctx.undoStack.length;
  ctx.saveSmartAdd();
  assert.deepEqual(counts(app), quiet, 'nothing saved');
  assert.equal(ctx.undoStack.length, undoBefore, 'no empty undo step');
  assert.deepEqual(app.toasts, [], 'no "Added !" toast');
  assert.equal(changelog(ctx).length, 0);
});

test('Smart Add: a line at its limit saves in full, 200 single rows, 200 ETB rows, a box and a pack of 9999 on one row each', async () => {
  const app = await fresh();
  const { ctx } = app;
  smartAdd(app, ['Pikachu 25 EN NM x200 $200', 'Pitch Black ETB x200 $400', 'SV8 Booster Box x9999 $9999', 'SV8 Booster Pack x9999 @$1']);
  assert.equal(ctx.DB.singles.length, 200);
  assert.ok(ctx.DB.singles.every((r) => r.qty === 1 && r.costPrice === 1));
  assert.equal(ctx.DB.etbs.length, 200);
  assert.ok(ctx.DB.etbs.every((r) => r.totalPrice === 2));
  assert.equal(ctx.DB.boosterBoxes.length, 1);
  assert.deepEqual([ctx.DB.boosterBoxes[0].qty, ctx.DB.boosterBoxes[0].unitPrice, ctx.DB.boosterBoxes[0].totalPrice], [9999, 1, 9999]);
  assert.deepEqual([ctx.DB.boosterPacks[0].qty, ctx.DB.boosterPacks[0].unitPrice, ctx.DB.boosterPacks[0].totalPrice], [9999, 1, 9999]);
  assert.equal(app.toasts.at(-1).message, 'Added 200 singles + 200 ETBs + 9999 booster boxes + 9999 booster packs!');
});

test('Quick Entry: a line over its limit is told as it is, nothing is saved, the line stays in the box, and the corrected line saves', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  const input = document.getElementById('cmd-add-input');
  const previewEl = document.getElementById('cmd-add-preview');
  const undoBefore = ctx.undoStack.length;
  for (const [line, message] of [
    ['Pikachu 25 EN x1000000 $5', 'Quantity 1000000 is over the 200 limit for one line'],
    ['Pikachu 25 EN x201 $5', 'Quantity 201 is over the 200 limit for one line'],
    ['Pitch Black ETB x201 $100', 'Quantity 201 is over the 200 limit for one line'],
    ['SV8 Booster Box x10000 $100', 'Quantity 10000 is over the 9999 limit for one line'],
    ['SV8 Booster Pack x10000', 'Quantity 10000 is over the 9999 limit for one line'],
    ['Eevee 173 sealed x201', 'Quantity 201 is over the 200 limit for one line'],
  ]) {
    input.value = line;
    ctx.cmdAddPreview();
    assert.match(previewEl.innerHTML, new RegExp(message), line + ': the preview says why');
    assert.doesNotMatch(previewEl.innerHTML, /Could not parse|Enter to save/, line);
    app.toasts.length = 0;
    await ctx.cmdAddKey({ key: 'Enter', preventDefault() {} });
    assert.deepEqual(app.toasts, [{ message, error: true }], line + ': an error toast with the same words');
    assert.equal(input.value, line, line + ': the line stays to be fixed');
    assert.deepEqual(counts(app), quiet, line + ': nothing saved');
  }
  assert.equal(ctx.undoStack.length, undoBefore, 'no undo step for a line that did not save');
  assert.equal(changelog(ctx).length, 0);
  // the other parse errors keep their own words
  input.value = '$10';
  ctx.cmdAddPreview();
  assert.match(previewEl.innerHTML, /Could not parse - try:/);
  // a corrected line saves, and a slab line with a big quantity is not an error (it saves one slab)
  await quick(app, 'Pikachu 25 EN x3 $9');
  assert.equal(ctx.DB.singles.length, 3);
  await quick(app, 'PSA 9 Mew 151 #123456789 x1000000 $60');
  assert.equal(ctx.DB.slabs.length, 1);
  assert.equal(ctx.DB.slabs[0].costPrice, 60);
});

test('Quick Entry: a line at its limit saves in full', async () => {
  const app = await fresh();
  const { ctx } = app;
  await quick(app, 'Pikachu 25 EN NM x200 $200');
  assert.equal(ctx.DB.singles.length, 200);
  assert.ok(ctx.DB.singles.every((r) => r.costPrice === 1));
  await quick(app, 'Pitch Black ETB x200 $400');
  assert.equal(ctx.DB.etbs.length, 200);
  assert.ok(ctx.DB.etbs.every((r) => r.totalPrice === 2));
  await quick(app, 'SV8 Booster Box x9999 $9999');
  assert.deepEqual([ctx.DB.boosterBoxes.length, ctx.DB.boosterBoxes[0].qty, ctx.DB.boosterBoxes[0].unitPrice, ctx.DB.boosterBoxes[0].totalPrice], [1, 9999, 1, 9999]);
  await quick(app, 'SV8 Booster Pack x9999 @$1');
  assert.deepEqual([ctx.DB.boosterPacks.length, ctx.DB.boosterPacks[0].qty, ctx.DB.boosterPacks[0].unitPrice, ctx.DB.boosterPacks[0].totalPrice], [1, 9999, 1, 9999]);
  assert.equal(app.toasts.at(-1).error, false);
});

// v4.8: no empty brackets after the sealed marker, and Smart Add keeps the slab language and the single's typed date, as Quick Entry does.
test('v4.8: "(Sealed)" leaves no empty brackets, Smart Add keeps slab language and single date', async () => {
  const sa = await fresh();
  for (const line of ['Eevee 173 (Sealed)', 'Eevee 173 [sealed] $10', 'Mew ex 53 ( Sealed ) x2 $30']) {
    const p = sa.ctx.parseSmartLine(line);
    assert.equal(p.type, 'sealed', line);
    assert.doesNotMatch(p.name, /\(\s*\)|\[\s*\]/, line);
    assert.doesNotMatch(p.name, /\s{2,}|\s$/, line);
  }
  assert.match(sa.ctx.parseSmartLine('Eevee 173 (Sealed)').name, /^Eevee 173$/i);
  smartAdd(sa, ['TAG 9 Eevee 173 JP', 'Pikachu 25 date 2026-09-10 $5']);
  const slab = sa.ctx.DB.slabs.find((r) => /Eevee/i.test(r.name));
  assert.ok(slab, 'slab saved');
  assert.equal(slab.language, sa.ctx.parseSmartLine('TAG 9 Eevee 173 JP').language);
  assert.notEqual(slab.language, undefined);
  const single = sa.ctx.DB.singles.find((r) => /Pikachu/i.test(r.name));
  assert.ok(single, 'single saved');
  assert.equal(single.datePurchased, sa.ctx.parseSmartLine('Pikachu 25 date 2026-09-10 $5').datePurchased);
  assert.ok(single.datePurchased, 'typed date kept');
});

// ── the way in (v4.12, PKMN-82) ───────────────────────────────────────────────────────────────────

test('Add several at once: the Add tab has a button that opens Smart Add', () => {
  const html = require('node:fs').readFileSync(ROOT + '/index.html', 'utf8');
  const panel = html.slice(html.indexOf('id="cmd-add-panel"'), html.indexOf('id="cmd-sell-panel"'));
  assert.match(panel, /<button type="button"[^>]*onclick="cmdAddSeveral\(\)">Add several at once<\/button>/);
});

test('Add several at once: Smart Add opens before the bar closes, and a typed line goes along instead of being lost', async () => {
  const app = await fresh();
  const { ctx, document } = app;
  const order = [];
  ctx.openModal = (id) => { document.getElementById(id).dataset.dirty = '0'; order.push('open ' + id + ' with "' + document.getElementById('smart-add-input').value + '"'); };
  const close = ctx.closeCmdBar;
  ctx.closeCmdBar = () => { order.push('close bar'); return close(); };
  document.getElementById('cmd-add-input').value = '  Pitch Black ETB x2 $180 ';
  ctx.cmdAddSeveral();
  assert.deepEqual(order, ['open modal-smart-add with ""', 'close bar'], 'the dialog opens under the bar, then the bar closes');
  assert.equal(document.getElementById('modal-smart-add').dataset.dirty, '1', 'closing it asks before dropping the line');
  assert.equal(document.getElementById('smart-add-input').value, 'Pitch Black ETB x2 $180\n');
  assert.match(text(document.getElementById('smart-add-preview-list').innerHTML), /→ ETBs/);
  assert.equal(document.getElementById('cmd-add-input').value, '', 'the bar is left empty');
  assert.deepEqual(counts(app), quiet, 'nothing is saved by opening it');
  ctx.saveSmartAdd();
  assert.deepEqual(counts(app), { ...quiet, etbs: 2 });
});

test('Add several at once: with nothing typed Smart Add opens empty and cannot save', async () => {
  const { ctx, document } = await fresh();
  document.getElementById('cmd-add-input').value = '   ';
  document.getElementById('modal-smart-add').dataset.dirty = '0';
  ctx.cmdAddSeveral();
  assert.equal(document.getElementById('modal-smart-add').dataset.dirty, '0', 'nothing to lose, so closing it does not ask');
  assert.equal(document.getElementById('smart-add-input').value, '');
  assert.equal(document.getElementById('smart-add-save-btn').disabled, true);
});
