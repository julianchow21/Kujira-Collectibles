'use strict';
// PKMN-113: a declined one-time prompt stays declined. Both saved 'skipped' and read only '1', so they asked again on every load.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain, syncSuccessResponse } = require('./harness.js');

const PROMPTS = {
  packs: { run: 'kjrMigrateBoxesToPacks', key: 'kjr_packs_migrated_v1',
    seed: { boosterBoxes: [{ id: 'b1', product: 'Synthetic booster pack', status: 'Unopened Stock', qty: 1, totalPrice: 6, _serverVersion: 1 }], boosterPacks: [] },
    applied: (db) => assert.deepEqual(plain([db.boosterBoxes.length, db.boosterPacks.map((r) => r.id)]), [0, ['b1']]) },
  slabNames: { run: 'kjrReparseSlabNames', key: 'kjr_slab_reparse_v1',
    seed: { slabs: [{ id: 's1', name: 'Serperior ex 164 tag 10 Z4006099', grader: '', grade: '', certNo: '', status: 'Available', _serverVersion: 1 }] },
    applied: (db) => { assert.equal(db.slabs[0].grader, 'TAG'); assert.doesNotMatch(db.slabs[0].name, /tag 10/i); } },
};

async function load(prompt, answer, storage) {
  const app = await loadApp(storage ? { seed: null, storage } : { seed: prompt.seed });
  app.fetchMock.route('/sync/v2/mutate', (_url, options) => syncSuccessResponse(options));
  app.ctx.toast = () => {};
  app.asked = 0;
  app.ctx.kjrConfirm = async () => { app.asked++; return answer; };
  await app.ctx[prompt.run]();
  return app;
}

for (const [name, prompt] of Object.entries(PROMPTS)) {
  test(name + ': declining stops the prompt on the next load', async () => {
    const first = await load(prompt, false);
    assert.equal(first.asked, 1);
    assert.equal(first.localStorage.getItem(prompt.key), 'skipped');
    const next = await load(prompt, false, first.localStorage);
    assert.equal(next.asked, 0);
  });

  test(name + ': accepting applies the change and does not ask again', async () => {
    const first = await load(prompt, true);
    assert.equal(first.asked, 1);
    prompt.applied(first.ctx.DB);
    assert.equal(first.localStorage.getItem(prompt.key), '1');
    const next = await load(prompt, true, first.localStorage);
    assert.equal(next.asked, 0);
  });

  // kjrConfirm answers a second question "no" without showing it, that must not count as the owner declining
  test(name + ': with another question on screen it neither asks nor records an answer', async () => {
    const app = await loadApp({ seed: prompt.seed });
    app.document.getElementById('kjr-confirm-dialog').open = true;
    let asked = 0;
    app.ctx.kjrConfirm = async () => { asked++; return false; };
    await app.ctx[prompt.run]();
    assert.equal(asked, 0);
    assert.equal(app.localStorage.getItem(prompt.key), null);
  });
}
