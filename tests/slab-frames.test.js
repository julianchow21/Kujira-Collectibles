'use strict';
// v4.4: the language tag on the whale, the drawn TAG and PSA slab frames, and the set name and release year the image map may now keep with a picture.
// The sandbox has no layout, so the markup and the CSS text are pinned here and a browser pass covers what a vm cannot (computed styles, the look).
// The image map stays LOCAL ONLY (kjr_card_images), nothing here writes a data row or marks one dirty.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, makeSeed, jsonResponse, plain, ROOT } = require('./harness.js');
const V = require('./version.js');

const BASE = 'https://assets.tcgdex.net/en/swsh/swsh7/215';
const BASE2 = 'https://assets.tcgdex.net/en/base/base1/4';
const slab = (o) => Object.assign({
  id: 'slab_1', name: 'Umbreon VMAX 215/203', grader: 'PSA', grade: '10', certNo: '83143377', language: 'EN',
  costPrice: 900, marketPrice: 1380, status: 'Available', notes: '', _updatedAt: new Date().toISOString(),
}, o);
const single = (o) => Object.assign({}, makeSeed().singles[0], { tcgdexId: '' }, o);
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
// the text lines of a drawn label, in order, and one of its parts
const linesOf = (html) => {
  const m = html.match(/<span class="kjr-sl-lines">((?:<span[^>]*>[^<]*<\/span>)*)<\/span>/);
  return m ? [...m[1].matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((x) => x[1]) : null;
};
const part = (html, cls) => { const m = html.match(new RegExp('<span class="' + cls + '">([^<]*)</span>')); return m ? m[1] : null; };

// ── the language tag ───────────────────────────────────────────────────────────────────────────────────────────────────────
test('language tag: CN, ID and any other code are tagged in capitals, EN, JP, JA and blank are not', async () => {
  const { ctx } = await loadApp();
  const tag = (language) => ctx.kjrArtLangTag({ language });
  for (const [lang, code] of [['CN', 'CN'], ['cn', 'CN'], ['ID', 'ID'], [' id ', 'ID'], ['KR', 'KR'], ['TH', 'TH'], ['ENGLISH', 'ENGL'], ['Indonesian', 'INDO'], ['zh-tw', 'ZHTW']]) {
    assert.equal(tag(lang), code, JSON.stringify(lang));
  }
  for (const lang of ['EN', 'en', ' EN ', 'JP', 'jp', 'JA', 'ja', '', '   ', undefined, null, '??', '--']) assert.equal(tag(lang), '', 'plain whale: ' + JSON.stringify(lang));
  assert.equal(ctx.kjrArtLangTag(null), '');
  assert.equal(ctx.kjrArtLangTag({}), '');
  assert.equal(ctx.kjrArtNoneLabel('', 'CN'), 'No image, Chinese cards are not covered');
  assert.equal(ctx.kjrArtNoneLabel('', 'ID'), 'No image, Indonesian cards are not covered');
  assert.equal(ctx.kjrArtNoneLabel('', 'KR'), 'No image, KR cards are not covered');
  assert.equal(ctx.kjrArtNoneLabel('', ''), 'No image yet');
  assert.equal(ctx.kjrArtNoneLabel('fail', 'CN'), 'Image could not load', 'a picture that failed to load says so, whatever the language');
});

test('language tag: only a none state of a row with no id of its own carries it, for singles and slabs', async () => {
  const { ctx } = await loadApp();
  const st = (row, table) => plain(ctx.kjrArtState(row, table));
  for (const language of ['CN', 'ID', 'KR']) assert.deepEqual(st(single({ language }), 'singles'), { state: 'none', langTag: language }, 'single ' + language);
  assert.deepEqual(st(slab({ language: 'CN' }), 'slabs'), { state: 'none', langTag: 'CN' }, 'a Chinese slab is a placeholder');
  // covered languages and a plain none: no tag, as before
  for (const language of ['EN', 'JP', '', undefined]) assert.deepEqual(st(single({ language, name: 'Umbreon Custom Card' }), 'singles'), { state: 'none' }, 'covered ' + language);
  assert.deepEqual(st(slab({ name: 'Umbreon Custom Card' }), 'slabs'), { state: 'none' });
  // an id typed on the row: a Chinese row with one is looked up by it, and its miss is not a language matter
  assert.equal(st(single({ language: 'CN', tcgdexId: 'sv2a-001' }), 'singles').state, 'need');
  assert.equal(st(single({ language: 'CN', tcgdexId: 'sv2a-001' }), 'singles').langTag, undefined);
  ctx.kjrRememberCardImageMiss('sv2a-009', 'zh-tw');
  assert.deepEqual(st(single({ language: 'CN', tcgdexId: 'sv2a-009' }), 'singles'), { state: 'none' }, 'a miss for an id of its own is not tagged');
  ctx._kjrImgBroken[BASE + '/low.webp'] = true;
  ctx.kjrRememberCardImage('swsh7-215', BASE, 'en');
  assert.deepEqual(st(single({ language: 'ID', tcgdexId: 'swsh7-215' }), 'singles'), { state: 'none', why: 'fail' }, 'a failed picture is not tagged');
});

test('language tag: the whale slot carries the code and the words, EN, JP and blank keep the plain whale, a failed picture never carries one', async () => {
  const { ctx } = await loadApp();
  const slot = (st, sz) => ctx.kjrArtSlot(st, sz || 'c', 'kjr-tile-art');
  assert.equal(slot({ state: 'none', langTag: 'CN' }),
    '<span class="kjr-art kjr-tile-art kjr-art-ph kjr-art-none kjr-art-lang" data-sz="c" data-tag="CN" role="img" aria-label="No image, Chinese cards are not covered" title="No image, Chinese cards are not covered"></span>');
  assert.match(slot({ state: 'none', langTag: 'ID' }, 't'), /data-sz="t" data-tag="ID" role="img" aria-label="No image, Indonesian cards are not covered" title="No image, Indonesian cards are not covered"/);
  assert.match(slot({ state: 'none', langTag: 'KR' }), /data-tag="KR" role="img" aria-label="No image, KR cards are not covered"/);
  assert.equal(slot({ state: 'none' }), '<span class="kjr-art kjr-tile-art kjr-art-ph kjr-art-none" data-sz="c" role="img" aria-label="No image yet" title="No image yet"></span>', 'the plain whale is exactly what it was');
  assert.doesNotMatch(slot({ state: 'none', why: 'fail', langTag: 'CN' }), /kjr-art-lang|data-tag/);
  assert.match(slot({ state: 'none', why: 'fail', langTag: 'CN' }), /aria-label="Image could not load"/);
  // markup in a code cannot break out of the attribute
  assert.doesNotMatch(slot({ state: 'none', langTag: '"><b>' }), /<b>/);
  // the whole path: a Chinese single's tile, inspector art and thumbnail, and a slab's art
  const row = single({ language: 'CN', name: 'Pikachu 25' });
  assert.match(ctx.kjrTileHtml(row, 'singles', false), /kjr-tile-art kjr-art-ph kjr-art-none kjr-art-lang" data-sz="c" data-tag="CN"/);
  assert.match(ctx.kjrThumbHtml(row, 'singles'), /kjr-thumb kjr-art-ph kjr-art-none kjr-art-lang" data-sz="t" data-tag="CN"/);
  assert.match(ctx.kjrInspectArtHtml('singles', row, false), /kjr-insp-art kjr-art-ph kjr-art-none kjr-art-lang" data-sz="h" data-tag="CN"/);
  assert.match(ctx.kjrSlabArtHtml(slab({ language: 'CN' }), 'tile'), /<span class="kjr-art kjr-slab-art kjr-art-ph kjr-art-none kjr-art-lang" data-sz="c" data-tag="CN" role="img" aria-label="No image, Chinese cards are not covered"/);
  assert.match(ctx.kjrSlabArtHtml(slab({ language: 'CN' }), 'thumb'), /kjr-thumb kjr-thumb-slab kjr-g-psa kjr-art-ph kjr-art-none kjr-art-lang" data-sz="t" data-tag="CN"/);
  assert.doesNotMatch(ctx.kjrSlabArtHtml(slab({ name: 'Umbreon Custom Card' }), 'tile'), /kjr-art-lang/, 'an English slab keeps the plain whale');
});

test('language tag: kjrArtSet adds and takes off the code in place, and a settled lookup keeps it through kjrStateOf', async () => {
  const { ctx } = await loadApp();
  const cls = new Set(['kjr-art', 'kjr-art-loading']); const at = { 'aria-busy': 'true' };
  const el = {
    classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c) },
    setAttribute: (k, v) => { at[k] = String(v); }, removeAttribute: (k) => { delete at[k]; }, getAttribute: (k) => (k in at ? at[k] : null),
  };
  ctx.kjrArtSet(el, 'none', undefined, 'ID');
  assert.ok(cls.has('kjr-art-none') && cls.has('kjr-art-lang') && !cls.has('kjr-art-loading'));
  assert.deepEqual(at, { 'data-tag': 'ID', role: 'img', 'aria-label': 'No image, Indonesian cards are not covered', title: 'No image, Indonesian cards are not covered' });
  ctx.kjrArtSet(el, 'none', 'fail', 'ID');
  assert.ok(!cls.has('kjr-art-lang') && !('data-tag' in at) && at['aria-label'] === 'Image could not load');
  ctx.kjrArtSet(el, 'none', undefined, 'CN');
  ctx.kjrArtSet(el, 'loading');
  assert.ok(!cls.has('kjr-art-lang') && !cls.has('kjr-art-none') && !('data-tag' in at) && at['aria-busy'] === 'true');
  ctx.kjrArtSet(el, 'none', undefined, 'CN');
  ctx.kjrArtSet(el, 'loaded');
  assert.ok(!cls.has('kjr-art-lang') && !('data-tag' in at) && !('role' in at));
  assert.deepEqual(plain(ctx.kjrStateOf({ state: 'none', langTag: 'CN' })), { state: 'none', langTag: 'CN' });
  assert.deepEqual(plain(ctx.kjrStateOf({ state: 'none', why: 'fail' })), { state: 'none', why: 'fail' });
  assert.deepEqual(plain(ctx.kjrStateOf({ state: 'need', key: 'k' })), { state: 'need' });
});

// ── what a slab label prints ───────────────────────────────────────────────────────────────────────────────────────────────
test('slab label: TAG 10 prints name, #number, a QR block with the cert, the numeral and GEM MINT, and leaves out the set line it has no data for', async () => {
  const { ctx } = await loadApp();
  const row = slab({ grader: 'TAG', grade: '10', certNo: 'F7714103' });
  assert.deepEqual(plain(ctx.kjrSlabLabelInfo(row, { state: 'need' })), { key: 'tag', grader: 'TAG', num: '10', word: 'GEM MINT', pristine: false, name: 'UMBREON VMAX', set: '', number: '#215', variant: '', cert: 'F7714103' });
  const html = ctx.kjrSlabArtHtml(row, 'tile');
  assert.deepEqual(linesOf(html), ['UMBREON VMAX', '#215'], 'no set and no year: no such line');
  assert.equal(part(html, 'kjr-sl-mark'), 'TAG');
  assert.equal(part(html, 'kjr-sl-num'), '10');
  assert.equal(part(html, 'kjr-sl-word'), 'GEM MINT');
  assert.equal(part(html, 'kjr-sl-cert'), 'F7714103');
  assert.match(html, /<span class="kjr-sl-qr"><svg class="kjr-sl-qrc" viewBox="0 0 15 15" aria-hidden="true" focusable="false" shape-rendering="crispEdges"><path fill-rule="evenodd" d="[^"]+"\/><\/svg><span class="kjr-sl-cert">F7714103<\/span><\/span>/);
  assert.match(html, /^<span class="kjr-slab kjr-slab-tag" aria-hidden="true"><span class="kjr-slab-in"><span class="kjr-slab-label kjr-g-tag">/);
  assert.doesNotMatch(html, /<img|url\(|data:/, 'no pictures, the codes are markup');
});

test('slab label: TAG 10 PRISTINE says PRISTINE under the numeral, a plain TAG 9 says MINT', async () => {
  const { ctx } = await loadApp();
  const pristine = ctx.kjrSlabArtHtml(slab({ grader: 'TAG', grade: '10 PRISTINE', certNo: 'T1' }), 'tile');
  assert.equal(part(pristine, 'kjr-sl-num'), '10');
  assert.equal(part(pristine, 'kjr-sl-word'), 'PRISTINE');
  assert.equal(part(ctx.kjrSlabArtHtml(slab({ grader: 'TAG', grade: '9' }), 'tile'), 'kjr-sl-word'), 'MINT');
  assert.equal(plain(ctx.kjrSlabLabelInfo(slab({ grader: 'TAG', grade: '10 Pristine' }))).pristine, true);
});

test('slab label: PSA prints set, name and variant left, #number, word and numeral right, then barcode, PSA plate and cert', async () => {
  const { ctx } = await loadApp();
  const row = slab({ name: 'Charizard ex 199 RH', grader: 'PSA', grade: '10', certNo: '83143377', set: 'Scarlet & Violet 151' });
  const html = ctx.kjrSlabArtHtml(row, 'tile');
  assert.deepEqual(linesOf(html), ['SCARLET &amp; VIOLET 151', 'CHARIZARD EX', 'REVERSE HOLO']);
  assert.equal(part(html, 'kjr-sl-no'), '#199');
  assert.equal(part(html, 'kjr-sl-word'), 'GEM MT', 'PSA words a 10 GEM MT');
  assert.equal(part(html, 'kjr-sl-num'), '10');
  assert.match(html, /<span class="kjr-sl-foot"><svg class="kjr-sl-bar" viewBox="0 0 \d+ 9" preserveAspectRatio="none"[^>]*><path d="[^"]+"\/><\/svg><span class="kjr-sl-mark">PSA<\/span><span class="kjr-sl-cert">83143377<\/span><\/span>/);
  assert.match(html, /<span class="kjr-slab-label kjr-g-psa"><span class="kjr-sl-lines">/);
  const nine = ctx.kjrSlabArtHtml(slab({ grader: 'PSA', grade: '9' }), 'tile');
  assert.equal(part(nine, 'kjr-sl-word'), 'MINT');
  assert.equal(part(nine, 'kjr-sl-num'), '9');
  assert.deepEqual(linesOf(nine), ['UMBREON VMAX'], 'no set, no variant: only the name');
});

test('slab label: CGC and a bare grade take the neutral label, grader text left and the grade right, and a bare grade prints no "?"', async () => {
  const { ctx } = await loadApp();
  const cgc = ctx.kjrSlabArtHtml(slab({ grader: 'CGC', grade: '9.5' }), 'tile');
  assert.deepEqual(linesOf(cgc), ['CGC', 'UMBREON VMAX', '#215']);
  assert.equal(part(cgc, 'kjr-sl-gname'), 'CGC');
  assert.equal(part(cgc, 'kjr-sl-num'), '9.5');
  assert.equal(part(cgc, 'kjr-sl-word'), 'MINT+');
  assert.doesNotMatch(cgc, /kjr-sl-mark|kjr-sl-qr|kjr-sl-bar/, 'no TAG or PSA furniture');
  const bare = ctx.kjrSlabArtHtml(slab({ grader: '', grade: '10', name: 'Umbreon Custom Card' }), 'tile');
  assert.match(bare, /kjr-slab-label kjr-g-other/);
  assert.deepEqual(linesOf(bare), ['UMBREON CUSTOM CARD']);
  assert.doesNotMatch(bare, /kjr-sl-gname|\?/, 'no grader line, no "?"');
  assert.equal(part(bare, 'kjr-sl-num'), '10');
  assert.equal(part(bare, 'kjr-sl-word'), 'GEM MINT');
  // an unreadable grade prints "?" and no word
  const unknown = ctx.kjrSlabArtHtml(slab({ grader: 'SGC', grade: '' }), 'tile');
  assert.equal(part(unknown, 'kjr-sl-num'), '?');
  assert.doesNotMatch(unknown, /kjr-sl-word/);
});

test('slab label: the grade words are the graders\' own, a half grade takes a plus, BGS says PRISTINE and Gem Mint, an unknown grade has none', async () => {
  const { ctx } = await loadApp();
  const word = (key, num, pristine) => ctx.kjrGradeWord(key, num, !!pristine);
  assert.deepEqual(['10', '9', '8', '7', '6', '5', '4', '3', '2', '1'].map((n) => word('psa', n)), ['GEM MT', 'MINT', 'NM-MT', 'NM', 'EX-MT', 'EX', 'VG-EX', 'VG', 'GOOD', 'POOR']);
  assert.deepEqual(['10', '9.5', '9', '8.5', '8'].map((n) => word('tag', n)), ['GEM MINT', 'MINT+', 'MINT', 'NM-MT+', 'NM-MT']);
  assert.equal(word('cgc', '9.5'), 'MINT+');
  assert.equal(word('bgs', '10'), 'PRISTINE');
  assert.equal(word('bgs', '9.5'), 'GEM MINT');
  assert.equal(word('tag', '10', true), 'PRISTINE');
  assert.equal(word('psa', '10', true), 'PRISTINE', 'a pristine flag always wins (only TAG, CGC and BGS ever set it)');
  for (const n of ['?', '', 'A+', '11', '__proto__', 'constructor']) assert.equal(word('other', n), '', JSON.stringify(n));
});

test('slab label: the name is cut where the number starts, a grader and grade in it are taken out, a long one is capped, the variant is read from the name', async () => {
  const { ctx } = await loadApp();
  const name = (n, grader) => ctx.kjrSlabLabelName(n, grader || '');
  assert.equal(name('Umbreon VMAX 215/203'), 'UMBREON VMAX');
  assert.equal(name('Zapdos 42 RH'), 'ZAPDOS');
  assert.equal(name('Pikachu 25 PSA 10'), 'PIKACHU');
  assert.equal(name('PSA 10 Pikachu 25', 'PSA'), 'PIKACHU');
  assert.equal(name('Charizard Pristine TAG 10 4'), 'CHARIZARD');
  assert.equal(name('TAG Pikachu 25', 'TAG'), 'PIKACHU', 'the slab\'s own grader at the start goes');
  assert.equal(name('Pikachu & Zekrom-GX Tag Team 33', 'PSA'), 'PIKACHU & ZEKROM-GX TAG TEAM', 'a card named after a grader keeps its name when another grader graded it');
  assert.equal(name('Umbreon Custom Card'), 'UMBREON CUSTOM CARD', 'no number: the whole name');
  assert.equal(name('PSA 10'), '', 'nothing left: no line');
  assert.equal(name(''), '');
  assert.equal(name(null), '');
  const long = ctx.kjrSlabLabelName('Charizard ex Special Illustration Rare Pokemon 151 Japanese Promo 223/197');
  assert.equal(long, 'CHARIZARD EX SPECIAL ILLUSTRATION RARE POKEMON');
  const huge = ctx.kjrSlabLabelName('Supercalifragilisticexpialidocious '.repeat(8));
  assert.ok(huge.length <= 60, 'capped at 60 characters, the stylesheet cuts the rest with an ellipsis');
  const html = ctx.kjrSlabArtHtml(slab({ name: 'Charizard ex Special Illustration Rare Pokemon 151 Japanese Promo 223/197', grader: 'TAG', grade: '9' }), 'tile');
  assert.equal(linesOf(html)[0], 'CHARIZARD EX SPECIAL ILLUSTRATION RARE POKEMON', 'still one line, never wrapped');
  const variant = (n) => ctx.kjrSlabVariant(n);
  assert.equal(variant('Zapdos 42 RH'), 'REVERSE HOLO');
  assert.equal(variant('Zapdos 42 reverse holo'), 'REVERSE HOLO');
  assert.equal(variant('Charizard 4 1st Edition Shadowless'), '1ST EDITION');
  assert.equal(variant('Charizard 4 Shadowless'), 'SHADOWLESS');
  assert.equal(variant('Umbreon VMAX 215 Alt Art'), 'ALT ART');
  assert.equal(variant('Pikachu 25 Holo'), 'HOLO');
  assert.equal(variant('Rhydon 45'), '', '"rh" inside a word is not RH');
  assert.equal(variant('Umbreon VMAX 215/203'), '');
});

test('slab label: a missing cert drops the QR block and the barcode and cert (the PSA plate stays), a missing grader or number drops its line', async () => {
  const { ctx } = await loadApp();
  const tag = ctx.kjrSlabArtHtml(slab({ grader: 'TAG', grade: '10', certNo: '' }), 'tile');
  assert.doesNotMatch(tag, /kjr-sl-qr|kjr-sl-cert|<svg/, 'no cert, no QR');
  assert.equal(part(tag, 'kjr-sl-num'), '10');
  const psa = ctx.kjrSlabArtHtml(slab({ grader: 'PSA', grade: '10', certNo: '   ' }), 'tile');
  assert.doesNotMatch(psa, /kjr-sl-bar|kjr-sl-cert|<svg/);
  assert.equal(part(psa, 'kjr-sl-mark'), 'PSA', 'the plate is the grader\'s, it does not need a cert');
  assert.match(psa, /<span class="kjr-sl-foot"><span><\/span><span class="kjr-sl-mark">PSA<\/span><span><\/span><\/span>/);
  const noNumber = ctx.kjrSlabArtHtml(slab({ name: 'Umbreon VMAX', grader: 'PSA' }), 'tile');
  assert.doesNotMatch(noNumber, /kjr-sl-no/);
  assert.equal(ctx.kjrSlabLabelInfo(slab({ certNo: 'X'.repeat(40) })).cert.length, 14, 'a long cert is cut at 14');
});

test('slab label: the set and year come from the row, else from what the image map learned with the picture, and a year never sits beside another set', async () => {
  const { ctx } = await loadApp();
  ctx.kjrRememberCardImage('swsh7-215', BASE, 'en', { set: { name: 'Evolving Skies', releaseDate: '2021-08-27' } });
  ctx.kjrRememberCardImage('base1-4', BASE2, 'en', { set: { name: 'Base Set' } });
  const hit = (id) => plain(ctx.kjrArtState(slab({ tcgdexId: id }), 'slabs'));
  const info = (o, id) => plain(ctx.kjrSlabLabelInfo(slab(o), hit(id)));
  assert.equal(info({ tcgdexId: 'swsh7-215' }, 'swsh7-215').set, '2021 EVOLVING SKIES', 'learned: year first, then the set');
  assert.equal(info({ tcgdexId: 'base1-4' }, 'base1-4').set, 'BASE SET', 'a set learned without a year prints the set alone');
  assert.equal(info({ tcgdexId: 'swsh7-215', set: 'My Own Set' }, 'swsh7-215').set, 'MY OWN SET', 'the row\'s own set wins, and the learned year is not put beside it');
  assert.equal(info({ tcgdexId: 'swsh7-215', set: 'evolving skies' }, 'swsh7-215').set, '2021 EVOLVING SKIES', 'the same set by another spelling of case keeps its year');
  assert.equal(info({ tcgdexId: 'swsh7-215' }, 'nobody-1').set, '', 'no entry learned: no set line');
  assert.equal(plain(ctx.kjrSlabLabelInfo(slab({ set: 'Base Set' }), { state: 'need' })).set, 'BASE SET', 'a row set prints with no picture at all');
  assert.deepEqual(linesOf(ctx.kjrSlabArtHtml(slab({ grader: 'TAG', tcgdexId: 'swsh7-215' }), 'tile')), ['UMBREON VMAX', '2021 EVOLVING SKIES', '#215']);
  // a plain string entry (every entry before v4.4) has no set to print
  assert.equal(info({ tcgdexId: 'old-1' }, 'old-1').set, '');
});

test('slab label: every text is escaped, whatever the row, the cert and the learned set say', async () => {
  const { ctx } = await loadApp();
  ctx.kjrRememberCardImage('x-1', BASE, 'en', { set: { name: '<script>alert(1)</script> "Set"' } });
  const hostile = slab({ name: '<img src=x onerror=alert(1)> 12', grader: 'TAG', grade: '10', certNo: '"><svg onload=alert(2)>', tcgdexId: 'x-1' });
  for (const grader of ['TAG', 'PSA', 'CGC', '']) {
    const whole = ctx.kjrSlabArtHtml(Object.assign({}, hostile, { grader }), 'tile');
    const html = whole.slice(whole.indexOf('<span class="kjr-slab-label'), whole.indexOf('<span class="kjr-art ')); // the label, not the card picture after it
    assert.ok(html.length > 50, grader + ': the label was found');
    assert.doesNotMatch(html, /<img|<script|<svg onload|onerror=alert\(1\)>|<\/script>/i, grader + ': no raw tag from the row');
    assert.match(html, /&lt;IMG SRC=X ONERROR=ALERT\(1\)&gt;/, grader + ': the name, escaped');
    assert.equal((html.match(/<svg/g) || []).length, grader === 'TAG' || grader === 'PSA' ? 1 : 0, grader + ': only our own code SVG');
  }
  assert.match(ctx.kjrSlabArtHtml(hostile, 'tile'), /&lt;SCRIPT&gt;ALERT\(1\)&lt;\/SCRIPT&gt; &quot;SET&quot;/, 'the learned set is escaped too');
});

test('slab label: the QR block and the barcode are the same for the same cert, differ between certs, and are plain path data', async () => {
  const { ctx } = await loadApp();
  const d = (svg) => svg.match(/ d="([^"]*)"/)[1];
  assert.equal(ctx.kjrQrSvg('F7714103'), ctx.kjrQrSvg('F7714103'));
  assert.notEqual(d(ctx.kjrQrSvg('F7714103')), d(ctx.kjrQrSvg('F7714104')));
  assert.equal(ctx.kjrBarcodeSvg('83143377'), ctx.kjrBarcodeSvg('83143377'));
  assert.notEqual(d(ctx.kjrBarcodeSvg('83143377')), d(ctx.kjrBarcodeSvg('83143378')));
  for (const cert of ['', 'x', '<script>', 'F7714103', '9'.repeat(14)]) {
    for (const svg of [ctx.kjrQrSvg(cert), ctx.kjrBarcodeSvg(cert)]) assert.match(d(svg), /^[MhvzM0-9 -]+$/, 'numbers and path letters only: ' + cert);
  }
  assert.ok(d(ctx.kjrQrSvg('F7714103')).length < 1200, 'a few hundred characters, not a pixel dump');
  // the three finder squares are always there: ring, hole and dot at each corner
  assert.match(d(ctx.kjrQrSvg('anything')), /^M0 0h5v5h-5zM1 1v3h3v-3zM2 2h1v1h-1zM10 0h5v5h-5zM11 1v3h3v-3zM12 2h1v1h-1zM0 10h5v5h-5zM1 11v3h3v-3zM2 12h1v1h-1z/);
});

test('slab label: a placeholder filled late draws its label again from the row, so the set the lookup just learned appears', async () => {
  const row = slab({ id: 'p1', grader: 'TAG', grade: '10' });
  const { ctx } = await loadApp({ seed: makeSeed({ slabs: [row] }) });
  const label = { classList: { contains: (c) => c === 'kjr-slab-label' }, outerHTML: '<old>' };
  const slot = { getAttribute: (k) => (k === 'data-slab' ? 'p1' : null), previousElementSibling: label };
  ctx.kjrSlabLinkSet('p1', ctx.kjrSlabSig(ctx.DB.slabs[0]), 'swsh7-215');
  ctx.kjrSlabLabelRefresh(slot);
  assert.deepEqual(linesOf(label.outerHTML), ['UMBREON VMAX', '#215'], 'the picture is not known yet: no set line');
  ctx.kjrRememberCardImage('swsh7-215', BASE, 'en', { set: { name: 'Evolving Skies' } });
  ctx.kjrSlabLabelRefresh(slot);
  assert.deepEqual(linesOf(label.outerHTML), ['UMBREON VMAX', 'EVOLVING SKIES', '#215']);
  // nothing to refresh, or nothing it can find, leaves the page alone and never throws
  const other = { classList: { contains: () => false }, outerHTML: '<keep>' };
  ctx.kjrSlabLabelRefresh({ getAttribute: () => 'p1', previousElementSibling: other });
  ctx.kjrSlabLabelRefresh({ getAttribute: () => 'nobody', previousElementSibling: label });
  ctx.kjrSlabLabelRefresh({ getAttribute: () => null, previousElementSibling: label });
  ctx.kjrSlabLabelRefresh({ getAttribute: () => 'p1', previousElementSibling: null });
  assert.equal(other.outerHTML, '<keep>');
  assert.doesNotThrow(() => ctx.kjrSlabLabelRefresh(null));
});

// ── the image map keeps a set name and year with a picture ────────────────────────────────────────────────────────────────────
test('image map: an old string entry still reads, a card that names its set is kept as { b, s, y }, and a call without a set never drops it', async () => {
  const { ctx, localStorage } = await loadApp({ localStorage: { kjr_card_images: { 'old-1': BASE2 } } });
  assert.equal(ctx.kjrCardImageBase('old-1'), BASE2);
  assert.equal(ctx.kjrCardMeta('old-1'), null, 'a plain string has no set');
  assert.equal(ctx.kjrRememberCardImage('swsh7-215', BASE, 'en', { set: { id: 'swsh7', name: 'Evolving Skies', releaseDate: '2021-08-27' } }), true);
  ctx.kjrImgMapFlush();
  const stored = JSON.parse(localStorage.getItem('kjr_card_images'));
  assert.deepEqual(stored['swsh7-215'], { b: BASE, s: 'Evolving Skies', y: 2021 });
  assert.equal(stored['old-1'], BASE2, 'the old entry is untouched');
  assert.equal(ctx.kjrCardImageBase('swsh7-215'), BASE, 'the base reads out of either shape');
  assert.deepEqual(plain(ctx.kjrCardMeta('swsh7-215', 'en')), { set: 'Evolving Skies', year: '2021' });
  // a later call for the same picture with no card (the launch intro, an older caller) keeps the set, and is no write
  ctx.kjrImgMapFlush();
  assert.equal(ctx.kjrRememberCardImage('swsh7-215', BASE, 'en'), true);
  assert.equal(ctx._kjrImgDirty, false, 'nothing changed, nothing to save');
  assert.deepEqual(plain(ctx.kjrCardMeta('swsh7-215', 'en')), { set: 'Evolving Skies', year: '2021' });
  // a card with no set keeps the plain string, as before v4.4, and one that names a set later fills an old string in
  ctx.kjrRememberCardImage('plain-1', BASE2, 'en', { id: 'plain-1', name: 'Pikachu' });
  ctx.kjrRememberCardImage('plain-2', BASE2, 'en', { set: { id: 'x' } });
  ctx.kjrRememberCardImage('old-1', BASE2, 'en', { set: { name: 'Base Set' } });
  ctx.kjrImgMapFlush();
  const after = JSON.parse(localStorage.getItem('kjr_card_images'));
  assert.equal(after['plain-1'], BASE2);
  assert.equal(after['plain-2'], BASE2);
  assert.deepEqual(after['old-1'], { b: BASE2, s: 'Base Set' });
  // a set that arrives later adds its year to an entry that had a name only, and the name is kept
  ctx.kjrRememberCardImage('old-1', BASE2, 'en', { set: { releaseDate: '1999-01-09' } });
  assert.deepEqual(plain(ctx.kjrCardMeta('old-1', 'en')), { set: 'Base Set', year: '1999' });
  // the Japanese key is its own entry
  ctx.kjrRememberCardImage('SV2a-001', 'https://assets.tcgdex.net/ja/SV/SV2a/001', 'ja', { set: { name: 'ポケモンカード151' } });
  assert.equal(ctx.kjrCardMeta('SV2a-001', 'ja').set, 'ポケモンカード151');
  assert.equal(ctx.kjrCardMeta('SV2a-001', 'en'), null);
});

test('image map: what a card says is cleaned, a tampered stored entry is never handed out, and a year is a plausible one', async () => {
  const { ctx } = await loadApp({
    localStorage: { kjr_card_images: {
      'a-1': { b: 'https://evil.example/x', s: 'X' },
      'a-2': { b: BASE, s: '<script>'.repeat(30), y: 1800 },
      'a-3': { b: BASE, s: 42, y: '2021' },
      'a-4': { b: BASE, s: 'Line\nBreak\tTab' },
      'a-5': { miss: new Date().toISOString().slice(0, 10) },
      'a-6': [BASE],
    } },
  });
  assert.equal(ctx.kjrCardImageBase('a-1'), '');
  assert.equal(ctx.kjrCardMeta('a-1'), null, 'an entry whose base is not on the asset host has no meta either');
  assert.equal(ctx.kjrCardImageBase('a-2'), BASE);
  assert.equal(ctx.kjrCardMeta('a-2', 'en').set.length, 80, 'a set name is capped at 80');
  assert.equal(ctx.kjrCardMeta('a-2', 'en').year, '', '1800 is not a release year');
  assert.deepEqual(plain(ctx.kjrCardMeta('a-3', 'en')), { set: '', year: '2021' });
  assert.equal(ctx.kjrCardMeta('a-4', 'en').set, 'Line Break Tab', 'control characters become spaces');
  assert.equal(ctx.kjrCardMeta('a-5', 'en'), null);
  assert.equal(ctx.kjrCardImageMissed('a-5', 'en'), true, 'a miss is still a miss');
  assert.equal(ctx.kjrCardImageBase('a-6'), '');
  assert.equal(ctx.kjrCleanYear('2021'), 2021);
  assert.equal(ctx.kjrCleanYear(2021.5), 0);
  assert.equal(ctx.kjrCleanYear(new Date().getFullYear() + 5), 0);
  assert.equal(ctx.kjrCleanYear('21'), 0);
  assert.equal(ctx.kjrCleanYear(undefined), 0);
  assert.deepEqual(plain(ctx.kjrCardMetaFrom({ set: { name: ' Base  Set ', releaseDate: '1999-01-09' } })), { s: 'Base Set', y: 1999 });
  assert.deepEqual(plain(ctx.kjrCardMetaFrom({ set: { name: 'Base Set' }, releaseDate: '2001-05-05' })), { s: 'Base Set', y: 2001 }, 'a release date on the card itself counts');
  assert.equal(ctx.kjrCardMetaFrom({ set: { releaseDate: 'soon' } }), null);
  for (const bad of [null, undefined, 'x', 7, {}, { set: 'Base' }, { set: null }]) assert.equal(ctx.kjrCardMetaFrom(bad), null, JSON.stringify(bad));
});

test('image map: a full map drops expired misses to make room and never an entry that holds a picture, in either shape', async () => {
  const { ctx } = await loadApp();
  const m = ctx.kjrImgMapLoad();
  for (let i = 0; i < 3990; i++) m['k' + i] = i % 2 ? { b: BASE, s: 'Set ' + i } : BASE;
  for (let i = 0; i < 10; i++) m['gone' + i] = { miss: '2000-01-01' };
  assert.equal(Object.keys(m).length, 4000);
  assert.equal(ctx.kjrRememberCardImage('brand-new', BASE2, 'en', { set: { name: 'New' } }), true, 'ten expired misses made room');
  assert.equal(Object.keys(m).filter((k) => k.startsWith('gone')).length, 0);
  assert.equal(Object.keys(m).filter((k) => k.startsWith('k')).length, 3990, 'no picture entry was dropped');
  for (let i = 0; i < 9; i++) ctx.kjrRememberCardImage('fill' + i, BASE2, 'en');
  assert.equal(Object.keys(m).length, 4000);
  assert.equal(ctx.kjrRememberCardImage('one-too-many', BASE2, 'en', { set: { name: 'X' } }), false, 'full of pictures: nothing is dropped, the new one is not kept');
  assert.equal(Object.keys(m).filter((k) => k.startsWith('k')).length, 3990);
});

test('image map: another tab\'s write keeps what it knows about a set, and a miss never replaces a picture kept with its set', async () => {
  const { ctx } = await loadApp();
  ctx.kjrRememberCardImage('same-1', BASE, 'en'); // ours: the plain string, not yet written
  ctx.kjrRememberCardImage('mine-1', BASE, 'en', { set: { name: 'Mine' } });
  ctx.dispatchEvent({ type: 'storage', key: 'kjr_card_images', newValue: JSON.stringify({ 'same-1': { b: BASE, s: 'Base Set' }, 'theirs-1': BASE2 }) });
  assert.deepEqual(plain(ctx.kjrCardMeta('same-1', 'en')), { set: 'Base Set', year: '' }, 'theirs knows the set of the same picture, ours is only the string');
  assert.deepEqual(plain(ctx.kjrCardMeta('mine-1', 'en')), { set: 'Mine', year: '' }, 'ours is kept');
  assert.equal(ctx.kjrCardImageBase('theirs-1'), BASE2);
  assert.equal(ctx.kjrRememberCardImageMiss('mine-1', 'en'), false);
  assert.deepEqual(plain(ctx.kjrCardMeta('mine-1', 'en')), { set: 'Mine', year: '' });
});

test('image map: the price lane and the queue hand over the card they fetched, so its set name is kept with the picture, and no row is written', async () => {
  const { ctx, fetchMock } = await loadApp();
  const dirtyBefore = JSON.stringify(plain(ctx.DB.singles));
  fetchMock.route('/cards/base1-58', () => jsonResponse({ id: 'base1-58', image: 'https://assets.tcgdex.net/en/base/base1/58', set: { id: 'base1', name: 'Base Set' }, pricing: { tcgplayer: { holofoil: { marketPrice: 12.5 } } } }));
  const res = await ctx.fetchPriceFromTcgdex({ name: 'Pikachu 58', language: 'EN', tcgdexId: 'base1-58' });
  assert.equal(res.priceUsd, 12.5, 'the price result is what it was');
  assert.deepEqual(plain(ctx.kjrCardMeta('base1-58', 'en')), { set: 'Base Set', year: '' });
  fetchMock.route('/cards/swsh7-215', () => jsonResponse({ id: 'swsh7-215', image: BASE, set: { name: 'Evolving Skies' } }));
  await ctx.kjrImgRun({ key: 'swsh7-215', tcg: 'swsh7-215', lang: 'en' }, []);
  assert.deepEqual(plain(ctx.kjrCardMeta('swsh7-215', 'en')), { set: 'Evolving Skies', year: '' });
  fetchMock.route('/cards/nosets-1', () => jsonResponse({ id: 'nosets-1', image: BASE2 }));
  await ctx.kjrImgRun({ key: 'nosets-1', tcg: 'nosets-1', lang: 'en' }, []);
  ctx.kjrImgMapFlush();
  assert.equal(JSON.parse(ctx.localStorage.getItem('kjr_card_images'))['nosets-1'], BASE2, 'a card with no set stays a plain string');
  assert.equal(JSON.stringify(plain(ctx.DB.singles)), dirtyBefore, 'the map is local only, no data row changed');
});

// ── the styles, pinned as text ──────────────────────────────────────────────────────────────────────────────────────────────
test('slab css: the case is a size container, the drawing is in cqw, and every colour in the new rules is a token', () => {
  const start = css.indexOf('/* ── Drawn slabs (v4.4) ──');
  const end = css.indexOf('@media(hover:hover){', start);
  assert.ok(start > 0 && end > start, 'the slab block is in place');
  const block = css.slice(start, end);
  assert.match(block, /\.kjr-slab\{position:relative;display:flex;container-type:inline-size;width:62%;aspect-ratio:0\.62;/);
  assert.match(block, /\.kjr-slab-in\{[^}]*margin:3\.4cqw;padding:3\.2cqw;/);
  assert.match(block, /\.kjr-slab-label\{[^}]*height:32cqw;[^}]*font-size:5\.2cqw;/);
  assert.match(block, /\.kjr-slab-label\.kjr-g-psa\{[^}]*height:34cqw;[^}]*border:0\.9cqw solid var\(--kjr-gc\);background:var\(--slab-paper\);color:var\(--slab-ink\)/);
  assert.match(block, /\.kjr-slab-label\.kjr-g-tag\{[^}]*background:var\(--slab-tag-black\);color:var\(--kjr-gc\)\}/);
  assert.match(block, /\.kjr-slab-label\.kjr-g-tag::before\{[^}]*border:max\(0\.5px,0\.5cqw\) solid var\(--kjr-gc\)/, 'TAG\'s thin white rule');
  assert.match(block, /\.kjr-slab-art\{[^}]*background:var\(--slab-mat\)\}/);
  assert.match(block, /\.kjr-slab-art \.kjr-card-img\{object-fit:contain\}/, 'the card is contained in its recess, never cut');
  assert.doesNotMatch(block.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'no raw colour in the slab rules, tokens only');
  // the thumbnail strip and the tag
  const thumbs = css.slice(css.indexOf('/* Slab thumbnails (v4.4)'), css.indexOf('/* Room for the 39px thumbnail'));
  assert.ok(thumbs.length > 100);
  assert.match(thumbs, /\.kjr-thumb-slab\.kjr-g-tag::before\{background:var\(--slab-tag-black\);box-shadow:inset 0 0 0 1px var\(--kjr-gc\)\}/);
  assert.match(thumbs, /\.kjr-thumb-slab\.kjr-g-psa::before\{background:var\(--slab-paper\);box-shadow:inset 0 0 0 1px var\(--kjr-gc\)\}/);
  assert.doesNotMatch(thumbs.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'no raw colour in the thumbnail rules');
  // the inspector gives the slab more room, the phone block shrinks the strip after the base rule
  assert.match(css, /\.kjr-insp-stage \.kjr-slab\{width:50%\}/);
  assert.ok(css.lastIndexOf('.kjr-thumb-slab::before{height:5px}') > css.indexOf('.kjr-thumb-slab::before{content:"";'), 'the phone strip comes after the base strip');
  // the holo block still targets the slab itself, which is where the sheen and the lean are drawn
  assert.ok(css.includes('.ov-top .kjr-slab::before,.kjr-insp-card::before,.kjr-insp-slabwrap .kjr-slab::before{'), 'the holo overlay and the lean are on .kjr-slab itself, not on a part of it');
});

