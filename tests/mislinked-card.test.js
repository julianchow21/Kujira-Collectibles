'use strict';
// v4.20, PKMN-98. TCGdex's top-level TCGplayer price for svp-173 is product 610757, "Eevee - 173 (Pokemon Center Exclusive)", so an ordinary
// Eevee 173 took the Pokemon Center price. The ordinary card is product 610758, listed under variants_detailed (TCGdex's pokemon-center stamp
// is on that one, the wrong way round). The card is priced by product id or not at all, and a wrong price already stored counts at cost.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./harness.js');

const ORDINARY_USD = 7.67, CENTRE_USD = 58.19, RATE = 1.35;
// the parts of the live answer of 02/01/2027 that pricing reads
const block = (productId, marketPrice) => ({ unit: 'USD', holofoil: { productId, marketPrice } });
const cardmarket = (idProduct, avg) => ({ unit: 'EUR', idProduct, avg });
const SVP173 = (o) => Object.assign({
  id: 'svp-173', name: 'Eevee', localId: '173',
  variants_detailed: [
    { type: 'holo', pricing: { cardmarket: cardmarket(805370, 14.35), tcgplayer: block(610757, CENTRE_USD) } },
    { type: 'holo', stamp: ['pokemon-center'], pricing: { cardmarket: cardmarket(806407, 88.19), tcgplayer: block(610758, ORDINARY_USD) } },
  ],
  pricing: { cardmarket: cardmarket(805370, 14.35), tcgplayer: block(610757, CENTRE_USD) },
}, o);
const noOrdinary = () => SVP173({ variants_detailed: [SVP173().variants_detailed[0]] });

const row = (o) => Object.assign({
  id: 'e1', name: 'Eevee 173', set: '', type: 'raw', language: 'EN', qty: 1, costPrice: 9, marketPrice: '', listPrice: '',
  status: 'Available', tcgdexId: 'svp-173', notes: '', priceAlert: '', priceHistory: [],
}, o);
// what v4.19 and earlier stored: the Pokemon Center price in S$, under the plain TCGplayer label
const wrong = (o) => Object.assign({ date: '2026-12-28', price: 71.366527, unit: 'USD', source: 'TCGdex (TCGplayer)', confidence: 'high' }, o);
const wrongRow = (o) => row(Object.assign({ marketPrice: '71', priceHistory: [wrong()] }, o));

async function setup(singles, card) {
  const app = await loadApp({ seed: { singles: singles || [] } });
  app.toasts = [];
  app.ctx.toast = (m) => app.toasts.push(String(m));
  app.ctx.toastError = (m) => app.toasts.push('ERR ' + String(m));
  app.fetchMock.calls.length = 0;
  app.fetchMock.route('frankfurter.dev', { ok: true, json: [{ quote: 'SGD', rate: RATE }] });
  app.fetchMock.route('/cards/svp-173', { ok: true, json: card || SVP173() });
  app.row = (id) => app.ctx.DB.singles.find((r) => r.id === id);
  app.body = () => app.document.getElementById('singles-body').innerHTML;
  app.mktCell = (id) => {
    const tr = app.body().split('<tr ').find((c) => c.includes('data-id="' + id + '"')) || '';
    return (tr.match(/<td data-col-key="marketPrice"[^>]*>[\s\S]*?<\/td>/) || [''])[0];
  };
  app.price = (name, extra) => app.ctx.fetchPriceFromTcgdex(Object.assign({ name, language: 'EN', tcgdexId: 'svp-173' }, extra));
  return app;
}

// ── the lookup ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('mislinked: an ordinary Eevee 173, raw or sealed, takes product 610758', async () => {
  const app = await setup();
  for (const name of ['Eevee 173', 'Eevee 173 (Sealed)', 'eevee 173 sealed', 'Eevee 173 RH']) {
    const res = await app.price(name);
    assert.equal(res.priceUsd, ORDINARY_USD, name);
    assert.equal(res.source, 'TCGdex (TCGplayer #610758)', name);
  }
});

