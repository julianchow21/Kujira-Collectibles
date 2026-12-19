'use strict';
// v4.7: a quantity written "x 3" beside a card number. The card number must stay in the name, and only the x-quantity counts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./harness.js');

test('Quick Entry quantity: "x 3" after a card number is the quantity, the number stays in the name', async () => {
  const { ctx } = await loadApp();
  const cases = [
    ['Pikachu 25 x 3 $9', 3, 'Pikachu 25'],
    ['Pikachu 25 x3 $9', 3, 'Pikachu 25'],
    ['Pikachu 25 X 3 $9', 3, 'Pikachu 25'],
    ['3x Pikachu 25 $9', 3, 'Pikachu 25'],
    ['3 x Charizard 4', 3, 'Charizard 4'],
    ['Charizard ex 125 $5', 1, 'Charizard ex 125'],
  ];
  for (const [line, qty, name] of cases) {
    const p = ctx.parseSmartLine(line);
    assert.equal(p.qty, qty, line + ' qty');
    assert.match(p.name, new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), line + ' name');
  }
  const p = ctx.parseSmartLine('Pikachu 25 x 3 $9');
  assert.equal(p.costSplit.qty, 3);
  assert.equal(p.costSplit.total, 9);
});
