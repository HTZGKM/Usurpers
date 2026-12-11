const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = name => readFileSync(path.join(__dirname, '../restaurant/static/js/', name), 'utf8');
const section = (source, first, next) => source.slice(source.indexOf(first), source.indexOf(next));

test('one kitchen order stays in cooking until every dish is ready', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { innerHTML:'', textContent:'', dataset:{}, contains:() => false, addEventListener() {}, elements:{max_active_orders:{},expected_version:{}} });
    return elements.get(selector);
  };
  const routes = [];
  const rows = ['waiting', 'cooking', 'ready'].map((status, index) => ({
    status, item_status:status, order_stage:'cooking', order_version:1, order_id:9005, order_type:'preorder', order_item_id:index + 1, dish_id:index + 1,
    quantity:index + 1, table_id:1,
  }));
  const workspace = { querySelector:element, addEventListener() {} };
  const context = vm.createContext({
    document:{ activeElement:null, addEventListener() {} }, setInterval() {},
    esc:value => value, tableLabel:() => 'A1',
    restaurantRefreshOperations:async () => { routes.push('POST /operations/refresh'); },
    restaurantRequest:async url => {
      routes.push(url);
      return { items:url === '/kitchen/menu' ? [] : rows, settings:{max_active_orders:5,version:1,active_orders:1} };
    },
  });
  vm.runInContext(script('kitchen.js'), context);
  context.mountKitchenWorkspace(workspace)('queue', false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(routes, ['POST /operations/refresh', '/kitchen/menu', '/kitchen/queue?status=active', '/kitchen/settings']);
  for (const stage of ['waiting','ready']) {
    assert.doesNotMatch(element(`[data-kitchen-lane="${stage}"]`).innerHTML, /data-kitchen-ticket/);
    assert.equal(element(`[data-kitchen-stage="${stage}"]`).textContent, 0);
  }
  const lane = element('[data-kitchen-lane="cooking"]').innerHTML;
  assert.match(lane, /Preorder #9005/);
  assert.deepEqual([...lane.matchAll(/data-kitchen-line="(\d+)"/g)].map(match => Number(match[1])), [1,2,3]);
  assert.equal(element('[data-kitchen-stage="cooking"]').textContent, 1);
  assert.match(lane, /Mark dish ready/);
  assert.doesNotMatch(lane, /data-kitchen-step="serve"/);
  assert.equal(element('[data-kitchen-count]').textContent, '1 active order');
});

test('orders use table payment and staged preorders explain the wait', () => {
  const api = script('restaurant-api.js');
  const guest = script('guest.js');
  const context = vm.createContext({
    esc:value => value, btn:(label, action) => `<button data-action="${action}">${label}</button>`,
    pair:() => '', mealLineMarkup:line => line.name, customerBill:null,
  });
  vm.runInContext([
    section(api, 'function restaurantCanEditOrder(', 'function restaurantOrderEditor('),
    section(guest, 'function orderLines(', 'function customerPage('),
    section(guest, 'function renderSubmittedOrder(', 'function waitlistMarkup('),
  ].join('\n'), context);
  const item = { status:'waiting', dish_name:'Burger', quantity:1, estimated_ready_at:'2026-11-26 04:30:00' };
  const order = { status:'active', payment_status:'unpaid', order_type:'preorder', visit_id:5, items:[item] };
  assert.equal(context.orderLines(order)[0].progress, 'Scheduled · from 12:30');
  assert.equal(context.orderLines({ ...order, visit_id:null })[0].progress, 'Awaiting seating');
  assert.equal(context.orderLines({ ...order, items:[{ ...item, kitchen_status:'waiting' }] })[0].progress, 'Waiting for kitchen');
  const body = {};
  context.renderSubmittedOrder(body, { ...order, status:'completed', items:[{ ...item, status:'served' }] });
  assert.doesNotMatch(body.innerHTML, /pay-submitted-order/);
  context.renderSubmittedOrder(body, { ...order, visit_id:null });
  assert.doesNotMatch(body.innerHTML, /pay-submitted-order/);
});

