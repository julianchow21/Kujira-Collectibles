'use strict';
// v4.4: the background art backfill. Before it, a card's art lookup only started once its row scrolled into view (kjrImgOnIntersect was the
// only caller of kjrQueueCardImage). kjrArtBackfill (features.js) walks Singles and Slabs and queues every row that still needs a lookup with
// NO element, kjrArtBackfillRows queues just the rows a save, a Smart Add, an import or an eBay completion has added, and the queue runs them
// on a lane of their own: at most 2 at once and 400ms after any other start, behind every job somebody is looking at (the viewport's 6 and
// 50ms are untouched), and only while nothing else writes rows. These tests pin that lane, the stand-down rules, the call sites in app.js
// and features.js, and that a save is never failed by it. What a single lookup does for an English row is in art-english.test.js.
// fetch is stubbed (tests/harness.js createFetchMock), nothing here reaches a real API. The harness never fires timers, so a test runs just
// the one it means (never timers.flush(), it would fire the app's own).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, makeSeed, jsonResponse, plain, ROOT } = require('./harness.js');

const IMG = (id) => 'https://assets.tcgdex.net/en/sv/svp/' + id;
const LIVE = {
  'Eevee 173 (Sealed)': { id: 'svp-173', name: 'Eevee' },
  'Charmander 44': { id: 'svp-044', name: 'Charmander' },
  'Gyarados 21': { id: null },
};
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
const eng = (o) => Object.assign({}, makeSeed().singles[0], { id: 'e1', name: 'Eevee 173 (Sealed)', set: '', language: 'EN', type: 'sealed', tcgdexId: '', marketPrice: 12, costPrice: 4 }, o);
const slab = (o) => Object.assign({
  id: 'p1', name: 'Umbreon VMAX 215/203', grader: 'PSA', grade: '10', certNo: '12345678', rank: '', language: 'EN', costPrice: 90, marketPrice: 140,
  listPrice: '', dateListed: '3 Jul 2026', status: 'Available', notes: '', priceAlert: '', _updatedAt: new Date().toISOString(),
}, o);
// a row per number: "Eevee 101" is svp-101
const numbered = (ids) => ids.map((id, i) => eng({ id, name: 'Eevee ' + (101 + i), type: 'raw' }));

// a placeholder on the page, the way kjrArtSlot draws one for a single with no id yet
function slotFor(id, visible) {
  const a = { 'data-need': '1', 'data-ik': 'single:' + id, 'data-single': id, 'data-lg': 'en', 'data-sz': 't' };
  const cls = new Set(['kjr-art', 'kjr-art-ph']);
  return {
    inserted: [], _kjrVis: visible !== false, isConnected: true,
    getAttribute: (k) => (k in a ? a[k] : null),
    hasAttribute: (k) => k in a,
    setAttribute: (k, v) => { a[k] = String(v); },
    removeAttribute: (k) => { delete a[k]; },
    classList: { remove: (c) => cls.delete(c), add: (c) => cls.add(c), contains: (c) => cls.has(c) },
    insertAdjacentHTML(pos, h) { this.inserted.push(h); },
  };
}

// loadApp with the sync pull landed (the backfill waits for it), and the two routes a lookup uses. Every Worker answer is a function, so a test
// can change it, or hold it (app.hold) and answer by hand.
async function setup(singles, o) {
  o = o || {};
  const app = await loadApp({ seed: makeSeed({ singles, slabs: o.slabs || [] }), location: o.location });
  app.ctx._syncPullLoaded = true;
  app.fetchMock.calls.length = 0;
  app.answer = (q) => LIVE[q.name] || { id: 'svp-' + q.num, name: q.name.split(' ')[0] };
  app.fetchMock.resolve((q) => app.answer(q));
  app.fetchMock.route('/en/cards/', (u) => { const id = decodeURIComponent(String(u).split('/en/cards/')[1] || ''); return jsonResponse({ id, image: IMG(id) }); });
  app.holds = [];
  app.hold = () => { app.fetchMock.resolve((q) => new Promise((res) => app.holds.push({ q, res }))); };
  app.asked = () => app.fetchMock.resolveCalls().map((q) => q.name);
  app.single = (id) => app.ctx.DB.singles.find((r) => r.id === id);
  app.q = app.ctx._kjrImgQ;
  app.keys = () => plain(app.q.jobs.map((j) => j.key));
  app.marks = [];
  const realMark = app.ctx.markDirty;
  app.ctx.markDirty = (...a) => { app.marks.push(a); return realMark.apply(app.ctx, a); };
  app.links = () => JSON.parse(app.localStorage.getItem('kjr_slab_card_ids') || '{}');
  // run the queue's gap timer once, the way the clock would after the gap
  app.step = async () => { const id = app.q.timer; if (id) { app.q.lastStart -= 1000; app.timers.invoke(id); } await app.settle(20); };
  app.drain = async () => { for (let n = 0; n < 60; n++) { await app.settle(20); if (!app.q.timer) break; app.q.lastStart -= 1000; app.timers.invoke(app.q.timer); } await app.settle(20); };
  return app;
}

