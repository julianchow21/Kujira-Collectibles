'use strict';
// v4.4: card art for English singles. Until now an English single with no tcgdexId waited for the price lane to give it one, and a Japanese
// one was the only raw single with an art-only lookup. The same lookup (resolveTcgdexId opts.art, the Worker's GET /resolve with &art=1)
// now serves English rows, a sealed promo that carries a card number ("Eevee 173 (Sealed)") is a card like any other, and a bulk lot
// ("Energy cards holo (11)") is never sent off to be matched (kjrIsLotRow). This file pins the state rule, the lot rule and what kjrImgRun
// does for an English row (a hit is written once with markDirty, a definitive miss is a 7-day miss, "could not tell" is neither, the row
// changing under a lookup). The background backfill that queues these lookups is in art-backfill.test.js.
// fetch is stubbed (tests/harness.js createFetchMock), nothing here reaches a real API. The answers are the live ones of 14/12/2026:
// "Eevee 173 (Sealed)" is svp-173, "Charmander 44" is svp-044, "Flareon ex RC28" is g1-RC28, and "Gyarados 21" is ambiguous ({ id: null }).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeSeed, jsonResponse, plain } = require('./harness.js');

const LOTS = ['Energy cards holo (11)', 'Random 25th anniversary stuff from 1 collectibles (55 cards)', 'Eevee set (10 cards)'];
const CARDS = ['Eevee 173 (Sealed)', 'Eevee 173 (Sealed) ID', 'Charmander 44', 'Cleffa 20 (25th Anniversary)', 'Zapdos 42 RH', 'Pikachu 208/S-P', 'Ninetales 15 RH', 'Mew ex 53 (Sealed)'];
const LIVE = {
  'Eevee 173 (Sealed)': { id: 'svp-173', name: 'Eevee' },
  'Charmander 44': { id: 'svp-044', name: 'Charmander' },
  'Flareon ex RC28': { id: 'g1-RC28', name: 'Flareon ex' },
  'Gyarados 21': { id: null },
};
const IMG = (id) => 'https://assets.tcgdex.net/en/sv/svp/' + id;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
const eng = (o) => Object.assign({}, makeSeed().singles[0], { id: 'e1', name: 'Eevee 173 (Sealed)', set: '', language: 'EN', type: 'sealed', tcgdexId: '', marketPrice: 12, costPrice: 4 }, o);
const slab = (o) => Object.assign({
  id: 'p1', name: 'Umbreon VMAX 215/203', grader: 'PSA', grade: '10', certNo: '12345678', rank: '', language: 'EN', costPrice: 90, marketPrice: 140,
  listPrice: '', dateListed: '3 Jul 2026', status: 'Available', notes: '', priceAlert: '', _updatedAt: new Date().toISOString(),
}, o);

// the queue's only timer is its gap, run just that one (never timers.flush(), it would fire the app's own)
async function drain(app) {
  for (let n = 0; n < 12; n++) {
    await app.settle(20);
    const id = app.ctx._kjrImgQ.timer;
    if (!id) break;
    app.ctx._kjrImgQ.lastStart -= 1000;
    app.timers.invoke(id);
  }
  await app.settle(20);
}

// loadApp + the two routes an English lookup uses. Both are functions, so a test can change what they answer.
async function setup(singles, extra) {
  const o = Object.assign({ slabs: [] }, extra || {});
  const app = await loadApp({ seed: makeSeed({ singles, slabs: o.slabs }) });
  app.fetchMock.calls.length = 0;
  app.route = {
    resolve: (q) => jsonResponse(LIVE[q.name] || { id: null }),
    detail: (url) => { const id = decodeURIComponent(String(url).split('/en/cards/')[1] || ''); return jsonResponse({ id, image: IMG(id) }); },
  };
  app.fetchMock.resolve((q, u, f) => app.route.resolve(q, u, f));
  app.fetchMock.route('/en/cards/', (u, f) => app.route.detail(u, f));
  app.urls = () => app.fetchMock.calls.map((c) => decodeURIComponent(c.url));
  app.single = (id) => app.ctx.DB.singles.find((r) => r.id === id);
  app.marks = [];
  app.saves = { n: 0 };
  const realMark = app.ctx.markDirty, realSave = app.ctx.saveData;
  app.ctx.markDirty = (...a) => { app.marks.push(a); return realMark.apply(app.ctx, a); };
  app.ctx.saveData = (...a) => { app.saves.n++; return realSave.apply(app.ctx, a); };
  app.run = async (job) => { const queued = app.ctx.kjrQueueCardImage(job); await drain(app); return queued; };
  app.runSingle = (id) => app.run({ key: 'single:' + id, single: id, lang: 'en' });
  app.links = () => JSON.parse(app.localStorage.getItem('kjr_slab_card_ids') || '{}');
  return app;
}

