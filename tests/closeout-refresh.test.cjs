const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../restaurant/static/js/closeout.js"), "utf8");
const settle = () => new Promise(resolve => setImmediate(resolve));

function checklist(request) {
  const document = {hidden: false};
  function element() {
    const fields = new Map();
    const events = {};
    return {
      dataset: {}, isConnected: true, textContent: "", elements: {reason: {value: ""}},
      querySelector(selector) {
        if (!fields.has(selector)) fields.set(selector, element());
        return fields.get(selector);
      },
      addEventListener(type, handler) { events[type] = handler; },
      click() { this.focus(); return events.click(); },
      focus() { document.activeElement = this; },
      reset() { this.elements.reason.value = ""; },
      contains() { return Boolean(document.activeElement); },
      toggleAttribute() {}, replaceChildren() {}, append() {},
    };
  }
  const panel = element();
  let poll;
  vm.runInNewContext(source + "\nmountShiftCloseout(panel, () => {})(true);", {
    document, panel, tableLabel: String,
    setInterval: handler => { poll = handler; },
    restaurantRequest: request,
  });
  return {panel, find: name => panel.querySelector("[data-closeout-" + name + "]"), poll};
}

const open = {business_date: "2026-12-01", can_sign: true, revision: "first",
  state: "open", show_reminder: true, items: [], carryovers: [], record: null};

test("polling resumes after sign-off and displays the next day while staff focus stays in the panel", async () => {
  let current = open;
  let reads = 0;
  const {panel, find, poll} = checklist(async (url, fields) => {
    if (fields) current = {...open, state: "complete"};
    else reads++;
    return {closeout: current};
  });
  await settle();
  find("complete").click();
  await settle();
  assert.match(find("feedback").textContent, /signed off/i);
  panel.open = false;
  find("summary").focus();
  current = {...open, business_date: "2026-12-02", revision: "next-day"};
  poll();
  await settle();
  assert.equal(reads, 2);
  assert.match(find("summary").textContent, /2026-12-02/);
  assert.equal(panel.open, true);
});

test("a failed sign-off permits fresh reads and requires explicit review before another write", async () => {
  let accepted = false;
  let reads = 0;
  const {find, poll} = checklist(async (url, fields) => {
    if (fields && !accepted) throw Error("Shift changed.");
    if (!fields) reads++;
    return {closeout: open};
  });
  await settle();
  find("complete").click();
  await settle();
  accepted = true;
  poll();
  await settle();
  assert.equal(reads, 2);
  assert.match(find("feedback").textContent, /Shift changed/);
  assert.equal(find("complete").disabled, true);
  await find("refresh").click();
  assert.equal(find("feedback").textContent, "");
  assert.equal(find("complete").disabled, false);
});