// ── the pass ────────────────────────────────────────────────────────────────────────────────────────
test('art-backfill: a pass queues every Singles and Slabs row that needs a lookup with no element, and runs them: ids adopted once, misses kept, slab links local', async () => {
  const hit = eng({ id: 'h1', name: 'Umbreon VMAX 215/203', type: 'raw', tcgdexId: 'swsh7-215' });
  const app = await setup([
    eng({ id: 'e1' }),                                                       // a sealed promo with a number: looked up
    eng({ id: 'e2', name: 'Charmander 44', type: 'raw' }),                   // an English single
    eng({ id: 'e3', name: 'Gyarados 21', type: 'raw' }),                     // ambiguous: a definitive miss
    eng({ id: 'j1', language: 'JP', name: 'Charizard ex 006', type: 'raw' }), // a Japanese single
    eng({ id: 'n1', name: 'Pikachu Promo' }),                                // no card number
    eng({ id: 'l1', name: 'Energy cards holo (11)' }),                       // a lot
    eng({ id: 'k1', language: 'KR' }),                                       // a language TCGdex has no catalogue for
    eng({ id: 'c1', customCard: true }),                                     // a custom card
    eng({ id: 's9', status: 'Sold', name: 'Mew ex 53 (Sealed)' }),           // sold rows are looked up too, after the available ones
    hit,                                                                     // its image is on file below: nothing to do
  ], { slabs: [slab({ id: 'p1' })] });
  app.ctx.kjrRememberCardImage('swsh7-215', IMG('215'), 'en');
  app.fetchMock.route('/ja/cards/', () => jsonResponse({ id: 'SV2a-006', image: 'https://assets.tcgdex.net/ja/SV/SV2a/006' }));
  app.fetchMock.resolve((q) => (q.lang === 'ja' ? { id: 'SV2a-006', name: 'リザードンex' } : app.answer(q)));
  app.fetchMock.calls.length = 0;
  const before = JSON.stringify(plain(app.ctx.DB.slabs));

  assert.equal(app.ctx.kjrArtBackfill(), 6, 'e1, e2, e3, j1, s9 and the slab');
  // every job is background: no element, so it is never dropped for being off screen, and it is the shape a placeholder gives
  const jobs = [...app.q.jobs, ...Object.values(app.q.byKey).filter((j) => !app.q.jobs.includes(j))];
  assert.deepEqual(plain(jobs.map((j) => j.key).sort()), ['single:e1', 'single:e2', 'single:e3', 'single:j1', 'single:s9', 'slab:p1']);
  for (const j of jobs) {
    assert.equal(j.bg, true, j.key);
    assert.equal(j.viewport, false, j.key + ' is never dropped for being off screen');
    assert.deepEqual(plain(j.els), [], j.key + ' has no element');
    for (const k of ['key', 'tcg', 'slab', 'single', 'lang']) assert.ok(k in j, j.key + ' carries ' + k);
  }
  assert.deepEqual(app.keys(), ['single:e2', 'single:e3', 'single:j1', 'slab:p1', 'single:s9'], 'e1 is running, the rest wait: Available rows first (singles, then slabs), the Sold one last');

  await app.drain();
  assert.deepEqual(plain(app.ctx.DB.singles.filter((r) => r.tcgdexId).map((r) => [r.id, r.tcgdexId])), [['e1', 'svp-173'], ['e2', 'svp-044'], ['j1', 'SV2a-006'], ['s9', 'svp-53'], ['h1', 'swsh7-215']]);
  assert.deepEqual(plain(app.marks), [['singles', 'e1'], ['singles', 'e2'], ['singles', 'j1'], ['singles', 's9']], 'one markDirty per id written, in the order of the pass: available rows, then the sold one');
  for (const id of ['n1', 'l1', 'k1', 'c1', 'e3']) assert.equal(app.single(id).tcgdexId, '', id + ' is untouched');
  assert.deepEqual(plain(app.links()['s:e3']), { miss: iso(0), n: 'Gyarados 21|en' }, 'the ambiguous card is a 7-day miss, kept locally');
  assert.equal(app.ctx.kjrArtState(app.single('e1'), 'singles').state, 'hit');
  assert.equal(app.ctx.kjrArtState(app.single('e3'), 'singles').state, 'none');
  assert.equal(JSON.stringify(plain(app.ctx.DB.slabs)), before, 'the slab row is never written');
  assert.deepEqual(plain(app.links().p1), { id: 'svp-215', n: 'Umbreon VMAX 215/203|en' }, 'its link is local only');
  assert.equal(app.ctx._dirty.slabs.size, 0);
  assert.equal(Object.keys(app.q.byKey).length, 0, 'the queue is empty');
  assert.equal(app.q.active, 0);
  assert.equal(app.q.activeBg, 0);
  assert.equal(app.ctx._kjrArtBf.timer, 0, 'and it stops: nothing needs a lookup, so no timer is left');
  assert.equal(app.ctx.kjrArtBackfill(), 0, 'a pass over rows that need nothing queues nothing');
  assert.equal(app.ctx._kjrArtBf.timer, 0);
});

test('art-backfill: Available rows are queued before Sold ones, Singles before Slabs, and calling it twice never queues a row twice', async () => {
  const app = await setup([eng({ id: 'a1', name: 'Eevee 101' }), eng({ id: 'a2', name: 'Eevee 102', status: 'Sold' }), eng({ id: 'a3', name: 'Eevee 103' })], { slabs: [slab({ id: 'p1' }), slab({ id: 'p2', name: 'Mew ex 232/091', status: 'Sold' })] });
  app.hold();
  assert.equal(app.ctx.kjrArtBackfill(), 5);
  assert.deepEqual(app.asked(), ['Eevee 101'], 'the first goes at once');
  assert.deepEqual(app.keys(), ['single:a3', 'slab:p1', 'single:a2', 'slab:p2'], 'then the rest in that order (a1 is running)');
  assert.equal(app.ctx.kjrArtBackfill(), 0, 'again: every row is already queued or running');
  assert.deepEqual(app.keys(), ['single:a3', 'slab:p1', 'single:a2', 'slab:p2']);
  assert.equal(Object.keys(app.q.byKey).length, 5);
  assert.equal(app.asked().length, 1, 'and nothing was asked twice');
});