// ── the lot rule ────────────────────────────────────────────────────────────────────────────────────
test('art-english: kjrIsLotRow reads the three real lot names as lots and the eight real card names as cards', async () => {
  const { ctx } = await loadApp();
  for (const name of LOTS) assert.equal(ctx.kjrIsLotRow({ name }), true, 'lot: ' + name);
  for (const name of CARDS) assert.equal(ctx.kjrIsLotRow({ name }), false, 'card: ' + name);
  // the same shapes in other words, and the edges of the rule
  for (const name of ['Bulk commons (200)', 'Trainer cards 50 cards', 'Mixed holos (1 card)', 'Pokemon lot (12 CARDS)', '  Energy cards holo (11)  ']) assert.equal(ctx.kjrIsLotRow({ name }), true, 'lot: ' + name);
  for (const name of ['Pikachu 25', 'Charizard 4 card', 'Eevee 173 (Sealed) (Pokemon Centre)', 'Pikachu (Sealed)', 'Mew ex 53 (Sealed) 1st Edition', '']) assert.equal(ctx.kjrIsLotRow({ name }), false, 'card: ' + name);
  // a blank or odd row is no lot, and never a throw
  for (const bad of [null, undefined, {}, { name: null }, { name: undefined }, { name: '' }, { name: 42 }, 'Energy cards holo (11)']) assert.equal(ctx.kjrIsLotRow(bad), false, String(bad));
});

test('art-english: a lot is no card, so its row has nothing to look up in either language, and a card number with a bracketed aside still does', async () => {
  const { ctx } = await loadApp();
  for (const language of ['EN', 'JP']) {
    LOTS.forEach((name, i) => {
      assert.deepEqual(plain(ctx.kjrArtState(eng({ id: 'l' + i, name, language, type: 'raw' }), 'singles')), { state: 'none' }, language + ': ' + name);
      assert.deepEqual(plain(ctx.kjrArtState(eng({ id: 'l' + i, name, language, type: 'sealed' }), 'singles')), { state: 'none' }, language + ' sealed: ' + name);
    });
  }
  CARDS.forEach((name, i) => {
    const st = ctx.kjrArtState(eng({ id: 'c' + i, name, type: 'raw' }), 'singles');
    assert.equal(st.state, 'need', name);
    assert.equal(st.key, 'single:c' + i, name);
    assert.equal(st.lang, 'en', name);
  });
  // a lot that was given an id by hand keeps its art: the rule only decides who is looked up
  assert.equal(ctx.kjrArtState(eng({ name: 'Energy cards holo (11)', tcgdexId: 'sv3-199' }), 'singles').state, 'need');
  ctx.kjrRememberCardImage('sv3-199', IMG('199'), 'en');
  assert.equal(ctx.kjrArtState(eng({ name: 'Energy cards holo (11)', tcgdexId: 'sv3-199' }), 'singles').state, 'hit');
  // slabs are left as they were (one graded card is never a lot), so the rule is not asked of them
  assert.equal(ctx.kjrArtState(slab({ id: 'p9', name: 'Eevee set (10 cards)' }), 'slabs').state, 'need');
});

