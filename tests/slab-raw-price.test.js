'use strict';
// v4.16, PKMN-87. 39 live graded slabs carried the market price of the RAW card. A graded price is always labelled with its grade
// ('PPT (PSA 10)'), so a slab whose latest history entry says 'PPT' alone or 'TCGdex (...)' holds a raw price. Julian: count it at cost until a
// graded price is found. A READ rule only, marketPrice and priceHistory are never touched. Singles keep their v3.85 rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, jsonResponse, plain } = require('./harness.js');

const rawEntry = (o) => Object.assign({ date: '2026-12-20', price: 133.012512, unit: 'EUR', source: 'TCGdex (Cardmarket)', confidence: 'high' }, o);
// the live example: cost 636, the raw card's 133 stored
const MEW = (o) => Object.assign({
  id: 'mew', name: 'Mew ex 53', grader: 'TAG', grade: '10', language: 'EN', certNo: 'X1', costPrice: 636, marketPrice: '133', listPrice: '',
  status: 'Available', tcgdexId: '', notes: '', priceAlert: '', priceHistory: [rawEntry()],
}, o);
const graded = (o) => Object.assign({ date: '2026-12-25', price: 1064, unit: 'USD', source: 'PPT (TAG 10)', confidence: 'medium' }, o);
const single = (o) => Object.assign({
  id: 's1', name: 'Eevee 1', set: 'Base', language: 'JP', type: 'raw', condition: 'Near Mint', qty: 1, costPrice: 10, marketPrice: '40',
  listPrice: '', status: 'Available', tcgdexId: '', notes: '', priceAlert: '', priceHistory: [],
}, o);

async function setup(slabs, singles) {
  const app = await loadApp({ seed: { singles: singles || [], slabs: slabs || [] } });
  app.toasts = [];
  app.ctx.toast = (m) => app.toasts.push(String(m));
  app.ctx.toastError = (m) => app.toasts.push('ERR ' + String(m));
  app.slab = (id) => app.ctx.DB.slabs.find((r) => r.id === id);
  app.body = () => app.document.getElementById('slabs-body').innerHTML;
  app.rowHtml = (id) => app.body().split('<tr ').find((c) => c.includes('data-id="' + id + '"')) || '';
  app.mktCell = (id) => (app.rowHtml(id).match(/<td data-col-key="marketPrice"[^>]*>[\s\S]*?<\/td>/) || [''])[0];
  return app;
}

// ── the rule ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('slab-raw: a TCGdex or a plain PPT price on a slab is stale, whatever the language or the date', async () => {
  const { ctx } = await setup();
  for (const source of ['TCGdex (Cardmarket)', 'TCGdex (TCGplayer)', 'PPT', ' ppt ', 'tcgdex (cardmarket)', 'TCGDEX']) {
    for (const language of ['EN', 'JP', '', undefined, 'CN']) {
      for (const date of ['2026-06-10', '2026-12-25', '2027-03-01', 'garbled', undefined]) {
        const r = MEW({ language, priceHistory: [rawEntry({ source, date })] });
        assert.equal(ctx.kjrIsStaleEstimate(r), true, JSON.stringify([source, language, date]));
      }
    }
  }
  assert.deepEqual(plain(ctx.effectiveMarketInfo(MEW())), { value: 636, isEstimate: true, stale: true });
  assert.ok(Number.isNaN(ctx.kjrLiveMarketPrice(MEW())));
});

test('slab-raw: the stored price is compared with the entry\'s price and its ppt, within S$1.01', async () => {
  const { ctx } = await setup();
  const at = (marketPrice, e) => ctx.kjrIsStaleEstimate(MEW({ marketPrice, priceHistory: [rawEntry(e)] }));
  assert.equal(at('133'), true);
  assert.equal(at(133.012512), true);
  assert.equal(at('134'), true, 'S$0.99 away');
  assert.equal(at('135'), false, 'the owner typed it in the edit form');
  assert.equal(at('99', { source: 'PPT', ppt: 99 }), true, 'the USD figure counts as the writer too');
  assert.equal(at('5000', { price: undefined }), true, 'an entry with neither number is taken as the writer');
  assert.equal(at(''), false);
  assert.equal(at('0'), false);
  assert.equal(at('abc'), false);
});