test('art-backfill: a background job is not dropped when the row it was attached to scrolls away, the viewport job of the same kind is', async () => {
  const app = await setup([eng({ id: 'e1' }), eng({ id: 'e2', name: 'Charmander 44', type: 'raw' })]);
  app.q.lastStart = Date.now(); // the gap is open: both wait in the queue
  // e1 is queued by the backfill, then its row comes on screen (the slot joins the job) and goes off again before its turn
  app.ctx.kjrQueueCardImage(app.ctx.kjrArtJob(app.ctx.kjrArtState(app.single('e1'), 'singles')), null, { bg: true });
  const gone = slotFor('e1');
  assert.equal(app.ctx.kjrQueueCardImage(app.ctx.kjrImgJobFromEl(gone), gone), false, 'the slot joins the queued job');
  gone._kjrVis = false;
  // e2 is queued from the viewport and scrolls away before its turn
  const away = slotFor('e2');
  assert.equal(app.ctx.kjrQueueCardImage(app.ctx.kjrImgJobFromEl(away), away), true);
  away._kjrVis = false;
  assert.equal(app.fetchMock.calls.length, 0, 'both wait');
  await app.drain();
  assert.equal(app.single('e1').tcgdexId, 'svp-173', 'the background job still ran');
  assert.equal(app.single('e2').tcgdexId, '', 'the viewport job was dropped');
  assert.equal(app.asked().includes('Charmander 44'), false);
  assert.equal(app.ctx.kjrQueueCardImage(app.ctx.kjrImgJobFromEl(away), away), true, 'and can be queued again if it scrolls back');
  // the backfill asking for a job the viewport had queued makes it a background job: it runs even if its row scrolls away
  const app2 = await setup([eng({ id: 'e2', name: 'Charmander 44', type: 'raw' })]);
  app2.q.lastStart = Date.now();
  const away2 = slotFor('e2');
  app2.ctx.kjrQueueCardImage(app2.ctx.kjrImgJobFromEl(away2), away2);
  away2._kjrVis = false;
  assert.equal(app2.ctx.kjrArtBackfill(), 0, 'already queued');
  assert.equal(app2.q.byKey['single:e2'].bg, true);
  assert.equal(app2.q.byKey['single:e2'].viewport, false);
  await app2.drain();
  assert.equal(app2.single('e2').tcgdexId, 'svp-044', 'it ran though its row had scrolled away');
});

// ── the pace and the priority ───────────────────────────────────────────────────────────────────────
test('art-backfill: background lookups run at most 2 at once and 400ms apart, and a lookup that ends frees its place for the next', async () => {
  const app = await setup(numbered(['b1', 'b2', 'b3', 'b4', 'b5']));
  assert.equal(app.ctx.KJR_IMG_BG_CONCURRENCY, 2);
  assert.equal(app.ctx.KJR_IMG_BG_GAP_MS, 400);
  app.hold();
  app.ctx.kjrArtBackfill();
  assert.deepEqual(app.asked(), ['Eevee 101'], 'the first goes at once, the lane was idle');
  const gap = app.timers.pending.get(app.q.timer);
  assert.ok(gap && gap.delay > 50 && gap.delay <= 400, 'the second waits out 400ms from the first start, not the viewport\'s 50: ' + (gap && gap.delay));
  await app.step();
  assert.deepEqual(app.asked(), ['Eevee 101', 'Eevee 102']);
  assert.equal(app.q.activeBg, 2);
  for (let i = 0; i < 4; i++) await app.step();
  assert.equal(app.asked().length, 2, 'never a third while two run');
  assert.equal(app.q.timer, 0, 'and no timer ticks for it: the end of a lookup pumps again');
  assert.equal(app.q.jobs.length, 3);
  // one ends, and the next waits out the gap from the last start before it takes the place
  app.q.lastStart = Date.now();
  app.holds[0].res({ id: null });
  await app.settle(20);
  assert.equal(app.q.activeBg, 1);
  assert.equal(app.asked().length, 2, 'inside the gap');
  const next = app.timers.pending.get(app.q.timer);
  assert.ok(next && next.delay > 50 && next.delay <= 400, 'a 400ms wait is pending: ' + (next && next.delay));
  await app.step();
  assert.equal(app.asked().length, 3);
  assert.equal(app.q.activeBg, 2, 'back to two');
  assert.equal(app.q.active, 2);
});

test('art-backfill: a job a visible row waits on is picked before every background job, the viewport pace (6 at once, 50ms) is untouched and has places of its own', async () => {
  const app = await setup(numbered(['b1', 'b2', 'b3', 'b4', 'v1', 'x1']));
  app.hold();
  app.ctx.kjrArtBackfill();
  assert.deepEqual(app.asked(), ['Eevee 101']);
  assert.deepEqual(app.keys(), ['single:b2', 'single:b3', 'single:b4', 'single:v1', 'single:x1']);
  const slowId = app.q.timer;
  const slow = app.timers.pending.get(slowId);
  assert.ok(slow.delay > 50, 'the next background job is 400ms away');
  // v1 comes on screen: its slot joins the queued job, which is now picked first, and the timer moves up to the viewport's gap
  const v1 = slotFor('v1');
  assert.equal(app.ctx.kjrQueueCardImage(app.ctx.kjrImgJobFromEl(v1), v1), false, 'joined, not queued twice');
  const fast = app.timers.pending.get(app.q.timer);
  assert.ok(fast && fast.delay <= 50, 'the one timer moved earlier, to the viewport gap: ' + (fast && fast.delay));
  assert.equal(app.timers.pending.has(slowId), false, 'the old timer is gone');
  // x1 comes on screen as well: it joins its own queued job too, which goes behind v1 (first come) but ahead of every background job
  const x1 = slotFor('x1');
  assert.equal(app.ctx.kjrQueueCardImage(app.ctx.kjrImgJobFromEl(x1), x1), false, 'it was already in the backlog, so it joins that job too');
  await app.step();
  assert.deepEqual(app.asked(), ['Eevee 101', 'Eevee 105'], 'v1 went second, ahead of b2, b3 and b4');
  assert.equal(app.q.activeBg, 1, 'it took no background place');
  await app.step();
  assert.deepEqual(app.asked(), ['Eevee 101', 'Eevee 105', 'Eevee 106'], 'x1 third');
  await app.step();
  assert.deepEqual(app.asked().slice(3), ['Eevee 102'], 'only then the next background job, b2');
  assert.equal(app.q.activeBg, 2);
  assert.equal(app.q.active, 4);

  // a job queued from the viewport after the backlog goes first too
  const late = await setup(numbered(['b1', 'b2', 'b3', 'z1']));
  late.hold();
  late.ctx.kjrArtBackfill();
  const z1 = slotFor('z1');
  late.ctx.kjrQueueCardImage({ key: 'zz-view', tcg: 'zz-view', lang: 'en' }, z1);
  late.fetchMock.route('/en/cards/zz-view', () => jsonResponse({ id: 'zz-view', image: IMG('zz-view') }));
  await late.step();
  assert.equal(late.fetchMock.calls.filter((c) => c.url.includes('/cards/zz-view')).length, 1, 'the viewport job ran before b2');
  assert.deepEqual(late.asked(), ['Eevee 101'], 'and b2 is still waiting');

  // the viewport has its own six places: two background lookups running take none of them
  const six = await setup(numbered(['b1', 'b2', 'b3']));
  six.hold();
  six.ctx.kjrArtBackfill();
  await six.step();
  assert.equal(six.q.activeBg, 2);
  const pending = [];
  six.fetchMock.route('/cards/zz-', (url) => new Promise((resolve) => pending.push({ url, resolve })));
  for (let n = 1; n <= 7; n++) six.ctx.kjrQueueCardImage({ key: 'zz-' + n, tcg: 'zz-' + n, lang: 'en' }, slotFor('v' + n));
  for (let i = 0; i < 10; i++) await six.step();
  assert.equal(pending.length, 6, 'six viewport lookups at once');
  assert.equal(six.q.active, 8, 'beside the two background ones');
  assert.equal(six.q.activeBg, 2);
  assert.equal(six.q.jobs.filter((j) => !j.bg).length, 1, 'the seventh waits for a free viewport place');
});