// ── the state rule ──────────────────────────────────────────────────────────────────────────────────
test('art-english: an English single with a card number and no id needs a lookup, and so does a sealed promo with a number, whatever its type says', async () => {
  const { ctx } = await loadApp();
  const row = (o) => eng(Object.assign({ id: 'x1' }, o));
  assert.deepEqual(plain(ctx.kjrArtState(row({ type: 'raw', name: 'Charmander 44' }), 'singles')), { state: 'need', key: 'single:x1', single: 'x1', lang: 'en' });
  for (const name of ['Eevee 173 (Sealed)', 'Charmander 44 (Sealed)', 'Mew ex 53 (Sealed)', 'Zacian V SWSH76 (Sealed)']) {
    assert.deepEqual(plain(ctx.kjrArtState(row({ type: 'sealed', name }), 'singles')), { state: 'need', key: 'single:x1', single: 'x1', lang: 'en' }, name);
  }
  // a blank language is English, the price lane's own reading
  for (const language of ['EN', 'en', ' EN ', '', undefined, null]) assert.equal(ctx.kjrArtState(row({ language }), 'singles').state, 'need', JSON.stringify(language));
  // Japanese keeps its lookup, and a sealed Japanese promo with a number joins it
  assert.deepEqual(plain(ctx.kjrArtState(row({ language: 'JP', type: 'sealed', name: 'Charizard ex 006 (Sealed)' }), 'singles')), { state: 'need', key: 'single:x1', single: 'x1', lang: 'ja' });
});

test('art-english: the rest stay as they were, no number, another language, a custom card, a Dealer Desk row, a fresh miss, and a row that has an id keeps its own path', async () => {
  const { ctx } = await loadApp();
  // v4.4: a row whose language is not covered carries its code (langTag), every other none is the bare state
  const none = (o, why, langTag) => assert.deepEqual(plain(ctx.kjrArtState(eng(Object.assign({ id: 'x1' }, o)), 'singles')), langTag ? { state: 'none', langTag } : { state: 'none' }, why);
  none({ name: 'Umbreon Custom Card' }, 'no card number: nothing to resolve');
  none({ name: 'Eevee' }, 'no card number');
  none({ language: 'CN' }, 'Chinese is out of scope', 'CN');
  none({ language: 'KR' }, 'Korean: TCGdex has no catalogue for it, and an English id would be a guess', 'KR');
  none({ language: 'ID' }, 'Indonesian, the same', 'ID');
  none({ language: 'ENGLISH' }, 'only EN or blank is English, the price lane reads it the same way', 'ENGL');
  none({ customCard: true }, 'a custom card has no match by design');
  none({ dealerOwnerId: 'owner-1' }, 'Dealer Desk owns the writes to its rows');
  none({ id: null }, 'a row with no id has nothing to key a lookup on');
  // a fresh miss is the placeholder, an expired one asks again, and an edit that changes the signature asks again at once
  ctx.kjrSlabLinkSet('s:x1', 'Eevee 173 (Sealed)|en', null);
  none({}, 'a fresh miss for the same signature');
  assert.equal(ctx.kjrArtState(eng({ id: 'x1', set: 'SVP' }), 'singles').state, 'need', 'a new set is a new signature');
  assert.equal(ctx.kjrArtState(eng({ id: 'x1', name: 'Eevee 174 (Sealed)' }), 'singles').state, 'need', 'a new name is a new signature');
  const stored = JSON.parse(ctx.localStorage.getItem('kjr_slab_card_ids'));
  stored['s:x1'].miss = iso(8);
  ctx.localStorage.setItem('kjr_slab_card_ids', JSON.stringify(stored)); ctx._kjrSlabMem = null;
  assert.equal(ctx.kjrArtState(eng({ id: 'x1' }), 'singles').state, 'need', 'a miss older than a week expires');
  // an English single with an id keeps the path it always had: its image is the lookup, never a search
  const own = ctx.kjrArtState(eng({ id: 'x2', name: 'Umbreon VMAX 215/203', tcgdexId: 'swsh7-215' }), 'singles');
  assert.deepEqual(plain(own), { state: 'need', key: 'swsh7-215', tcg: 'swsh7-215', lang: 'en' });
  ctx.kjrRememberCardImage('swsh7-215', 'https://assets.tcgdex.net/en/swsh/swsh7/215', 'en');
  assert.equal(ctx.kjrArtState(eng({ id: 'x2', tcgdexId: 'swsh7-215' }), 'singles').state, 'hit');
});

