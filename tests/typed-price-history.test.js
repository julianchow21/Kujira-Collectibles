'use strict';
// PKMN-103: a market price typed in a form is recorded like one typed in the table (updateField), so it is not read as an old price.
process.env.TZ = 'Asia/Singapore';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness.js');
const { setClock } = require('./clock.js');

const NOON = '2027-01-02T04:00:00Z';
const OLD = { date: '2026-11-01', price: 5, source: 'TCGdex' };
const NOW = { date: '2027-01-02', price: 12.5, source: 'manual' };

async function setup(table, rows) {
  const app = await loadApp({ seed: { singles: [], slabs: [], etbs: [], boosterBoxes: [], boosterPacks: [], [table]: rows } });
  setClock(app, NOON);
  app.ctx.toast = () => {};
  app.ctx._flushDirtyToSupabase = async () => ({ status: 'ok' });
  return app;
}
const history = (app, table) => plain(app.ctx.DB[table][0].priceHistory || []);

// ── Singles and Slabs ──
const CARD = {
  singles: { open: 'openEditSingle', add: 'openAddSingle', save: 'saveSingle', name: 'ms-name', market: 'ms-market', notes: 'ms-notes',
    row: { id: 'f1', name: 'Charmander 4', language: 'EN', status: 'Available', type: 'raw', qty: 1, costPrice: 5 } },
  slabs: { open: 'openEditSlab', add: 'openAddSlab', save: 'saveSlab', name: 'msl-name', market: 'msl-market', notes: 'msl-notes',
    row: { id: 'f1', name: 'Charmander 4', grader: 'PSA', grade: '10', type: 'slab', language: 'EN', status: 'Available', costPrice: 5 } },
};

for (const [table, form] of Object.entries(CARD)) {
  const stored = () => ({ ...form.row, marketPrice: 5, priceHistory: [{ ...OLD }], _serverVersion: 1 });
  async function edit(values) {
    const app = await setup(table, [stored()]);
    app.ctx[form.open]('f1');
    for (const [el, value] of Object.entries(values)) app.document.getElementById(el).value = value;
    await app.ctx[form.save]();
    return app;
  }

  test(table + ' edit form: a changed price adds one entry for today', async () => {
    const app = await edit({ [form.market]: '12.5' });
    assert.equal(app.ctx.DB[table][0].marketPrice, 12.5);
    assert.deepEqual(history(app, table), [OLD, NOW]);
  });

  test(table + ' edit form: saving without a price change adds none', async () => {
    const app = await edit({ [form.notes]: 'a note' });
    assert.equal(app.ctx.DB[table][0].notes, 'a note');
    assert.deepEqual(history(app, table), [OLD]);
  });

  test(table + ' edit form: a cleared price adds none', async () => {
    const app = await edit({ [form.market]: '' });
    assert.deepEqual(history(app, table), [OLD]);
  });

  test(table + ' add form: a typed price adds one entry, a blank price adds none', async () => {
    for (const [typed, expected] of [['12.5', [NOW]], ['', []]]) {
      const app = await setup(table, []);
      app.ctx[form.add]();
      app.document.getElementById(form.name).value = 'Squirtle 7';
      app.document.getElementById(form.market).value = typed;
      await app.ctx[form.save]();
      assert.equal(app.ctx.DB[table].length, 1);
      assert.deepEqual(history(app, table), expected);
    }
  });
}

// ── Sealed forms (kjrSaveModal) ──
function save(app, values) {
  const fields = Object.entries(values).map(([k, value]) => ({ dataset: { k }, value }));
  const real = app.document.querySelectorAll;
  app.document.querySelectorAll = (s) => (s === '#kjr-modal-fields [data-k]' ? fields : real(s));
  try { app.ctx.kjrSaveModal(); } finally { app.document.querySelectorAll = real; }
}
const etb = () => ({ id: 'e1', product: 'Synthetic ETB', status: 'In Stock', totalPrice: 60, marketPrice: 5, condition: 'Mint', date: '1 Nov 2026', priceHistory: [{ ...OLD }], _serverVersion: 1 });
const ETB_VALUES = { status: 'In Stock', product: 'Synthetic ETB', totalPrice: '60', marketPrice: '5', condition: 'Mint', date: '2026-11-01' };

test('ETB edit form: a changed price adds one entry for today, without a per-unit mark', async () => {
  const app = await setup('etbs', [etb()]);
  app.ctx.kjrOpenEtbModal('e1');
  save(app, { ...ETB_VALUES, marketPrice: '12.5' });
  assert.deepEqual(history(app, 'etbs'), [OLD, NOW]);
});

test('ETB edit form: saving without a price change adds none', async () => {
  const app = await setup('etbs', [etb()]);
  app.ctx.kjrOpenEtbModal('e1');
  save(app, { ...ETB_VALUES, condition: 'Dented' });
  assert.equal(app.ctx.DB.etbs[0].condition, 'Dented');
  assert.deepEqual(history(app, 'etbs'), [OLD]);
});

test('ETB add form: a typed price adds one entry, a blank price adds none', async () => {
  for (const [typed, expected] of [['12.5', [NOW]], ['', []]]) {
    const app = await setup('etbs', []);
    app.ctx.kjrOpenEtbModal();
    save(app, { ...ETB_VALUES, marketPrice: typed });
    assert.equal(app.ctx.DB.etbs.length, 1);
    assert.deepEqual(history(app, 'etbs'), expected);
  }
});

// The Booster Box and Pack forms have no market price field, their price is typed in the table. Saving the form must keep the per-unit entry.
for (const [table, open, fields] of [['boosterBoxes', 'kjrOpenBbModal', 'KJR_BB_FIELDS'], ['boosterPacks', 'kjrOpenBpModal', 'KJR_BP_FIELDS']]) {
  test(table + ' form: has no market price field, and saving adds no entry', async () => {
    const typed = { ...OLD, source: 'manual', per: 'unit' };
    const app = await setup(table, [{ id: 'b1', product: 'Synthetic box', qty: 2, unitPrice: 30, totalPrice: 60, marketPrice: 5, date: '1 Nov 2026', priceHistory: [typed], _serverVersion: 1 }]);
    assert.equal(app.ctx[fields].some((f) => f.key === 'marketPrice'), false);
    app.ctx[open]('b1');
    save(app, { product: 'Synthetic box', unitPrice: '30', qty: '2', totalPrice: '60', notes: 'a note', date: '2026-11-01' });
    assert.equal(app.ctx.DB[table][0].notes, 'a note');
    assert.deepEqual(history(app, table), [typed]);
  });

  test(table + ' price typed in the table: one entry marked per unit', async () => {
    const app = await setup(table, [{ id: 'b1', product: 'Synthetic box', qty: 2, totalPrice: 60, marketPrice: 5, priceHistory: [] }]);
    app.ctx.updateField(table, 'b1', 'marketPrice', '12.5');
    assert.deepEqual(history(app, table), [{ ...NOW, per: 'unit' }]);
  });
}