test('art-backfill: the viewport lane is not held by anything that holds the background one', async () => {
  const app = await setup(numbered(['b1']));
  app.ctx._bulkRefreshRunning = true;
  app.ctx._syncPullLoaded = false;
  app.fetchMock.route('/cards/zz-1', () => jsonResponse({ id: 'zz-1', image: IMG('zz-1') }));
  assert.equal(app.ctx.kjrQueueCardImage({ key: 'zz-1', tcg: 'zz-1', lang: 'en' }, slotFor('v1')), true);
  await app.settle(20);
  assert.equal(app.ctx.kjrCardImageBase('zz-1', 'en'), IMG('zz-1'), 'a lookup somebody is looking at runs with a bulk run going and no pull landed');
});

// ── standing down ───────────────────────────────────────────────────────────────────────────────────
const HOLDS = [
  ['a price pass (_queueRunning)', (app, on) => { app.ctx._queueRunning = on; }],
  ['a bulk refresh (_bulkRefreshRunning)', (app, on) => { app.ctx._bulkRefreshRunning = on; }],
  ['the bulk refresh\'s question (_kjrBulkAsking)', (app, on) => { app.ctx._kjrBulkAsking = on; }],
  ['a hand lookup or card refresh in flight (_kjrLookupsOpen)', (app, on) => { app.ctx._kjrLookupsOpen = on ? 1 : 0; }],
  ['a hidden tab', (app, on) => { app.document.visibilityState = on ? 'hidden' : 'visible'; }],
  ['a sync pull that has not landed (_syncPullLoaded)', (app, on) => { app.ctx._syncPullLoaded = !on; }],
];
for (const [label, hold] of HOLDS) {
  test('art-backfill: it stands down while ' + label + ', looks again later with a longer wait, and goes once the hold is gone', async () => {
    const app = await setup(numbered(['b1', 'b2']));
    hold(app, true);
    assert.equal(app.ctx.kjrArtBackfill(), 0);
    assert.equal(app.q.jobs.length, 0, 'nothing is queued');
    assert.equal(app.fetchMock.calls.length, 0, 'nothing is asked');
    assert.equal(app.ctx._kjrArtBf.started, true);
    const first = app.timers.pending.get(app.ctx._kjrArtBf.timer);
    assert.equal(first && first.delay, 5000, 'it looks again in 5 seconds');
    const timerId = app.ctx._kjrArtBf.timer, timersBefore = app.timers.list().length;
    assert.equal(app.ctx.kjrArtBackfill(), 0, 'asking again while held');
    assert.equal(app.ctx._kjrArtBf.timer, timerId, 'the same timer, never a second one, and its wait is not stretched by asking');
    assert.equal(app.timers.list().length, timersBefore);
    // 5 seconds on, still held: the next wait is longer
    app.timers.invoke(app.ctx._kjrArtBf.timer);
    const second = app.timers.pending.get(app.ctx._kjrArtBf.timer);
    assert.equal(second && second.delay, 10000, 'doubled');
    // released: the look after that queues the rows and the lane runs them
    hold(app, false);
    app.timers.invoke(app.ctx._kjrArtBf.timer);
    await app.drain();
    assert.deepEqual(plain(app.ctx.DB.singles.map((r) => r.tcgdexId)), ['svp-101', 'svp-102']);
    assert.equal(app.ctx._kjrArtBf.timer, 0, 'and no timer is left');
    assert.equal(app.ctx._kjrArtBf.tries, 0, 'the wait starts from 5 seconds again next time');
  });
}

test('art-backfill: it waits for the first sync pull only, a later pull that fails or is forced resets the flag and does not hold the lane for the session', async () => {
  const app = await setup(numbered(['b1', 'b2', 'b3']));
  assert.equal(app.ctx._kjrArtBf.pulled, false);
  app.hold();
  app.ctx.kjrArtBackfill();
  assert.equal(app.ctx._kjrArtBf.pulled, true, 'it saw the pull landed');
  assert.equal(app.asked().length, 1);
  app.ctx._syncPullLoaded = false; // a forced pull is in flight, or a later one failed
  await app.step();
  assert.equal(app.asked().length, 2, 'the next background lookup still starts');
  assert.equal(app.ctx.kjrArtBackfill(), 0, 'and a look over the rows still goes ahead');
  assert.equal(app.ctx._kjrArtBf.timer, 0, 'with no retry timer set');
});