test('art-english: the placeholder of an English single carries the row id and its own language, escaped, and the job read off it is the job the backfill builds', async () => {
  const hostile = 'x"><b>';
  const app = await setup([eng({ id: hostile }), eng({ id: 'e2', language: 'JP', name: 'Charizard ex 006' })]);
  const rows = app.ctx.DB.singles;
  const html = app.ctx.kjrThumbHtml(rows[0], 'singles');
  assert.match(html, /^<span class="kjr-art kjr-thumb kjr-art-ph" data-sz="t" data-need="1" data-ik="single:x&quot;&gt;&lt;b&gt;" data-lg="en" data-single="x&quot;&gt;&lt;b&gt;"><\/span>$/);
  assert.ok(!html.includes('<b>'), 'no raw tag from the id');
  // a slot read back from its attributes gives the job the backfill builds from the row's state, field for field
  const attrs = { 'data-need': '1', 'data-ik': 'single:e2', 'data-single': 'e2', 'data-lg': 'ja' };
  const slot = { getAttribute: (k) => (k in attrs ? attrs[k] : null) };
  assert.deepEqual(plain(app.ctx.kjrImgJobFromEl(slot)), plain(app.ctx.kjrArtJob(app.ctx.kjrArtState(rows[1], 'singles'))));
  assert.deepEqual(plain(app.ctx.kjrArtJob(app.ctx.kjrArtState(rows[1], 'singles'))), { key: 'single:e2', tcg: '', slab: '', single: 'e2', lang: 'ja' });
  assert.deepEqual(plain(app.ctx.kjrArtJob({ state: 'need', key: 'swsh7-215', tcg: 'swsh7-215', lang: 'en' })), { key: 'swsh7-215', tcg: 'swsh7-215', slab: '', single: '', lang: 'en' });
  assert.deepEqual(plain(app.ctx.kjrArtJob({ state: 'need', key: 'slab:p1', slab: 'p1', lang: 'en' })), { key: 'slab:p1', tcg: '', slab: 'p1', single: '', lang: 'en' });
  // rendering draws the placeholders and fetches nothing
  for (const mode of ['list', 'grid']) {
    app.localStorage.setItem('kjr_view_singles', mode);
    app.fetchMock.calls.length = 0;
    app.ctx.renderSingles();
    await app.settle();
    assert.equal(app.fetchMock.calls.length, 0, mode + ' render fired a fetch: ' + app.urls().join(', '));
  }
});

// ── what kjrImgRun does for an English row ──────────────────────────────────────────────────────────
test('art-english: "Eevee 173 (Sealed)" resolves to svp-173, the id is written once and marked dirty once, the image is fetched on /en/ and drawn', async () => {
  const app = await setup([eng({ set: 'SVP Black Star Promos' })]);
  const before = plain(app.single('e1'));
  assert.equal(await app.runSingle('e1'), true);
  const row = app.single('e1');
  assert.equal(row.tcgdexId, 'svp-173', 'the Worker\'s hit');
  assert.equal(row._tcgdexResolvedName, 'Eevee', 'the local "Resolved to" note the edit modal shows');
  assert.deepEqual(plain(app.marks), [['singles', 'e1']], 'markDirty once, for that row');
  assert.equal(app.saves.n, 1, 'saved once');
  assert.equal(app.ctx._dirty.singles.has('e1'), true, 'and it is in the dirty queue, so it syncs');
  for (const k of Object.keys(before)) if (k !== 'tcgdexId') assert.deepEqual(plain(row[k]), before[k], k + ' untouched (name, set, language, type and every price)');
  assert.deepEqual(Object.keys(row).filter((k) => !(k in before)).sort(), ['_tcgdexResolvedName'], 'the only new key besides the id is the local note');

  assert.deepEqual(plain(app.fetchMock.resolveCalls()), [{ name: 'Eevee 173 (Sealed)', lang: 'en', set: 'SVP Black Star Promos', art: true, num: '173' }], 'the row name, English, its set and the art flag');
  assert.deepEqual(app.urls().filter((u) => u.includes('api.tcgdex.net')), ['https://api.tcgdex.net/v2/en/cards/svp-173'], 'then the card itself, on /en/');
  assert.equal(app.fetchMock.calls.length, 2, 'two requests and nothing else, no price call');
  assert.equal(app.ctx.kjrCardImageBase('svp-173', 'en'), IMG('svp-173'), 'the image base is keyed bare for English');
  assert.deepEqual(plain(app.ctx.kjrArtState(row, 'singles')), { state: 'hit', base: IMG('svp-173'), key: 'svp-173' });
  // asking again does nothing: no lookup, no second write
  assert.equal(app.ctx.kjrQueueCardImage({ key: 'single:e1', single: 'e1', lang: 'en' }), false);
  await drain(app);
  assert.equal(app.marks.length, 1);
  assert.equal(app.fetchMock.calls.length, 2);
});