test('slab-raw: a graded label, a manual entry, a typed price, no history and an unknown source are not stale', async () => {
  const { ctx } = await setup();
  const last = (e, o) => ctx.kjrIsStaleEstimate(MEW(Object.assign({ priceHistory: [rawEntry(e)] }, o)));
  for (const source of ['PPT (TAG 10)', 'PPT (PSA 8)', 'PPT (Japanese)', 'manual', 'PriceCharting', '', null, undefined]) {
    assert.equal(last({ source }), false, JSON.stringify(source));
  }
  assert.equal(last({ source: 'PPT (TAG 10)', unit: undefined, ppt: 133 }), false, 'the legacy shape with a graded label');
  assert.equal(last({ source: 'PPT (TAG 10)', unit: 'USD', ppt: 133 }), false);
  assert.equal(last({ source: undefined, unit: undefined, ppt: 133 }), false, 'a ppt key with no source is not a plain label');
  assert.equal(ctx.kjrIsStaleEstimate(MEW({ marketPrice: '900' })), false, 'a typed price with no history entry');
  for (const priceHistory of [[], undefined, null, 'x', [null], [42]]) {
    assert.equal(ctx.kjrIsStaleEstimate(MEW({ priceHistory })), false, JSON.stringify(priceHistory));
  }
  assert.equal(ctx.kjrIsStaleEstimate(MEW({ priceHistory: [rawEntry(), { date: '2026-12-22', price: 133, source: 'manual' }] })), false, 'only the latest entry counts');
});

test('slab-raw: every way of writing a grade makes a slab, and a row with no grade at all keeps the singles rule', async () => {
  const { ctx } = await setup();
  const shapes = [
    { grader: '', grade: 'TAG 10' }, { grader: 'TAG 10', grade: '' }, { grader: 'TAG', grade: '10' }, { grader: 'TAG', grade: '10 PRISTINE' },
    { grader: '', grade: 'TAG 10 Pristine' }, { grader: 'psa10', grade: '' }, { grader: 'PSA', grade: '' },
  ];
  for (const s of shapes) assert.equal(ctx.kjrIsStaleEstimate(MEW(s)), true, JSON.stringify(s));
  assert.equal(ctx.kjrIsStaleEstimate(MEW({ grader: '', grade: '' })), false, 'an English row with no grade is no slab');
});

test('slab-raw: a graded entry arriving after the raw one clears it', async () => {
  const { ctx } = await setup();
  const r = MEW({ marketPrice: '1064', priceHistory: [rawEntry(), graded()] });
  assert.equal(ctx.kjrIsStaleEstimate(r), false);
  assert.deepEqual(plain(ctx.effectiveMarketInfo(r)), { value: 1064, isEstimate: false });
});

test('slab-raw: the singles rule is what it was', async () => {
  const { ctx } = await setup();
  const at = (language, e) => ctx.kjrIsStaleEstimate(single({ language, marketPrice: '40', priceHistory: [Object.assign({ date: '2026-06-10', price: 40, unit: 'USD', source: 'PPT' }, e)] }));
  assert.equal(at('JP'), true);
  assert.equal(at('JP', { date: '2026-07-09' }), false, 'a single keeps its date cut-off');
  assert.equal(at('EN'), false, 'an English single is never stale');
  assert.equal(at('', { date: '2026-01-01' }), false);
  for (const source of ['TCGdex (Cardmarket)', 'TCGdex (TCGplayer)']) {
    assert.equal(at('JP', { source }), false, 'TCGdex on a single is its own price');
    assert.equal(at('EN', { source }), false);
  }
  assert.equal(at('JP', { source: 'x', unit: undefined, ppt: 40 }), true, 'the legacy shape');
});

// ── every screen agrees ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('slab-raw: the live example counts as S$636 with zero gain on the Overview, the movers, the exposure card and the breakdown', async () => {
  const app = await setup([MEW()]);
  const { ctx, document } = app;
  const stats = ctx.computeDashboardStats();
  assert.equal(stats.totalMktValue, 636);
  assert.equal(stats.unrealisedPL, 0);
  ctx.renderDashboard();
  assert.match(document.getElementById('dash-hero').innerHTML, /class="ov-hero-value">S\$636</);
  assert.match(document.getElementById('dash-sub').title, /0% priced \(0\/1\)/);
  assert.equal(plain(ctx.kjrOverviewMovers()).list.length, 0, 'no loss of 79% from a raw price');
  assert.deepEqual(plain(ctx.kjrOverviewTop(5)).map((r) => r.value), [636]);
  const slabs = plain(ctx.kjrOvExposureStats()).buckets.find((b) => b.key === 'slabs');
  assert.deepEqual([slabs.market, slabs.priced, slabs.estimated], [636, 0, 636]);
  ctx.showMarketValueBreakdown();
  const html = document.body._lastInsertedHTML;
  assert.match(html, /cost basis \(raw card price not counted\)/);
  assert.match(html, /<strong>S\$636<\/strong>/);
  assert.doesNotMatch(html, /S\$133\b/);
});