test('the table bill includes only the open balance for the current visit', () => {
  const context = vm.createContext({ esc:value => value, btn:(label, action) => `<button data-action="${action}">${label}</button>` });
  vm.runInContext([
    section(script('guest.js'), 'function currentVisitBill(', 'function visitView('),
  ].join('\n'), context);
  const orders = [
    { order_id:9005, visit_id:5, status:'active', payment_status:'unpaid', total_amount:52 },
    { order_id:9006, visit_id:5, status:'completed', payment_status:'unpaid', total_amount:18 },
    { order_id:9007, visit_id:5, status:'completed', payment_status:'unpaid', total_amount:42 },
    { order_id:9008, visit_id:5, status:'active', payment_status:'paid', total_amount:10 },
    { order_id:9009, visit_id:4, status:'completed', payment_status:'unpaid', total_amount:65 },
    { order_id:9010, visit_id:5, status:'cancelled', payment_status:'unpaid', total_amount:20 },
  ];
  const quote = {visit_id:5, order_ids:[9005,9006,9007], total_cents:11200, can_pay:true};
  const bill = context.currentVisitBill(quote, orders);
  const frozen = context.currentVisitBill({...quote, order_ids:[9005], total_cents:5200, later_orders:true}, orders);
  assert.match(context.visitBillMarkup(frozen), /billed separately.*Pay ¥52/);
  assert.equal(bill.totalCents,11200);
  assert.deepEqual(Array.from(bill.orderIds),[9005,9006,9007]);
  assert.match(context.visitBillMarkup(bill), /3 unpaid orders for this visit.*Pay ¥112/);
  assert.match(context.visitBillMarkup({...bill, totalCents:11250}), /Pay ¥112\.5/);
  assert.equal(context.currentVisitBill(null,orders),null);
  assert.doesNotMatch(context.visitBillMarkup(context.currentVisitBill({ visit_id:5, order_ids:[], total_cents:0 },[orders[3]])),/pay-visit/);
});

test('open orders refresh when kitchen progress changes and defer updates while a dialog is open', async () => {
  const previous = { order_id:42, version:1, queued_item_count:0 };
  let summary = previous;
  let dialogOpen = false;
  let openDuringRequest = false;
  let detailReads = 0;
  const renders = [];
  const body = { renderedOrder:{ order_id:42, version:1, items:[] } };
  const context = vm.createContext({
    route:() => 'Your table', document:{ hidden:false, querySelector:() => dialogOpen },
    customerPending:false, customerLoaded:true, customerSyncError:'', customerRefreshVersion:0, customerVisit:null,
    customerQueue:null, customerBill:null, reservationFlow:false, reservationBase:'/bookings',
    state:{ bookingHistory:[], orderHistory:[previous] }, bookingRecord:row => row, activeReservation:() => false,
    app:{ querySelectorAll:() => [{ dataset:{ orderRecord:'42' }, querySelector:() => body }] },
    restaurantSeating:async () => [],
    restaurantRequest:async url => {
      if (url === '/bookings') return { bookings:[] };
      if (url === '/orders') return { orders:[summary] };
      if (url === '/waiting-queue/mine') return { queue:null };
      assert.equal(url, '/orders/42');
      detailReads++;
      if (openDuringRequest) dialogOpen = true;
      return { order:{ order_id:42, version:summary.version, items:[{ status:'waiting' }] } };
    },
    visitView:details => renders.push(details.get('42')),
  });
  vm.runInContext(section(script('guest.js'), 'const visitUpdatesAllowed =', 'async function runCustomer('), context);
  const poll = () => context.refreshCustomer({background:true});
  await poll();
  assert.equal(detailReads, 0);
  summary = { ...previous, queued_item_count:1 };
  openDuringRequest = true;
  await poll();
  assert.equal(detailReads, 1);
  assert.equal(renders.length, 0);
  assert.equal(context.state.orderHistory[0], previous);
  dialogOpen = openDuringRequest = false;
  await poll();
  assert.equal(detailReads, 2);
  assert.equal(renders.length, 1);
  assert.equal(renders[0].items[0].status, 'waiting');
  await poll();
  assert.equal(detailReads, 2);
});