test('art-english: the other live answers, a numbered promo and a regional card, are written the same way, each for its own row', async () => {
  const app = await setup([eng({ id: 'e1', name: 'Charmander 44', type: 'raw' }), eng({ id: 'e2', name: 'Flareon ex RC28', type: 'raw' }), eng({ id: 'e3', name: 'Charmander 44', type: 'raw' })]);
  for (const id of ['e1', 'e2', 'e3']) await app.runSingle(id);
  assert.deepEqual(plain(app.ctx.DB.singles.map((r) => r.tcgdexId)), ['svp-044', 'g1-RC28', 'svp-044']);
  assert.deepEqual(plain(app.marks), [['singles', 'e1'], ['singles', 'e2'], ['singles', 'e3']], 'two identical rows are two dirty rows, each looked up for itself');
  assert.equal(app.urls().filter((u) => u.endsWith('/en/cards/svp-044')).length, 1, 'the second finds the image already on file');
});

test('art-english: an ambiguous card ("Gyarados 21") is a definitive miss, a 7-day miss under the row, nothing is written, and it is not asked again until the miss expires or the row changes', async () => {
  const app = await setup([eng({ id: 'g1', name: 'Gyarados 21', type: 'raw' })]);
  await app.runSingle('g1');
  assert.equal(app.single('g1').tcgdexId, '', 'never a guessed id');
  assert.equal(app.marks.length, 0);
  assert.equal(app.saves.n, 0);
  assert.equal(app.urls().filter((u) => u.includes('/cards/')).length, 0, 'no card is fetched');
  assert.deepEqual(plain(app.links()), { 's:g1': { miss: iso(0), n: 'Gyarados 21|en' } }, 'a 7-day miss, kept with the signature it was looked up for');
  assert.equal(app.ctx.kjrArtState(app.single('g1'), 'singles').state, 'none');
  const calls = app.fetchMock.calls.length;
  assert.equal(app.ctx.kjrQueueCardImage({ key: 'single:g1', single: 'g1', lang: 'en' }), false, 'not asked while the miss is fresh');
  assert.equal(app.fetchMock.calls.length, calls);
  app.single('g1').set = 'Jungle';
  assert.equal(app.ctx.kjrArtState(app.single('g1'), 'singles').state, 'need', 'an edit that changes the signature asks again');
  // 7 days is the whole of it
  const old = app.links(); old['s:g1'] = { miss: iso(6), n: 'Gyarados 21|en|set:Jungle' };
  app.localStorage.setItem('kjr_slab_card_ids', JSON.stringify(old)); app.ctx._kjrSlabMem = null;
  assert.equal(app.ctx.kjrArtState(app.single('g1'), 'singles').state, 'none', '6 days old is still fresh');
  old['s:g1'].miss = iso(8);
  app.localStorage.setItem('kjr_slab_card_ids', JSON.stringify(old)); app.ctx._kjrSlabMem = null;
  assert.equal(app.ctx.kjrArtState(app.single('g1'), 'singles').state, 'need', '8 days old has expired');
});

