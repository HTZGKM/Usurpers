const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../restaurant/static/js/guest.js'), 'utf8');
const checks = src.slice(src.indexOf('async function checkAndSaveDetail'), src.indexOf('let bagReceiptTimer;'));
function fixture() {
  const dish = { id: 2, price: 38 };
  const feedback = [];
  const button = { disabled:false, dataset:{}, setAttribute(){}, removeAttribute(){} };
  let resolve, reject, calls = 0, saves = 0, reloads = 0;
  const ctx = vm.createContext({ detailCheck:null, detailKey:'x', menu:new Map([['x',dish]]),
    dishSheet:{open:true}, customer:{username:'A'}, app:{}, AbortSignal,
    document:{getElementById:()=>({})}, location:{reload(){reloads++;}},
    restaurantRequest(){calls++;return new Promise((yes,no)=>{resolve=yes;reject=no;});},
    saveDetailToBag(){saves++;button.dataset.added='true';button.disabled=true;},
    updateDetail(){}, syncMenuPrices(){}, dishFeedback(t){feedback.push(t);} });
  vm.runInContext(checks, ctx);
  return {ctx, dish, button, feedback, start:()=>ctx.checkAndSaveDetail(button),
    ok:(price,username='A')=>resolve({price,username}), fail:()=>reject(Error()),
    counts:()=>[calls,saves,reloads]};
}
test('two rapid saves check once and add once',async()=>{
  const t=fixture();const a=t.start(),b=t.start();t.ok(38);await Promise.all([a,b]);
  assert.deepEqual(t.counts(),[1,1,0]); assert.equal(t.button.disabled,true);
});
test('new price needs explicit confirmation; sold out cannot be added',async()=>{
  const t=fixture();let a=t.start();t.ok(49);await a;
  assert.equal(t.dish.price,49);assert.match(t.feedback[0],/changed/);
  a=t.start();t.ok(null);await a;assert.equal(t.button.disabled,true);assert.deepEqual(t.counts(),[2,0,0]);
});
test('offline, different account, and stale dish responses never add',async()=>{
  const t=fixture();let a=t.start();t.fail();await a;assert.equal(t.button.disabled,false);
  a=t.start();t.ok(38,'B');await a;assert.deepEqual(t.counts(),[2,0,1]);
  a=t.start();t.ctx.detailCheck=null;t.ok(39);await a;assert.equal(t.dish.price,38);
});
test('archived item survives restore, cannot be ordered and a reused key cannot revive it',()=>{
  const ctx=vm.createContext({});vm.runInContext(fs.readFileSync(require.resolve('../restaurant/static/js/guest-meal.js'),'utf8'),ctx);
  const menu=new Map([['burger',{id:3,key:'burger',name:'New burger',price:22}]]);
  const bag=ctx.restoreMealBag([{dishId:2,key:'burger',name:'Old burger',quantity:2,unitPrice:38,note:'No onions'}],menu);
  assert.equal(bag[0].note,'No onions');assert.ok(ctx.mealLineUnavailable(bag[0],menu));
});

test('restoring a legacy bag keeps the kitchen note and quantity at the current menu price',()=>{
  const ctx=vm.createContext({});vm.runInContext(fs.readFileSync(require.resolve('../restaurant/static/js/guest-meal.js'),'utf8'),ctx);
  const menu=new Map([['pizza',{id:4,key:'pizza',price:38,name:'Pizza'}]]);
  const [line]=ctx.restoreMealBag([{id:1,dishId:4,key:'pizza',quantity:2,note:'No onions',options:['extra-cheese'],labels:['Extra cheese'],unitPrice:44}],menu);
  assert.equal(ctx.mealTotal([line]),76);
  assert.equal(line.note,'No onions');
  assert.equal(line.quantity,2);
  assert.ok(!('options' in line) && !('labels' in line));
});