// ── the AI Analyst: a price the app does not count is null, never 0 (which read as a total loss) ──────────────────────────────────

// input order puts the rows with no counted price first, so the ROI sort has to move them
function analystRows() {
  const slabs = [
    MEW(),
    MEW({ id: 'un', name: 'Unpriced Slab', marketPrice: '', costPrice: 300, priceHistory: [] }),
    MEW({ id: 'dn', name: 'Down Slab', marketPrice: '50', costPrice: 100, priceHistory: [graded({ price: 50 })] }),
    MEW({ id: 'up', name: 'Up Slab', marketPrice: '1064', costPrice: 100, priceHistory: [graded()] }),
  ];
  const singles = [
    single({ id: 'st', name: 'Stale Single', costPrice: 2, marketPrice: '645', priceHistory: [{ ppt: 500.99, date: '2026-06-10', price: 644.63, source: 'PPT' }] }),
    single({ id: 'no', name: 'Unpriced Single', costPrice: 8, marketPrice: '' }),
    single({ id: 'ok', name: 'Priced Single', costPrice: 10, marketPrice: '40', qty: 2 }),
    single({ id: 'free', name: 'Priced No Cost', costPrice: '', marketPrice: '25' }),
  ];
  return { slabs, singles };
}
const money = (rows, name) => { const r = rows.find((x) => x.name === name); return [r.cost_sgd, r.market_sgd, r.unrealised_pnl_sgd, r.roi_on_cost_pct]; };

test('slab-raw: the analyst gets null market, gain and ROI for a stale or unpriced slab or single', async () => {
  const rows = analystRows();
  const { ctx } = await setup(rows.slabs, rows.singles);
  const snap = plain(ctx._buildAnalystSnapshot());
  assert.deepEqual(money(snap.slabs, 'Mew ex 53'), [636, null, null, null], 'stale slab');
  assert.deepEqual(money(snap.slabs, 'Unpriced Slab'), [300, null, null, null]);
  assert.deepEqual(money(snap.singles, 'Stale Single'), [2, null, null, null]);
  assert.deepEqual(money(snap.singles, 'Unpriced Single'), [8, null, null, null]);
});

test('slab-raw: the analyst still gets a priced row\'s figures as they were', async () => {
  const rows = analystRows();
  const { ctx } = await setup(rows.slabs, rows.singles);
  const snap = plain(ctx._buildAnalystSnapshot());
  assert.deepEqual(money(snap.slabs, 'Up Slab'), [100, 1064, 964, 964]);
  assert.deepEqual(money(snap.slabs, 'Down Slab'), [100, 50, -50, -50], 'a real loss is still a loss');
  assert.deepEqual(money(snap.singles, 'Priced Single'), [10, 40, 30, 300]);
  assert.deepEqual(money(snap.singles, 'Priced No Cost'), [0, 25, 25, null], 'no cost, no ROI, as before');
});

test('slab-raw: the analyst\'s slabs with no ROI sort last, and its totals still count them at cost', async () => {
  const rows = analystRows();
  const { ctx } = await setup(rows.slabs, rows.singles);
  const snap = plain(ctx._buildAnalystSnapshot());
  assert.deepEqual(snap.slabs.map((r) => [r.name, r.roi_on_cost_pct]), [['Up Slab', 964], ['Down Slab', -50], ['Mew ex 53', null], ['Unpriced Slab', null]]);
  assert.deepEqual(snap.singles.map((r) => r.name), ['Priced Single', 'Priced No Cost', 'Unpriced Single', 'Stale Single'], 'still by the value the app counts');
  assert.deepEqual([snap.totals.cost_slabs_sgd, snap.totals.market_slabs_sgd], [1136, 636 + 300 + 50 + 1064]);
  assert.deepEqual([snap.totals.cost_singles_sgd, snap.totals.market_singles_sgd], [30, 2 + 8 + 80 + 25]);
});