test('art-english: a Worker or TCGdex failure, "could not tell" and being offline are never a miss, they cool the row for a minute', async () => {
  for (const [label, fail] of [
    ['Worker HTTP 500', (app) => { app.route.resolve = () => jsonResponse({}, 500); }],
    ['Worker HTTP 404 (the route not deployed)', (app) => { app.route.resolve = () => jsonResponse({}, 404); }],
    ['fetch rejects', (app) => { app.route.resolve = () => { throw new TypeError('offline'); }; }],
    ['TCGdex 503 behind the Worker', (app) => { app.route.resolve = () => jsonResponse({ id: null, transient: true, why: 'net', status: 503 }); }],
  ]) {
    const app = await setup([eng()]);
    fail(app);
    await app.runSingle('e1');
    assert.equal(app.single('e1').tcgdexId, '', label);
    assert.equal(app.localStorage.getItem('kjr_slab_card_ids'), null, label + ': no miss recorded');
    assert.equal(app.ctx.kjrArtState(app.single('e1'), 'singles').state, 'need', label);
    assert.ok(app.ctx._kjrImgCool['single:e1'] > Date.now(), label + ': cooled down for a minute');
    assert.equal(app.ctx._kjrImgQ.fails, 1, label + ': counts toward the queue pause like any failed lookup');
    assert.equal(app.ctx.kjrQueueCardImage({ key: 'single:e1', single: 'e1', lang: 'en' }), false, label + ': not retried at once');
  }
  for (const why of ['map', 'sets']) {
    const app = await setup([eng()]);
    app.route.resolve = () => jsonResponse({ id: null, transient: true, why });
    await app.runSingle('e1');
    assert.equal(app.localStorage.getItem('kjr_slab_card_ids'), null, why);
    assert.equal(app.ctx._kjrImgQ.fails, 0, why + ': the Worker\'s own data failing does not pause the queue for everyone');
    assert.ok(app.ctx._kjrImgCool['single:e1'] > Date.now(), why);
  }
  const off = await setup([eng()]);
  off.ctx.navigator.onLine = false;
  await off.runSingle('e1');
  assert.equal(off.fetchMock.calls.length, 0, 'offline: nothing is requested');
  assert.equal(off.ctx.kjrArtState(off.single('e1'), 'singles').state, 'need');
  // recovered within the session: the cool-down ends and the row resolves
  const rec = await setup([eng()]);
  rec.route.resolve = () => jsonResponse({}, 503);
  await rec.runSingle('e1');
  delete rec.ctx._kjrImgCool['single:e1']; rec.ctx._kjrImgQ.fails = 0; rec.ctx._kjrImgQ.pauseUntil = 0;
  rec.route.resolve = (q) => jsonResponse(LIVE[q.name]);
  await rec.runSingle('e1');
  assert.equal(rec.single('e1').tcgdexId, 'svp-173');
});

test('art-english: a card page with no image, or a 404, keeps the id the search found and shows the placeholder', async () => {
  const app = await setup([eng()]);
  app.route.detail = () => jsonResponse({ id: 'svp-173' }); // no image field
  await app.runSingle('e1');
  assert.equal(app.single('e1').tcgdexId, 'svp-173', 'the id is right even if the image is not there');
  assert.equal(app.ctx.kjrCardImageMissed('svp-173', 'en'), true);
  assert.equal(app.ctx.kjrArtState(app.single('e1'), 'singles').state, 'none');
  const nf = await setup([eng()]);
  nf.route.detail = () => jsonResponse({}, 404);
  await nf.runSingle('e1');
  assert.equal(nf.ctx.kjrCardImageMissed('svp-173', 'en'), true);
});