test('a lost order response is recovered with its original key and draft', async () => {
  const storage = new Map();
  const calls = [];
  const api = script('restaurant-api.js');
  const context = vm.createContext({
    document:{ querySelector:() => ({textContent:JSON.stringify({account:{role:'frontdesk',username:'desk'}})}) },
    sessionStorage:{getItem:k => storage.get(k) ?? null,setItem:(k,v) => storage.set(k,v),removeItem:k => storage.delete(k)},
    window:{confirm:() => true}, crypto:{randomUUID:() => 'first-draft'},
    restaurantRequest:async (_path,fields) => {
      calls.push(fields);
      if (calls.length === 1) throw new Error('connection lost');
      if (calls.length === 2) throw Object.assign(new Error('form expired'), {status:400, csrfExpired:true});
      return {order:{order_id:17}};
    },
  });
  vm.runInContext(section(api, 'const pendingRestaurantSubmissions', 'function restaurantOrderFields('), context);
  await assert.rejects(context.restaurantSubmitOnce('/frontdesk/orders', {visit_id:4,quantity:1}), /connection lost/);
  await assert.rejects(context.restaurantSubmitOnce('/frontdesk/orders', {visit_id:4,quantity:1}), /form expired/);
  assert.equal(storage.size, 1);
  const recovered = await context.restaurantSubmitOnce('/frontdesk/orders', {visit_id:4,quantity:2});
  assert.equal(recovered.recoveredPrevious, true);
  assert.equal(recovered.order.order_id, 17);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], calls[2]);
  assert.equal(calls[2].quantity, 1);
  assert.equal(storage.size, 0);
});


test('operations refresh propagates busy errors instead of displaying stale success', async () => {
  const api = script('restaurant-api.js');
  const context = vm.createContext({restaurantRequest:async () => { throw Object.assign(new Error('busy'),{code:'DATABASE_BUSY'}); }});
  vm.runInContext(section(api,'async function restaurantRefreshOperations(', 'const pendingRestaurantSubmissions'),context);
  await assert.rejects(context.restaurantRefreshOperations(), error => error.code === 'DATABASE_BUSY');
});

test('an empty visit recovers on the next poll after the initial order read fails', async () => {
  let offline = true, renders = 0;
  const ctx = vm.createContext({
    route:()=> 'Your table', customerPage:()=>true, document:{hidden:false,querySelector:()=>null},
    reservationFlow:false, reservationBase:'/bookings', customerLoaded:false, customerPending:false,
    customerSyncError:'', customerFeedback:'', customerRefreshVersion:0, customerVisit:null, customerQueue:null, customerBill:null,
    state:{bookingHistory:[],orderHistory:[]}, editingBooking:null, show(){}, visitView(){ renders++; },
    app:{querySelectorAll:()=>[]}, restaurantSeating:async()=>[], bookingRecord:x=>x, activeReservation:()=>false,
    restaurantRequest:async url=>{
      if(url==='/orders' && offline) throw new Error('Connection interrupted.');
      return {bookings:[],orders:[],queue:null};
    },
  });
  vm.runInContext(section(script('guest.js'), 'const visitUpdatesAllowed =', 'async function runCustomer('), ctx);
  await ctx.refreshCustomer();
  assert.match(ctx.customerSyncError,/interrupted/);
  offline=false;
  await ctx.refreshCustomer({background:true});
  assert.equal(ctx.customerLoaded,true);
  assert.equal(ctx.customerSyncError,'');
  assert.equal(renders,1);
});

test('kitchen mutations lock the entire fieldset until the request finishes and unlock after failure', async () => {
  const template = readFileSync(path.join(__dirname, '../restaurant/templates/kitchen/_workspace.html'), 'utf8');
  assert.match(template, /<fieldset class="kitchen-content"[\s\S]*data-kitchen-refresh[\s\S]*data-kitchen-capacity[\s\S]*data-kitchen-lane[\s\S]*data-kitchen-category[\s\S]*<\/fieldset>/);
  const controls = { disabled:false };
  const field = { addEventListener() {} };
  let click, rejectWrite;
  const calls = [];
  const workspace = {
    querySelector: selector => selector === '.kitchen-content' ? controls : field,
    addEventListener: (_, handler) => { click = handler; },
  };
  const context = vm.createContext({
    document:{addEventListener() {}}, setInterval() {},
    restaurantRequest: url => { calls.push(url); return new Promise((_, reject) => { rejectWrite = reject; }); },
  });
  vm.runInContext(script('kitchen.js'), context);
  context.mountKitchenWorkspace(workspace);
  function press(id) {
    const button = { dataset:{kitchenItem:id,kitchenStep:'complete'}, matches:()=>false, closest:()=>null };
    return click({target:{closest:()=>button}});
  }
  const first = press('11');
  assert.equal(controls.disabled, true);
  await press('12');
  assert.deepEqual(calls, ['/kitchen/items/11/complete']);
  rejectWrite(new Error('Network interrupted'));
  await first;
  assert.equal(controls.disabled, false);
  const retry = press('12');
  assert.deepEqual(calls, ['/kitchen/items/11/complete','/kitchen/items/12/complete']);
  rejectWrite(new Error('Network interrupted'));
  await retry;
  assert.equal(controls.disabled, false);
});