test('slab-raw: the glossary and the prompt tell the analyst what null means on any held row', async () => {
  const { ctx, document } = await setup([MEW()]);
  const said = /single, slab or sealed.*unpriced.*never as a loss and never as equal to cost/;
  assert.match(ctx._buildAnalystSnapshot()._meta.glossary.market_sgd_null, said);
  let prompt = '';
  ctx._resolveAIProvider = () => 'gemini';
  ctx.showAiTyping = () => {};
  ctx.hideAiTyping = () => {};
  ctx.appendAiMessage = () => {};
  ctx.callAI = async (p) => { prompt = p; return 'ok'; };
  document.getElementById('ai-chat-input').value = 'best ROI?';
  await ctx.sendAiAnalyst();
  const rules = prompt.split('PORTFOLIO DATA')[0];
  assert.match(rules, /market_sgd:null on a held item \(single, slab or sealed\).*unpriced.*never as a loss and never as equal to cost/);
  assert.match(rules, /"Highest ROI".*leaving out rows where it is null/);
});

test('slab-raw: the Slabs table shows the cost as an estimate with the reason, rings no alert and is not found by a market filter', async () => {
  const stale = MEW({ priceAlert: '100' });
  const real = MEW({ id: 'g', name: 'Graded', marketPrice: '1064', priceAlert: '100', priceHistory: [graded()] });
  const app = await setup([stale, real]);
  const { ctx, document } = app;
  ctx.renderSlabs();
  assert.match(app.mktCell('mew'), /title="Estimated from cost price, the stored price is a raw card price that is not counted"/);
  assert.match(app.mktCell('mew'), /value="~\$636"/);
  assert.doesNotMatch(app.rowHtml('mew'), /🔔/, 'S$133 is over the S$100 target, but it is not counted');
  assert.match(app.rowHtml('g'), /🔔/, 'control');
  for (const [filter, found] of [['133', false], ['<200', false], ['>100', false]]) {
    document.getElementById('slbf-mkt').value = filter;
    ctx.renderSlabs();
    assert.equal(app.body().includes('data-id="mew"'), found, filter);
  }
  assert.ok(app.body().includes('data-id="g"'), 'the graded price is still found by >100');
});

test('slab-raw: with no cost the empty cell says why, in any language', async () => {
  const why = 'The stored price is a raw card price that is not counted';
  const app = await setup([MEW({ costPrice: '' }), MEW({ id: 'jp', language: 'JP', costPrice: '' })]);
  const { ctx } = app;
  ctx.renderSlabs();
  for (const id of ['mew', 'jp']) {
    assert.equal(ctx._mktEmptyCellTitle(app.slab(id)), why);
    assert.match(app.mktCell(id), new RegExp('title="' + why + '"'));
    assert.match(app.mktCell(id), /value=""/);
    assert.equal(ctx.effectiveMarketInfo(app.slab(id)).value, 0);
  }
});

test('slab-raw: a Slabs row with no grade keeps the singles wording', async () => {
  const row = MEW({ grader: '', grade: '', language: 'JP', priceHistory: [{ date: '2026-06-10', price: 133, unit: 'USD', source: 'PPT' }] });
  const app = await setup([row]);
  app.ctx.renderSlabs();
  assert.match(app.mktCell('mew'), /an old PokemonPriceTracker match that is not counted/);
  assert.equal(app.ctx.kjrInspectPriceLine('slabs', app.slab('mew'), Date.now()), 'Old PokemonPriceTracker match, counted at cost until it is priced again');
});