// ── the row can change while a lookup waits or runs ─────────────────────────────────────────────────
test('art-english: a row edited, re-tagged, flagged custom or handed to Dealer Desk while its lookup ran is not written, and no miss is recorded for it', async () => {
  const cases = {
    'renamed': (app) => { app.single('e1').name = 'Eevee 174 (Sealed)'; },
    'made a lot': (app) => { app.single('e1').name = 'Eevee set (10 cards)'; },
    're-set': (app) => { app.single('e1').set = 'SVP'; },
    'flagged custom': (app) => { app.single('e1').customCard = true; },
    'handed to Dealer Desk': (app) => { app.single('e1').dealerCostBasis = 12; },
    're-tagged Korean': (app) => { app.single('e1').language = 'KR'; },
    're-tagged Japanese': (app) => { app.single('e1').language = 'JP'; },
  };
  for (const [label, change] of Object.entries(cases)) {
    const app = await setup([eng()]);
    app.route.resolve = (q) => { change(app); return jsonResponse(LIVE[q.name] || { id: null }); };
    await app.runSingle('e1');
    assert.equal(app.single('e1').tcgdexId, '', label);
    assert.equal(app.marks.length, 0, label);
    assert.equal(app.saves.n, 0, label);
    assert.equal(app.localStorage.getItem('kjr_slab_card_ids'), null, label + ': no miss for the old text');
    assert.equal(app.urls().filter((u) => u.includes('/cards/')).length, 0, label + ': no card page fetched');
  }
  // a miss answer for a row that became custom meanwhile is not written either
  const late = await setup([eng({ id: 'g1', name: 'Gyarados 21', type: 'raw' })]);
  late.route.resolve = () => { late.single('g1').customCard = true; return jsonResponse({ id: null }); };
  await late.runSingle('g1');
  assert.equal(late.localStorage.getItem('kjr_slab_card_ids'), null);
});

test('art-english: a lookup that waited in the queue asks the row again before it asks the Worker, a row that stopped needing one costs no request', async () => {
  for (const [label, change] of [
    ['a custom card', (r) => { r.customCard = true; }],
    ['a lot', (r) => { r.name = 'Eevee set (10 cards)'; }],
    ['a Dealer Desk row', (r) => { r.dealerCostBasis = 12; }],
    ['an id typed in', (r) => { r.tcgdexId = 'svp-173'; }],
  ]) {
    const app = await setup([eng()]);
    app.ctx._kjrImgQ.lastStart = Date.now(); // the gap is open, so the lookup waits in the queue
    assert.equal(app.ctx.kjrQueueCardImage({ key: 'single:e1', single: 'e1', lang: 'en' }), true);
    assert.equal(app.fetchMock.calls.length, 0, 'waiting');
    change(app.single('e1'));
    await drain(app);
    assert.equal(app.fetchMock.resolveCalls().length, 0, label + ': the Worker is not asked');
    assert.equal(app.marks.length, 0, label);
    if (label !== 'an id typed in') assert.equal(app.single('e1').tcgdexId, '', label);
  }
  // an id typed in while it waited: that wins and only its image is fetched, with no search
  const typed = await setup([eng()]);
  typed.ctx._kjrImgQ.lastStart = Date.now();
  typed.ctx.kjrQueueCardImage({ key: 'single:e1', single: 'e1', lang: 'en' });
  typed.single('e1').tcgdexId = 'svp-173';
  await drain(typed);
  assert.equal(typed.fetchMock.resolveCalls().length, 0);
  assert.equal(typed.ctx.kjrCardImageBase('svp-173', 'en'), IMG('svp-173'));
  assert.equal(typed.marks.length, 0, 'the row was not written');
});

test('art-english: an id typed into the edit modal while the lookup ran wins, ours is dropped and only its image is fetched', async () => {
  const app = await setup([eng()]);
  app.route.resolve = (q) => { app.single('e1').tcgdexId = 'svp-999'; return jsonResponse(LIVE[q.name]); };
  await app.runSingle('e1');
  assert.equal(app.single('e1').tcgdexId, 'svp-999', 'theirs, untouched');
  assert.equal(app.marks.length, 0, 'we wrote nothing');
  assert.equal(app.single('e1')._tcgdexResolvedName, undefined);
  assert.equal(app.ctx.kjrCardImageBase('svp-999', 'en'), IMG('svp-999'));
  assert.equal(app.urls().filter((u) => u.includes('/cards/')).pop(), 'https://api.tcgdex.net/v2/en/cards/svp-999');
});