test('art-backfill: a hold that starts after rows are queued parks the background lane, the viewport lane goes on, and the lane resumes by itself when the hold ends', async () => {
  const app = await setup(numbered(['b1', 'b2', 'b3']));
  app.hold();
  app.ctx.kjrArtBackfill();
  assert.equal(app.asked().length, 1);
  app.ctx._bulkRefreshRunning = true; // the owner confirms a bulk refresh
  await app.step();
  await app.step();
  assert.equal(app.asked().length, 1, 'no second background lookup starts under the bulk run');
  assert.equal(app.q.jobs.length, 2, 'and the queued rows are kept, not dropped');
  const wake = app.timers.pending.get(app.ctx._kjrArtBf.timer);
  assert.ok(wake && wake.delay === 5000, 'the lane looks again in 5 seconds');
  // a hand-made viewport lookup is not held
  app.fetchMock.route('/cards/zz-1', () => jsonResponse({ id: 'zz-1', image: IMG('zz-1') }));
  app.ctx.kjrQueueCardImage({ key: 'zz-1', tcg: 'zz-1', lang: 'en' }, slotFor('v1'));
  await app.step();
  await app.settle(20);
  assert.equal(app.ctx.kjrCardImageBase('zz-1', 'en'), IMG('zz-1'));
  // the bulk run ends: the next look goes over the rows again (nothing twice) and the lane carries on
  app.ctx._bulkRefreshRunning = false;
  app.timers.invoke(app.ctx._kjrArtBf.timer);
  await app.settle(20);
  assert.equal(app.ctx.kjrArtBackfill(), 0, 'nothing twice');
  app.holds[0].res({ id: 'svp-101', name: 'Eevee' });
  await app.drain();
  for (const h of app.holds.slice(1)) h.res({ id: 'svp-' + h.q.num, name: 'Eevee' });
  await app.drain();
  assert.deepEqual(plain(app.ctx.DB.singles.map((r) => r.tcgdexId)), ['svp-101', 'svp-102', 'svp-103']);
});

test('art-backfill: a tab that goes hidden holds the lane, and coming back to it resumes a backfill that had begun, and starts none that had not', async () => {
  const app = await setup(numbered(['b1', 'b2']));
  // not begun: a tab coming back to the foreground starts nothing
  app.ctx.kjrImgOnVisibility();
  assert.equal(app.q.jobs.length + app.q.active, 0);
  assert.equal(app.ctx._kjrArtBf.started, false);
  // begun while the tab is hidden: held
  app.document.visibilityState = 'hidden';
  app.ctx.kjrImgOnVisibility();
  assert.equal(app.ctx.kjrArtBackfill(), 0);
  assert.equal(app.fetchMock.calls.length, 0);
  // back in the foreground: the pass runs at once, it does not wait for the retry timer
  app.document.visibilityState = 'visible';
  app.ctx.kjrImgOnVisibility();
  await app.drain();
  assert.deepEqual(plain(app.ctx.DB.singles.map((r) => r.tcgdexId)), ['svp-101', 'svp-102']);
  // going hidden still writes the pending image map at once, as before
  app.ctx.kjrRememberCardImage('zz-9', IMG('zz-9'), 'en');
  app.document.visibilityState = 'hidden';
  app.ctx.kjrImgOnVisibility();
  assert.ok(app.localStorage.getItem('kjr_card_images').includes('zz-9'), 'the map is flushed when the tab hides');
});

test('art-backfill: a local preview and a failed read never run it, nothing is queued and nothing breaks', async () => {
  const preview = await setup(numbered(['b1']), { location: { protocol: 'http:', hostname: 'localhost', host: 'localhost:3800', href: 'http://localhost:3800/', origin: 'http://localhost:3800', pathname: '/' } });
  assert.equal(preview.ctx.isLocalhostPreview(), true);
  assert.equal(preview.ctx.kjrArtBackfill(), 0);
  assert.equal(preview.ctx.kjrArtBackfillRows('singles', ['b1']), 0);
  assert.equal(preview.q.jobs.length, 0);
  assert.equal(preview.fetchMock.calls.length, 0);
  assert.equal(preview.ctx._kjrArtBf.started, false, 'it did not begin');
  assert.equal(preview.ctx._kjrArtBf.timer, 0);
  // a DB that is not there yet, a table that is not an array: no throw, no job
  const odd = await setup(numbered(['b1']));
  odd.ctx.DB.singles = null;
  assert.doesNotThrow(() => odd.ctx.kjrArtBackfill());
  assert.equal(odd.q.jobs.length, 0);
});

// ── just these rows ─────────────────────────────────────────────────────────────────────────────────
test('art-backfill: kjrArtBackfillRows queues just the rows it is given, in that order, ahead of the backlog, and only those that still need a lookup', async () => {
  const app = await setup([...numbered(['a1', 'a2', 'a3', 'a4']), eng({ id: 'h1', name: 'Umbreon VMAX 215/203', type: 'raw', tcgdexId: 'swsh7-215' }), eng({ id: 'n1', name: 'Umbreon Promo' }), eng({ id: 'c1', customCard: true })], { slabs: [slab({ id: 'p1' })] });
  app.ctx.kjrRememberCardImage('swsh7-215', IMG('215'), 'en');
  app.hold();
  assert.equal(app.ctx.kjrArtBackfill(), 5);
  assert.deepEqual(app.keys(), ['single:a2', 'single:a3', 'single:a4', 'slab:p1'], 'a1 is running');
  // two rows added since, one more already in the backlog, and four that need nothing or do not exist
  app.ctx.DB.singles.push(eng({ id: 'a5', name: 'Eevee 105', type: 'raw' }), eng({ id: 'a6', name: 'Eevee 106', type: 'raw' }));
  assert.equal(app.ctx.kjrArtBackfillRows('singles', ['a5', 'a4', 'h1', 'n1', 'c1', 'nobody', null, undefined, 'a6']), 2, 'a5 and a6 are new');
  assert.deepEqual(app.keys(), ['single:a5', 'single:a4', 'single:a6', 'single:a2', 'single:a3', 'slab:p1'], 'the given order first (a4 moved up), then the backlog');
  // slabs: a table of its own, one id as a bare string
  app.ctx.DB.slabs.push(slab({ id: 'p2', name: 'Mew ex 232/091' }));
  assert.equal(app.ctx.kjrArtBackfillRows('slabs', 'p2'), 1);
  assert.equal(app.keys()[0], 'slab:p2');
  // a row the backfill already finished is not looked up again
  assert.equal(app.ctx.kjrArtBackfillRows('singles', ['h1']), 0);
  // every kind of bad call is a quiet 0
  for (const args of [[], ['etbs', ['x']], ['singles'], ['singles', null], ['singles', []], ['singles', [{}]], [null, null], ['singles', 'nobody']]) {
    assert.equal(app.ctx.kjrArtBackfillRows(...args), 0, JSON.stringify(args));
  }
  assert.equal(app.ctx.kjrArtBackfillRows('singles', ['a5']), 0, 'again: already queued');
  assert.equal(app.asked().length, 1, 'queueing asked nothing more');
});

