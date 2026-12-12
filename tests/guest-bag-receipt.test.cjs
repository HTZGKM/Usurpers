const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../restaurant/static/js/guest.js'), 'utf8');
const saveFunctions = source.slice(source.indexOf('let bagReceiptTimer;'), source.indexOf('function mealLineMarkup('));
const dish = { key: 'pizza', name: 'Margherita', note: '', options: [] };

function menuWithPizza(quantity, editing = false, timers) {
  const state = { bag: [{ ...dish, id: 1, quantity }] };
const classes = new Set();
  const receipt = {
    textContent: '', isConnected: true, classes,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
  };
  const button = { disabled: false, dataset: {} };
  const dialog = Object.assign(new EventTarget(), { open: true, querySelector: () => button });
  const context = vm.createContext({
    state, dishSheet: dialog, app: { querySelector: () => receipt },
    detailLine: () => ({ ...dish, quantity: 2 }), detailLineId: editing ? 1 : null,
reduce: { matches: false },
    positionBagNotice() {}, leaveDetail() {}, show() {}, persist() {}, dishFeedback() {}, clearTimeout() {},
    setTimeout(fn, ms) { if (timers) timers.push([fn, ms]); },
  });
  vm.runInContext(readFileSync(path.join(__dirname, "../restaurant/static/js/guest-meal.js"), "utf8"), context);
  vm.runInContext(saveFunctions, context);
  context.saveDetailToBag();
  return { state, receipt, button, close() {
    dialog.open = false;
    dialog.dispatchEvent(new Event('close'));
  } };
}

test('adding a matching dish announces only the newly added quantity after returning to the menu', () => {
  const { state, receipt, button, close } = menuWithPizza(3);
  assert.equal(state.bag[0].quantity, 5);
  assert.equal(receipt.textContent, '');
  assert.equal(button.disabled, true);
  close();
  assert.equal(receipt.textContent, 'Added 2 × Margherita to your bag.');
});

test('editing an existing line or exceeding the quantity limit does not announce a successful add', () => {
  for (const menu of [menuWithPizza(3, true), menuWithPizza(99)]) {
    menu.close();
    assert.equal(menu.receipt.textContent, '');
  }
});

test('the receipt slides out before its text is cleared', () => {
  const timers = [];
  const { receipt, close } = menuWithPizza(1, false, timers);
  close();
  assert.equal(receipt.textContent, 'Added 2 × Margherita to your bag.');
  assert.deepEqual([...receipt.classes], []);
  assert.equal(timers[0][1], 6500);
  timers[0][0]();
  assert.equal(receipt.textContent, 'Added 2 × Margherita to your bag.');
  assert.deepEqual([...receipt.classes], ['is-leaving']);
  assert.equal(timers[1][1], 280);
  timers[1][0]();
  assert.equal(receipt.textContent, '');
  assert.deepEqual([...receipt.classes], []);
});