test('art-english: while the edit dialog is open on a row the id waits, a row deleted while its lookup ran is left alone, and an id the image cache cannot hold is a miss', async () => {
  const app = await setup([eng(), eng({ id: 'e2', name: 'Charmander 44', type: 'raw' })]);
  app.document.getElementById('modal-single').open = true;
  app.document.getElementById('ms-id').value = 'e1';
  await app.runSingle('e1');
  assert.equal(app.single('e1').tcgdexId, '', 'nothing written under the dialog');
  assert.equal(app.marks.length, 0);
  assert.equal(app.localStorage.getItem('kjr_slab_card_ids'), null, 'and not a miss either');
  assert.ok(app.ctx._kjrImgCool['single:e1'] > Date.now());
  assert.equal(app.ctx._kjrImgQ.fails, 0);
  await app.runSingle('e2');
  assert.equal(app.single('e2').tcgdexId, 'svp-044', 'another row is not held up');
  app.document.getElementById('modal-single').open = false;
  delete app.ctx._kjrImgCool['single:e1'];
  await app.runSingle('e1');
  assert.equal(app.single('e1').tcgdexId, 'svp-173', 'closed, and a minute on: it is written');
  assert.deepEqual(plain(app.marks), [['singles', 'e2'], ['singles', 'e1']]);

  const gone = await setup([eng()]);
  gone.route.resolve = () => { gone.ctx.DB.singles.splice(0, 1); return jsonResponse(LIVE['Eevee 173 (Sealed)']); };
  await assert.doesNotReject(() => gone.runSingle('e1'));
  assert.equal(gone.marks.length, 0);
  assert.equal(gone.localStorage.getItem('kjr_slab_card_ids'), null);

  const odd = await setup([eng()]);
  odd.route.resolve = () => jsonResponse({ id: 'sv+1-173', name: 'Eevee' });
  await odd.runSingle('e1');
  assert.equal(odd.single('e1').tcgdexId, '', 'only ids the image cache can key are ever written');
  assert.equal(odd.links()['s:e1'].miss, iso(0));
});

test('art-english: a row that already has an id is looked up by that id alone, no search and no write', async () => {
  const app = await setup([eng({ id: 'u1', name: 'Umbreon VMAX 215/203', type: 'raw', tcgdexId: 'swsh7-215' })]);
  app.route.detail = () => jsonResponse({ id: 'swsh7-215', image: 'https://assets.tcgdex.net/en/swsh/swsh7/215' });
  assert.equal(app.ctx.kjrQueueCardImage({ key: 'swsh7-215', tcg: 'swsh7-215', lang: 'en' }), true);
  await drain(app);
  assert.equal(app.fetchMock.resolveCalls().length, 0);
  assert.deepEqual(app.urls(), ['https://api.tcgdex.net/v2/en/cards/swsh7-215']);
  assert.equal(app.marks.length, 0);
  assert.equal(app.saves.n, 0);
  assert.equal(app.ctx.kjrArtState(app.single('u1'), 'singles').state, 'hit');
});

// ── the art lookup writes an id, it never prices ────────────────────────────────────────────────────
test('art-english: the lookup makes no price call, and a row it matched is an English free-lane card with the id it wrote, as any resolved English row is', async () => {
  const app = await setup([eng({ type: 'raw', marketPrice: 12 })]);
  assert.equal(app.ctx._queueLaneFor(app.single('e1')), 'tcgdex', 'an English single with a number is already the free lane before the lookup');
  await app.runSingle('e1');
  assert.deepEqual(app.urls().filter((u) => u.includes('/ppt/') || u.includes('frankfurter')), [], 'the lookup made no price call');
  assert.equal(app.single('e1').marketPrice, 12, 'the price typed in is untouched');
  assert.ok(!(app.single('e1').priceHistory || []).length, 'and no history entry was written');
  assert.equal(app.ctx._queueLaneFor(app.single('e1')), 'tcgdex', 'the lane does not move, the id is the matched card');
});