test('slab css: the new tokens are in the theme blocks, the glints change with the theme and the physical parts do not', () => {
  const dark = css.slice(css.indexOf(':root{'), css.indexOf('\nhtml.light{'));
  const light = css.slice(css.indexOf('\nhtml.light{'), css.indexOf('\nbody{font-family'));
  for (const t of ['--slab-glass-edge', '--slab-glass-a', '--slab-glass-b', '--slab-glass-hi', '--slab-glass-lo', '--slab-holder-top', '--slab-holder-bot', '--slab-mat', '--slab-tag-black', '--slab-paper', '--slab-ink', '--slab-psa-blue', '--slab-plate-top', '--slab-plate-bot', '--font-slab']) {
    assert.ok(dark.includes(t + ':'), t + ' is in the dark block');
  }
  for (const t of ['--slab-glass-edge', '--slab-glass-a', '--slab-glass-b', '--slab-glass-hi', '--slab-glass-lo']) assert.ok(light.includes(t + ':'), t + ' changes in the light block');
  for (const t of ['--slab-holder-top', '--slab-mat', '--slab-tag-black', '--slab-paper', '--slab-ink', '--slab-psa-blue']) assert.ok(!light.includes(t + ':'), t + ' is a physical part, the same in both themes');
});

// ── the build ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Reads the build from tests/version.js (v4.6), so a ship edits that one file and not this test. navigation.test.js and sw-update.test.js pin the page and the
// worker each once, this one checks the page, the worker and the pin file agree with each other, and that no app asset still carries an earlier build.
test('version: the page, the worker and the pin file agree on the build', () => {
  assert.equal(V.BADGE, 'v' + V.VERSION + ' (' + V.BADGE_DATE + ')');
  assert.equal(V.RELEASE, 'kujira-collectibles@' + V.VERSION);
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(html, new RegExp('id="app-ver"[^>]*>' + V.escapeRegExp(V.BADGE) + '<'));
  assert.ok(html.includes("release: '" + V.RELEASE + "'"), 'the Sentry release');
  assert.match(sw, new RegExp("^const CACHE = '" + V.escapeRegExp(V.CACHE) + "';$", 'm'));
  for (const a of V.ASSETS) {
    assert.ok(html.includes(V.tag(a)), a + ' tag');
    assert.ok(sw.includes("'./" + V.tag(a) + "'"), a + ' precached at ' + V.VERSION);
    for (const [where, text] of [['index.html', html], ['sw.js', sw]]) {
      const tags = text.match(new RegExp(V.escapeRegExp(a) + '\\?v=[0-9.]+', 'g')) || [];
      assert.ok(tags.length > 0 && tags.every((t) => t === V.tag(a)), where + ' carries only ' + V.tag(a) + ' for ' + a + ', found: ' + tags.join(', '));
    }
  }
});
