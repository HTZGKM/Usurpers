const assert = require("node:assert/strict");
const test = require("node:test");
require("../restaurant/static/js/dining-knowledge.js");
require("../restaurant/static/js/dining-planner.js");
const {parse, meal} = globalThis.DiningPlanner;
const today = "2026-12-31";

test("signed-out visitors get local answers without requesting remote interpretation", async () => {
  let calls = 0;
  globalThis.restaurantRequest = async () => { calls++; return {plan:{intent:"info",topic:"hours"}}; };
  try {
    assert.equal((await parse("unrecognised phrase",{today,signedIn:false})).intent,"help");
    assert.equal((await parse("Can you deliver?",{today,signedIn:false})).intent,"info");
    assert.equal(calls,0);
    assert.equal((await parse("unrecognised phrase",{today,signedIn:true})).intent,"info");
    assert.equal(calls,1);
  } finally {
    delete globalThis.restaurantRequest;
  }
});

test("restaurant-local day, Chinese and English party sizes and time", async () => {
  for (const text of ["明天晚上六点半，订两位", "Tomorrow at 18:30 for two"]) {
    assert.deepEqual(await parse(text, {today}), {intent:"booking", date:"2027-01-01", time:"18:30", guests:2});
  }
  assert.deepEqual(await parse("3 guests",{today,intent:"meal"}), {intent:"meal",guests:3});
  assert.equal((await parse("明天",{today})).guests, undefined);
  assert.equal((await parse("周六晚上六点订位",{today})).date, "2027-01-02");
});

test("total budget, per-person budget, dietary constraints and missing party", async () => {
  assert.deepEqual(await parse("¥100 for two, preferably pizza"), {intent:"meal",guests:2,budget:100,preference:"pizza"});
  assert.deepEqual(await parse("三位，人均五十元，披萨"), {intent:"meal",guests:3,budget:150,preference:"pizza"});
  assert.equal((await parse("人均50元")).budget, undefined);
  assert.equal((await parse("two guests, no pork, budget 120")).preference, "restricted");
  assert.equal((await parse("预算-10元")).budget,undefined);
  assert.equal((await parse("two people, budget $100")).budget,undefined);
});

test("knowledge and unsupported questions fall back without inventing restaurant details", async () => {
  assert.match((await parse("有外卖吗")).answer,/建设/);
  assert.match((await parse("Where is the restaurant located?")).answer,/preview/);
  assert.equal((await parse("天气如何")).intent,"help");
  assert.equal((await parse("I have a nut allergy")).intent,"info");
});

const catalog = [
  {key:"b",category:"burger",price:38}, {key:"p",category:"pizza",price:58.5},
  {key:"s",category:"sides",price:18}, {key:"d",category:"drinks",price:12.25},
  {key:"gone",category:"pizza",price:1,sold:true},
];
test("off-premises requests only return the restaurant's published service notice", async () => {
  for (const text of [
    "Can you deliver a pizza for two for ¥100?",
    "Get a burger delivered on a budget of 50 yuan",
    "Take-away pizzas, budget ¥80", "I'm ordering take out for 3 guests",
    "Two burgers to go", "I want to pick up a pizza",
    "帮我点100元的外卖披萨", "预订两位，改成打包",
  ]) {
    const result = await parse(text,{intent:"meal",guests:2,today});
    const lang = /[\u3400-\u9fff]/.test(text) ? "zh" : "en";
    assert.deepEqual(result, {intent:"info",answer:globalThis.DiningKnowledge.delivery[lang]},text);
  }
  assert.equal((await parse("I want to go to Double Portion tomorrow for two")).intent,"booking");
});
test("budget recommendations derive from currently available items and can share a pizza", () => {
  assert.deepEqual(meal(catalog,{budget:90,guests:2,preference:"pizza"}),
    {lines:[{key:"p",quantity:1},{key:"s",quantity:1},{key:"d",quantity:1}],total:88.75});
  assert.equal(meal(catalog,{budget:58.49,guests:2,preference:"pizza"}).lines.length,0);
  assert.equal(meal(catalog,{budget:120,guests:2,preference:"restricted"}).lines.length,0);
  for (let guests=1; guests<=6; guests++) {
    for (let budget=25; budget<=300; budget+=5) {
      const result = meal(catalog,{guests,budget});
      assert.ok(result.total <= budget);
      assert.equal(result.total, result.lines.reduce((sum, line) => sum + catalog.find(d=>d.key===line.key).price*line.quantity,0));
    }
  }
});