test('art-backfill: rows added before the pull has landed are queued and wait for it, then run without a pass', async () => {
  const app = await setup(numbered(['b1']));
  app.ctx._syncPullLoaded = false;
  assert.equal(app.ctx.kjrArtBackfillRows('singles', ['b1']), 1);
  assert.equal(app.fetchMock.calls.length, 0, 'held');
  assert.equal(app.q.jobs.length, 1);
  const wake = app.timers.pending.get(app.ctx._kjrArtBf.timer);
  assert.equal(wake && wake.delay, 5000);
  assert.equal(app.ctx._kjrArtBf.started, false, 'the backfill itself has not begun: that is the 12 second mark');
  app.ctx._syncPullLoaded = true; // the pull lands
  app.timers.invoke(app.ctx._kjrArtBf.timer);
  await app.drain();
  assert.equal(app.single('b1').tcgdexId, 'svp-101');
  assert.equal(app.ctx._kjrArtBf.started, false, 'its retry only pumped the queue, it did not start a pass');
  assert.equal(app.asked().length, 1, 'one lookup, for the one row');
});

// ── the retry ───────────────────────────────────────────────────────────────────────────────────────
test('art-backfill: rows a failed lookup left behind get one more pass after their minute, twice at most, and a clean run leaves no timer', async () => {
  const app = await setup(numbered(['b1']));
  app.answer = () => { throw new Error('unused'); };
  app.fetchMock.resolve(() => jsonResponse({}, 503)); // the Worker is having a bad minute
  app.ctx.kjrArtBackfill();
  await app.drain();
  assert.equal(app.single('b1').tcgdexId, '');
  assert.equal(app.ctx.kjrArtState(app.single('b1'), 'singles').state, 'need', 'a failure is not a miss');
  const wait = app.ctx.KJR_IMG_COOL_MS + 1000;
  const retry = () => app.timers.pending.get(app.ctx._kjrArtBf.timer);
  assert.equal(retry() && retry().delay, wait, 'one more pass once the minute is up');
  const cool = () => { for (const k of Object.keys(app.ctx._kjrImgCool)) delete app.ctx._kjrImgCool[k]; app.q.pauseUntil = 0; app.q.fails = 0; };
  cool();
  app.timers.invoke(app.ctx._kjrArtBf.timer); // the second pass, fails again
  await app.drain();
  assert.equal(retry() && retry().delay, wait, 'and a second retry');
  cool();
  app.timers.invoke(app.ctx._kjrArtBf.timer); // the third pass, fails again
  await app.drain();
  assert.equal(app.ctx._kjrArtBf.timer, 0, 'no fourth: two retries is the most');
  assert.equal(app.fetchMock.resolveCalls().length, 3, 'three asks in all');
  assert.equal(app.ctx._kjrArtBf.passes, 2);
  // the Worker comes back inside the retry: the row resolves and the run ends with no timer
  const back = await setup(numbered(['b1']));
  back.fetchMock.resolve(() => jsonResponse({}, 503));
  back.ctx.kjrArtBackfill();
  await back.drain();
  back.fetchMock.resolve((q) => back.answer(q));
  for (const k of Object.keys(back.ctx._kjrImgCool)) delete back.ctx._kjrImgCool[k];
  back.q.pauseUntil = 0; back.q.fails = 0;
  back.timers.invoke(back.ctx._kjrArtBf.timer);
  await back.drain();
  assert.equal(back.single('b1').tcgdexId, 'svp-101');
  assert.equal(back.ctx._kjrArtBf.timer, 0, 'nothing needs a lookup now: nothing is scheduled');
});

