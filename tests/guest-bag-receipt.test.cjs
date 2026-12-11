const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../restaurant/static/js/guest.js'), 'utf8');
const saveFunctions = source.slice(source.indexOf('let bagReceiptTimer;'), source.indexOf('function mealLineMarkup('));
const dish = { key: 'pizza', name: 'Margherita', note: '', options: [] };

function menuWithPizza(quantity, editing = false) {
  const state = { bag: [{ ...dish, id: 1, quantity }] };
  const receipt = { textContent: '', isConnected: true };
  const button = { disabled: false, dataset: {} };
  const dialog = Object.assign(new EventTarget(), { open: true, querySelector: () => button });
  const context = vm.createContext({
    state, dishSheet: dialog, app: { querySelector: () => receipt },
    detailLine: () => ({ ...dish, quantity: 2 }), detailLineId: editing ? 1 : null,
    positionBagNotice() {}, leaveDetail() {}, show() {}, persist() {}, dishFeedback() {}, clearTimeout() {}, setTimeout() {},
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