test('slab-raw: the inspector and the grid tile count the cost and say why', async () => {
  const app = await setup([MEW()]);
  const { ctx } = app;
  const r = app.slab('mew');
  assert.equal(ctx.kjrInspectPriceLine('slabs', r, Date.now()), 'Raw card price, counted at cost until a graded price is found');
  const panel = ctx.kjrInspectHtml('slabs', r, {});
  assert.match(panel, /class="kjr-insp-vnum">~S\$636</);
  assert.match(panel, /Estimate, using cost/);
  assert.doesNotMatch(panel, /class="kjr-insp-gain/, 'no gain or loss');
  assert.match(ctx.kjrTileHtml(r, 'slabs', false), /~S\$636/);
});

test('slab-raw: the Health Check reads the counted price, so an uncounted one is no 50x finding', async () => {
  const wild = MEW({ costPrice: 1, marketPrice: '133' });
  const real = MEW({ id: 'g', name: 'Graded', costPrice: 1, marketPrice: '1064', priceHistory: [graded()] });
  const { ctx } = await setup([wild, real]);
  let found = null;
  ctx._renderHealthResults = (f) => { found = f; };
  ctx.runHealthCheck();
  const absurd = plain(found).find((f) => /50×/.test(f.title || f.msg || f.message || JSON.stringify(f)));
  assert.ok(absurd, 'the graded one is still listed');
  assert.match(JSON.stringify(absurd), /Graded/);
  assert.doesNotMatch(JSON.stringify(absurd), /Mew ex 53/);
});

test('slab-raw: reading writes nothing, rows and history are as they were and nothing is dirty', async () => {
  const app = await setup([MEW({ priceAlert: '100' }), MEW({ id: 'nc', costPrice: '' })]);
  const { ctx } = app;
  const before = JSON.stringify(ctx.DB.slabs);
  const calls = [];
  const realSave = ctx.saveData, realMark = ctx.markDirty;
  ctx.saveData = (...a) => { calls.push('save'); return realSave.apply(ctx, a); };
  ctx.markDirty = (...a) => { calls.push('dirty'); return realMark.apply(ctx, a); };
  ctx.computeDashboardStats(); ctx.kjrOvExposureStats(); ctx.kjrOverviewTop(5); ctx.kjrOverviewMovers(); ctx._buildAnalystSnapshot();
  ctx.renderDashboard(); ctx.renderSlabs(); ctx.showMarketValueBreakdown();
  ctx.kjrInspectHtml('slabs', app.slab('mew'), {});
  ctx._renderHealthResults = () => {};
  ctx.runHealthCheck();
  ctx.saveData = realSave; ctx.markDirty = realMark;
  assert.deepEqual(plain(ctx.DB.slabs), JSON.parse(before));
  assert.deepEqual(calls, []);
  assert.deepEqual([...ctx._dirty.slabs], []);
});

test('slab-raw: the export and the edit form still show the stored price, it is data', async () => {
  const app = await setup([MEW()]);
  const { ctx, document } = app;
  let csv = '';
  ctx.dl = (name, content) => { csv = content; };
  ctx.exportCSV('slabs');
  assert.match(csv, /,133,/);
  ctx.openEditSlab('mew');
  assert.equal(String(document.getElementById('msl-market').value), '133');
});

// ── getting a real price back ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('slab-raw: a refresh that finds a graded price 8x the raw one writes it, the price guard does not hold it', async () => {
  const app = await setup([MEW()]);
  const { ctx } = app;
  app.fetchMock.route('frankfurter.dev', { ok: true, json: [{ quote: 'SGD', rate: 1 }] });
  app.fetchMock.route('/ppt/cards', () => jsonResponse({
    data: [{ id: 'pk-53', name: 'Mew ex', cardNumber: '53/165', prices: { market: 133 }, ebay: { salesByGrade: { tag10: { smartMarketPrice: { price: 1064 } } } } }],
    metadata: { apiCallsConsumed: { total: 6 } },
  }));
  await ctx.refreshPrice('mew', 'slabs');
  const r = app.slab('mew');
  assert.equal(r.marketPrice, '1064');
  assert.equal(r.priceHold, undefined, 'not held: there is no counted last price to be 5x of');
  assert.equal(r.priceHistory.length, 2);
  assert.equal(r.priceHistory[1].source, 'PPT (TAG 10)');
  assert.equal(ctx.kjrIsStaleEstimate(r), false);
  assert.equal(ctx.effectiveMarketInfo(r).value, 1064);
});

test('slab-raw: a graded price equal to the stored raw one still writes its entry, so the flag clears', async () => {
  const { ctx } = await setup([MEW()]);
  ctx.applyPriceToGroup('mew', 'slabs', [], 133, 'USD', 'PPT (TAG 10)', 'medium', null);
  const r = ctx.DB.slabs[0];
  assert.equal(r.priceHistory.length, 2);
  assert.equal(ctx.kjrIsStaleEstimate(r), false);
});

test('slab-raw: a different price typed into the inline Market cell counts at once', async () => {
  const app = await setup([MEW()]);
  const { ctx } = app;
  ctx.updateField('slabs', 'mew', 'marketPrice', '900');
  assert.equal(ctx.kjrIsStaleEstimate(app.slab('mew')), false);
  assert.equal(ctx.effectiveMarketInfo(app.slab('mew')).value, 900);
});