// ── the call sites ──────────────────────────────────────────────────────────────────────────────────
const STAMP = { _serverVersion: 4, _updatedAt: '2026-09-04T00:00:00.000Z' };
const SINGLE = (o) => Object.assign({
  id: 'h-single', name: 'Pikachu 25', set: 'Base Set', language: 'EN', type: 'raw', condition: 'Near Mint', qty: 1, costPrice: 10, marketPrice: 15, listPrice: 20,
  datePurchased: '1 Sep 2026', status: 'Available', notes: 'before', priceAlert: '', ebayUrl: '', carousellUrl: '', tcgdexId: '', priceHistory: [],
}, STAMP, o);
const SLAB = (o) => Object.assign({
  id: 'h-slab', name: 'Charizard 4', grader: 'PSA', grade: '10', language: 'EN', certNo: 'L6786028', rank: '1st', type: 'slab', costPrice: 500, marketPrice: 800,
  listPrice: 650, dateListed: '5 Jul 2026', status: 'Available', notes: 'before', priceAlert: '', ebayUrl: '', carousellUrl: '', tcgdexId: '', priceHistory: [],
}, STAMP, o);
const PURCHASE = { id: 'one-purchase', product: 'Synthetic card', status: 'Shipping to Singapore', totalSgd: 20, _serverVersion: 1 };
const lastId = (app, table) => app.ctx.DB[table].at(-1).id;
// Each call site: how to reach it, what it saves, the calls to kjrArtBackfillRows it makes, and a check that the save really happened
const SITES = {
  'saveSingle, a new row': {
    seed: {},
    run: async (app) => { app.ctx.openAddSingle(); app.document.getElementById('ms-name').value = 'Eevee 173 (Sealed)'; await app.ctx.saveSingle(); },
    calls: (app) => [['singles', [lastId(app, 'singles')]]],
    saved: (app) => app.ctx.DB.singles.length === 1 && app.ctx.DB.singles[0].name === 'Eevee 173 (Sealed)',
  },
  'saveSingle, an edit': {
    seed: { singles: [SINGLE()] },
    run: async (app) => { app.ctx.openEditSingle('h-single'); app.document.getElementById('ms-name').value = 'Eevee 173 (Sealed)'; await app.ctx.saveSingle(); },
    calls: () => [['singles', ['h-single']]],
    saved: (app) => app.ctx.DB.singles[0].name === 'Eevee 173 (Sealed)',
  },
  'saveSlab, a new row': {
    seed: {},
    run: async (app) => { app.ctx.openAddSlab(); app.document.getElementById('msl-name').value = 'Umbreon VMAX 215/203'; await app.ctx.saveSlab(); },
    calls: (app) => [['slabs', [lastId(app, 'slabs')]]],
    saved: (app) => app.ctx.DB.slabs.length === 1 && app.ctx.DB.slabs[0].name === 'Umbreon VMAX 215/203',
  },
  'saveSlab, an edit': {
    seed: { slabs: [SLAB()] },
    run: async (app) => { app.ctx.openEditSlab('h-slab'); app.document.getElementById('msl-name').value = 'Umbreon VMAX 215/203'; await app.ctx.saveSlab(); },
    calls: () => [['slabs', ['h-slab']]],
    saved: (app) => app.ctx.DB.slabs[0].name === 'Umbreon VMAX 215/203',
  },
  'saveSmartAdd, singles and slabs': {
    seed: {},
    run: async (app) => {
      app.document.getElementById('smart-add-input').value = 'Pikachu 25 EN x2 $5\nEevee 173 EN NM\nPSA 9 Mew 151 #123456789 $60';
      app.ctx.previewSmartAdd();
      app.ctx.saveSmartAdd();
    },
    calls: (app) => [['singles', app.ctx.DB.singles.map((r) => r.id)], ['slabs', app.ctx.DB.slabs.map((r) => r.id)]],
    saved: (app) => app.ctx.DB.singles.length === 3 && app.ctx.DB.slabs.length === 1,
  },
  'saveSmartAdd, singles only (no empty call for slabs)': {
    seed: {},
    run: async (app) => { app.document.getElementById('smart-add-input').value = 'Eevee 173 EN NM'; app.ctx.previewSmartAdd(); app.ctx.saveSmartAdd(); },
    calls: (app) => [['singles', app.ctx.DB.singles.map((r) => r.id)]],
    saved: (app) => app.ctx.DB.singles.length === 1,
  },
  'importData, singles': {
    seed: {},
    run: async (app) => {
      app.ctx.confirm = () => true;
      app.document.getElementById('import-data').value = 'Name\tSet\tLanguage\nEevee 173 (Sealed)\tSVP\tEN\nCharmander 44\tSVP\tEN';
      app.document.getElementById('import-type').value = 'singles';
      app.document.getElementById('import-mode').value = 'append';
      await app.ctx.importData();
    },
    calls: (app) => [['singles', app.ctx.DB.singles.map((r) => r.id)]],
    saved: (app) => app.ctx.DB.singles.length === 2,
  },
  'importData, slabs': {
    seed: {},
    run: async (app) => {
      app.ctx.confirm = () => true;
      app.document.getElementById('import-data').value = 'Name\tGrader\tGrade\tCert\nUmbreon VMAX 215/203\tPSA\t10\t12345678';
      app.document.getElementById('import-type').value = 'slabs';
      app.document.getElementById('import-mode').value = 'append';
      await app.ctx.importData();
    },
    calls: (app) => [['slabs', app.ctx.DB.slabs.map((r) => r.id)]],
    saved: (app) => app.ctx.DB.slabs.length === 1,
  },
  'kjrConfirmCompletion (eBay), a single': {
    seed: { ebayPurchases: [PURCHASE] },
    run: async (app) => {
      app.ctx.kjrOpenCompleteModal('one-purchase');
      app.ctx._kjrCompleteCtx.items[0].name = 'Eevee 173 (Sealed)';
      app.ctx._kjrCompleteCtx.items[0].cost = 20;
      await app.ctx.kjrConfirmCompletion();
    },
    calls: (app) => [['singles', [lastId(app, 'singles')]]],
    saved: (app) => app.ctx.DB.singles.length === 1 && app.ctx.DB.ebayPurchases[0].status === 'Completed',
  },
  'kjrConfirmCompletion (eBay), a slab and a single': {
    seed: { ebayPurchases: [PURCHASE] },
    run: async (app) => {
      app.ctx.kjrOpenCompleteModal('one-purchase');
      app.ctx._kjrCompleteCtx.items[0].name = 'Eevee 173';
      app.ctx._kjrCompleteCtx.items[0].cost = 10;
      app.ctx._kjrCompleteCtx.items.push({ table: 'slabs', name: 'Umbreon VMAX 215/203 PSA 10', cost: 10, language: '', condition: '' });
      await app.ctx.kjrConfirmCompletion();
    },
    calls: (app) => [['singles', [lastId(app, 'singles')]], ['slabs', [lastId(app, 'slabs')]]],
    saved: (app) => app.ctx.DB.singles.length === 1 && app.ctx.DB.slabs.length === 1 && app.ctx.DB.ebayPurchases[0].status === 'Completed',
  },
};
async function atSite(name, hookFor) {
  const site = SITES[name];
  const app = await loadApp({ seed: Object.assign({ singles: [], slabs: [], ebayPurchases: [] }, site.seed) });
  const calls = [];
  hookFor(app, calls);
  app.ctx.toast = () => {};
  app.ctx.toastError = () => {};
  app.fetchMock.route('/sync/v2/mutate', () => jsonResponse({ ok: true, results: [] })); // keep the offline flush quiet, the save is local
  await site.run(app);
  await app.settle(20);
  return { app, calls, site };
}
for (const name of Object.keys(SITES)) {
  test('art-backfill: call site ' + name + ' hands the rows it saved to kjrArtBackfillRows after the save', async () => {
    const { app, calls, site } = await atSite(name, (a, c) => { a.ctx.kjrArtBackfillRows = (table, ids) => { c.push([table, plain(ids)]); return 0; }; });
    assert.ok(site.saved(app), 'the save happened');
    assert.deepEqual(calls, plain(site.calls(app)));
    assert.ok(calls.length > 0 && calls.every(([, ids]) => ids.length > 0), 'never an empty call');
  });
  test('art-backfill: call site ' + name + ' is never failed by a backfill that throws or is not there', async () => {
    const thrown = await atSite(name, (a, c) => { a.ctx.kjrArtBackfillRows = () => { c.push('called'); throw new Error('boom'); }; });
    assert.ok(thrown.calls.length > 0, 'it was reached');
    assert.ok(thrown.site.saved(thrown.app), 'the save still happened when the hook threw');
    const missing = await atSite(name, (a) => { a.ctx.kjrArtBackfillRows = undefined; });
    assert.ok(missing.site.saved(missing.app), 'and when features.js has not defined it');
  });
}