test('mislinked: a Pokemon Centre row keeps product 610757, however it is spelled', async () => {
  const app = await setup();
  const names = ['Eevee 173 (Pokemon Centre)', 'Eevee 173 (Pokemon Center)', 'Eevee 173 (Pokémon Centre) (Sealed)', 'Eevee 173 (POKÉMON CENTER)',
    'eevee 173 pokemon centre', 'Eevee 173 (Poke\u0301mon Center)', 'Eevee 173 PokemonCenter', 'Eevee 173 (Pokemon-Center Exclusive)'];
  for (const name of names) {
    const res = await app.price(name);
    assert.equal(res.priceUsd, CENTRE_USD, name);
    assert.equal(res.source, 'TCGdex (TCGplayer #610757)', name);
  }
});

test('mislinked: the product id decides, not the order of the printings or the top-level block', async () => {
  const card = SVP173();
  card.variants_detailed.reverse();
  card.pricing.tcgplayer = block(610758, ORDINARY_USD); // TCGdex relinks the card one day
  const app = await setup([], card);
  assert.equal((await app.price('Eevee 173')).priceUsd, ORDINARY_USD);
  assert.equal((await app.price('Eevee 173 (Pokemon Centre)')).priceUsd, CENTRE_USD);
});

test('mislinked: no price for the wanted product is no price at all, never the other printing or Cardmarket', async () => {
  for (const card of [noOrdinary(), SVP173({ variants_detailed: undefined }), SVP173({ variants_detailed: [null, {}, { pricing: { tcgplayer: null } }] })]) {
    const app = await setup([], card);
    const res = await app.price('Eevee 173');
    assert.ok(res.error, JSON.stringify(res));
    assert.equal(res.priceUsd, undefined);
    assert.equal(res.priceEur, undefined);
    assert.ok(!res.transient, 'an answer, not a network failure');
  }
});

test('mislinked: a hand lookup does not fall back to a PPT name search', async () => {
  const app = await setup([], noOrdinary());
  app.fetchMock.resolve({ id: 'svp-173' });
  app.fetchMock.route('/ppt/cards', { ok: true, json: { data: [{ name: 'Eevee', number: '173', prices: { market: CENTRE_USD } }] } });
  const res = await app.ctx.fetchMarketPrice({ name: 'Eevee 173', language: 'EN' });
  assert.equal(res.maxSgd, null);
  assert.ok(!app.fetchMock.calls.some((c) => c.url.includes('/ppt/cards')));
});

test('mislinked: a Refresh with no ordinary price writes nothing, and a typed price then counts', async () => {
  const app = await setup([row()], noOrdinary());
  await app.ctx.refreshPrice('e1', 'singles');
  assert.equal(app.row('e1').marketPrice, '');
  assert.equal(app.row('e1').priceHistory.length, 0);
  assert.equal(app.ctx._mktEmptyCellTitle(app.row('e1')), 'No price found for this printing, type one by hand');
  assert.deepEqual(plain(app.ctx.effectiveMarketInfo(app.row('e1'))), { value: 9, isEstimate: true });
  app.ctx.updateField('singles', 'e1', 'marketPrice', '12');
  assert.equal(app.ctx.kjrLiveMarketPrice(app.row('e1')), 12);
});

// ── prices already stored ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('mislinked: a stored Pokemon Center price on an ordinary row counts at cost, and nothing is rewritten', async () => {
  const app = await setup([
    wrongRow(), wrongRow({ id: 'e2', name: 'Eevee 173 (Sealed)', type: 'sealed', costPrice: 11 }),
    wrongRow({ id: 'pc', name: 'Eevee 173 (Pokemon Centre)', costPrice: 68 }),
  ]);
  const before = JSON.stringify(app.ctx.DB.singles);
  for (const [id, cost] of [['e1', 9], ['e2', 11]]) {
    assert.deepEqual(plain(app.ctx.effectiveMarketInfo(app.row(id))), { value: cost, isEstimate: true, stale: true }, id);
    assert.ok(Number.isNaN(app.ctx.kjrLiveMarketPrice(app.row(id))), id);
  }
  assert.deepEqual(plain(app.ctx.effectiveMarketInfo(app.row('pc'))), { value: 71, isEstimate: false });
  app.ctx.renderSingles();
  assert.match(app.mktCell('e1'), /title="Estimated from cost price, the stored price is a Pokémon Center price that is not counted"/);
  assert.match(app.mktCell('e1'), /value="~\$9"/);
  assert.match(app.mktCell('pc'), /value="\$71"/);
  assert.equal(app.ctx.kjrInspectPriceLine('singles', app.row('e1')), 'Pokémon Center price, counted at cost until this printing is priced');
  assert.equal(JSON.stringify(app.ctx.DB.singles), before);
});

