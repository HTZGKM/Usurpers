const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../restaurant/static/js/restaurant-api.js'), 'utf8');

function client(response) {
  const events = [];
  const context = vm.createContext({
    document: { querySelector: () => ({content:'csrf'}), dispatchEvent: event => events.push(event.type) },
    Event, fetch: async () => response,
  });
  vm.runInContext(source, context);
  return {context, events};
}

test('an expired seating fragment alone signals session expiry', async () => {
  const {context, events} = client({ok:false, status:401});
  await assert.rejects(context.restaurantSeating(), /Could not load table service/);
  assert.deepEqual(events, ['restaurant:session-expired']);
});

test('only an unauthenticated API response signals expiry', async () => {
  for (const [status, error, expected] of [[401,'UNAUTHENTICATED',1],[403,'FORBIDDEN',0],[503,'DATABASE_BUSY',0]]) {
    const {context, events} = client({ok:false, status, headers:{get:()=>'application/json'}, json:async()=>({error})});
    await assert.rejects(context.restaurantRequest('/orders'));
    assert.equal(events.length, expected);
  }
});