test('art-backfill: an import of sales, which are no cards, never asks for art', async () => {
  const app = await loadApp({ seed: { singles: [], slabs: [], sales: [] } });
  const calls = [];
  app.ctx.kjrArtBackfillRows = (table, ids) => { calls.push([table, plain(ids)]); return 0; };
  app.ctx.confirm = () => true;
  app.ctx.toast = () => {};
  app.fetchMock.route('/sync/v2/mutate', () => jsonResponse({ ok: true, results: [] }));
  app.document.getElementById('import-data').value = 'Product\tBuyer\tTotalCollected\tCostPrice\nEevee 173 (Sealed)\tAlex\t20\t5';
  app.document.getElementById('import-type').value = 'sales';
  app.document.getElementById('import-mode').value = 'append';
  await app.ctx.importData();
  assert.equal(app.ctx.DB.sales.length, 1, 'the sale was imported');
  assert.deepEqual(calls, [], 'and no art was asked for');
});

test('art-backfill: the real call sites queue the saved row, and an import of a lot queues nothing for it', async () => {
  const app = await loadApp({ seed: { singles: [], slabs: [] } });
  app.ctx._syncPullLoaded = true;
  app.ctx.toast = () => {};
  app.fetchMock.route('/sync/v2/mutate', () => jsonResponse({ ok: true, results: [] }));
  app.ctx.confirm = () => true;
  app.document.getElementById('import-data').value = 'Name\tSet\tLanguage\nEevee 173 (Sealed)\tSVP\tEN\nEnergy cards holo (11)\tSVP\tEN\nPikachu Promo\tSVP\tEN';
  app.document.getElementById('import-type').value = 'singles';
  app.document.getElementById('import-mode').value = 'append';
  app.fetchMock.resolve(() => new Promise(() => {})); // held: we look at the queue, not the answers
  await app.ctx.importData();
  const byName = (n) => app.ctx.DB.singles.find((r) => r.name === n).id;
  const keys = [...Object.keys(app.ctx._kjrImgQ.byKey)];
  assert.deepEqual(keys, ['single:' + byName('Eevee 173 (Sealed)')], 'only the card is queued: a lot and a numberless name have nothing to look up');
  assert.equal(app.ctx._kjrImgQ.byKey[keys[0]].bg, true);
});

// ── the start ───────────────────────────────────────────────────────────────────────────────────────
test('art-backfill: kjrStartOwnerApp arms the backfill for 12 seconds after load, behind the day\'s pass at 8, after the Dealer Desk fixture returns', async () => {
  const app = await setup(numbered(['b1']));
  const marks = app.timers.list().filter((t) => t.type === 'timeout' && (t.delay === 8000 || t.delay === 12000));
  assert.deepEqual(marks.map((t) => t.delay).sort((a, b) => a - b), [8000, 12000], 'both marks are armed at load');
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const start = src.indexOf('function kjrStartOwnerApp()');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  assert.ok(body.indexOf('if (_kjrDealerPreviewOnly()) return;') < body.indexOf('}, 12000);'), 'after the fixture guard: the Dealer Desk fixture never runs it');
  assert.ok(body.indexOf('_kjrAutoRun(); }, 8000);') < body.indexOf('}, 12000);'), 'behind the auto run');
  assert.match(body, /setTimeout\(\(\) => \{ if \(typeof kjrArtBackfill === 'function'\) kjrArtBackfill\(\); \}, 12000\);/, 'guarded: features.js loads after app.js');
  // the mark runs one pass
  const mark = marks.find((t) => t.delay === 12000);
  app.ctx.kjrArtBackfill = (() => { let n = 0; const f = () => { n++; return 0; }; f.count = () => n; return f; })();
  app.timers.invoke(mark.id);
  assert.equal(app.ctx.kjrArtBackfill.count(), 1);
  // and a real one, from the mark
  const real = await setup(numbered(['b1', 'b2']));
  real.timers.invoke(real.timers.list().find((t) => t.delay === 12000).id);
  await real.drain();
  assert.deepEqual(plain(real.ctx.DB.singles.map((r) => r.tcgdexId)), ['svp-101', 'svp-102']);
});

test('art-backfill: no other timer, auto-run mark or data row is disturbed by the new mark, and the auto run still goes through _kjrAutoRun at 8 seconds', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.match(src, /setTimeout\(\(\) => \{ _kjrAutoRun\(\); \}, 8000\);/);
  const app = await setup(numbered(['b1']));
  const delays = app.timers.list().map((t) => t.delay);
  assert.equal(delays.filter((d) => d === 8000).length, 1);
  assert.equal(delays.filter((d) => d === 12000).length, 1);
  assert.equal(delays.filter((d) => d === 5000).length >= 1, true, 'the trash purge mark is still there');
});