test('mislinked: the stored price on a slab with no grader, and a lower one written before v4.20, count at cost too', async () => {
  const app = await setup();
  assert.equal(app.ctx.kjrIsStaleEstimate(wrongRow({ type: 'slab', grader: '', grade: '' })), true);
  assert.equal(app.ctx.kjrIsStaleEstimate(wrongRow({ marketPrice: '28', priceHistory: [wrong({ date: '2026-07-20', price: 28.1 })] })), true);
});

test('mislinked: an owner-typed price counts, with or without a history entry, and so does Cardmarket', async () => {
  const app = await setup();
  const live = (o) => app.ctx.kjrLiveMarketPrice(wrongRow(o));
  assert.equal(live({ marketPrice: 11 }), 11, 'typed in the edit form, no history entry');
  assert.equal(live({ marketPrice: '71', priceHistory: [wrong(), { date: '2026-12-29', price: 71, source: 'manual' }] }), 71, 'typed in the cell');
  assert.equal(live({ marketPrice: '21', priceHistory: [wrong({ price: 20.9, unit: 'EUR', source: 'TCGdex (Cardmarket)' })] }), 21);
});

test('mislinked: a Refresh replaces the wrong price with the ordinary one, which counts', async () => {
  const app = await setup([wrongRow()]);
  await app.ctx.refreshPrice('e1', 'singles');
  const r = app.row('e1');
  assert.equal(r.marketPrice, (ORDINARY_USD * RATE).toFixed(0));
  assert.equal(r.priceHistory.at(-1).source, 'TCGdex (TCGplayer #610758)');
  assert.equal(app.ctx.kjrIsStaleEstimate(r), false);
  assert.equal(app.ctx.kjrLiveMarketPrice(r), 10);
  assert.equal(app.ctx.kjrInspectSourceText(r.priceHistory.at(-1).source), 'TCGplayer market via TCGdex');
});

test('mislinked: a price stored for the Pokemon Centre row counts at cost once the name is the ordinary one', async () => {
  const app = await setup();
  const centre = wrong({ source: 'TCGdex (TCGplayer #610757)' });
  assert.equal(app.ctx.kjrIsStaleEstimate(wrongRow({ priceHistory: [centre] })), true);
  assert.equal(app.ctx.kjrIsStaleEstimate(wrongRow({ name: 'Eevee 173 (Pokemon Centre)', priceHistory: [centre] })), false);
});

// ── every other card ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('mislinked: an unrelated card takes the top-level price and keeps its stored one', async () => {
  const app = await setup();
  app.fetchMock.route('/cards/sv3-199', { ok: true, json: { variants_detailed: [{ pricing: { tcgplayer: block(610758, 1) } }], pricing: { tcgplayer: block(1, 45) } } });
  const res = await app.price('Pikachu 25', { tcgdexId: 'sv3-199' });
  assert.equal(res.priceUsd, 45);
  assert.equal(res.source, 'TCGdex (TCGplayer)');
  assert.equal(app.ctx.kjrLiveMarketPrice(wrongRow({ name: 'Pikachu 25', tcgdexId: 'sv3-199' })), 71);
  assert.equal(app.ctx.kjrLiveMarketPrice(wrongRow({ tcgdexId: '' })), 71, 'with no card id there is no evidence');
});
