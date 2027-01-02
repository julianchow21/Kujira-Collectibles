'use strict';
// PKMN-101: a default date is the device's LOCAL day. Between midnight and 08:00 in Singapore the UTC date is still yesterday.
process.env.TZ = 'Asia/Singapore';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./harness.js');
const { setClock } = require('./clock.js');

const ONE_AM = '2027-01-01T17:00:00Z'; // 01:00 in Singapore on 02/01/2027
const TODAY = '2027-01-02';
const TODAY_TEXT = '2 Jan 2027';

async function at1am(seed) {
  const app = await loadApp(seed ? { seed } : undefined);
  setClock(app, ONE_AM);
  return app;
}
const single = { id: 's1', name: 'Pikachu 25', status: 'Available', qty: 1, costPrice: 5, _serverVersion: 1 };

test('Mark as Sold opens on the Singapore date', async () => {
  const app = await at1am({ singles: [single] });
  await app.ctx.markStatus('singles', 's1', 'Sold');
  assert.equal(app.document.getElementById('qs-date').value, TODAY);
});

for (const [name, open] of [['ETB', 'kjrOpenEtbModal'], ['Booster Box', 'kjrOpenBbModal'], ['Booster Pack', 'kjrOpenBpModal'],
  ['eBay purchase', 'kjrOpenEbayModal']]) {
  test('a new ' + name + ' form opens on the Singapore date', async () => {
    const app = await at1am();
    app.ctx[open]();
    assert.match(app.document.getElementById('kjr-modal-fields').innerHTML, new RegExp('data-k="date" type="date" value="' + TODAY + '"'));
  });
}

test('completing an eBay purchase dates the new stock on the Singapore date', async () => {
  const app = await at1am({ singles: [], ebayPurchases: [{ id: 'p1', product: 'Synthetic card', status: 'Shipping to Singapore', totalSgd: 20, _serverVersion: 1 }] });
  app.ctx.kjrOpenCompleteModal('p1');
  await app.ctx.kjrConfirmCompletion();
  assert.equal(app.ctx.DB.singles.length, 1);
  assert.equal(app.ctx.DB.singles[0].datePurchased, TODAY_TEXT);
});

test('the Add Sale form opens on the Singapore date', async () => {
  const app = await at1am();
  app.ctx.openAddSale();
  assert.equal(app.ctx.toDateMmmYyyy(app.document.getElementById('msa-date').value), TODAY_TEXT);
});

test('the daily auto version is named for the Singapore date', async () => {
  const app = await at1am({ singles: [single] });
  await app.ctx.maybeRunDailyAutoVersion();
  assert.equal(app.localStorage.getItem('pokeinv_last_auto_version_date'), TODAY);
});
