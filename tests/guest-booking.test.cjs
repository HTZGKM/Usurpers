const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = name => readFileSync(path.join(__dirname, '../restaurant/static/js/', name), 'utf8');
const guest = script('guest.js');
const take = (source, first, next) => source.slice(source.indexOf(first), source.indexOf(next));

function guestBooking(request) {
  const draft = { date: '2048-02-20', time: '1', guests: 2, table: 'A1' };
  const pending = { booking_date: draft.date, time_slot_id: draft.time, party_size: 2, table_id: 1,
    idempotency_key: 'original-attempt' };
  const persisted = [];
  const context = vm.createContext({
    reservationFlow: false, reservationBase: '/bookings',
    restaurantRequest: request, state: { draft }, pendingCreation: pending,
    editingBooking: null, editConflict: null, customerFeedback: '', customerRefreshVersion: 4,
    customerLoaded: false, focusedBookingId: null, app: { querySelector: () => null },
    tableIds: { A1: 1, A2: 2 }, tableLabel: id => 'A' + id, slots: { '1': '11:00-14:00' },
    bookingLabels: { booked: 'Reserved' },
    persist() { persisted.push(context.pendingCreation); },
  });
  vm.runInContext([
    take(guest, 'function bookingRecord(', 'function orderLines('),
    take(guest, 'function reservationFields(', 'function guestStatus('),
  ].join('\n'), context);
  const booking = { booking_id: 12, booking_date: draft.date, time_slot: '11:00-14:00', table_id: 1,
    party_size: 2, status: 'booked', version: 1 };
  return { context, draft, pending, persisted, booking };
}

test('a lost response remains recoverable after changing the draft to a new table', async () => {
  const calls = [];
  const fixture = guestBooking(async (url, fields) => {
    calls.push({ url, fields });
    if (calls.length === 1) throw new Error('The response was lost');
    return { booking: fixture.booking };
  });
  const { context, draft, pending, persisted } = fixture;
  await assert.rejects(context.resolveReservationCreation(), /Recover reservation/);
  assert.equal(context.pendingCreation, pending);
  draft.table = 'A2';
  await context.resolveReservationCreation();
  assert.deepEqual(calls, [
    { url: '/bookings', fields: pending },
    { url: '/bookings', fields: pending },
    { url: '/bookings/12/edit', fields: undefined },
  ]);
  assert.equal(context.state.booking.table, 'A1');
  assert.equal(context.editingBooking.version, 1);
  assert.equal(context.state.draft.table, 'A2');
  assert.equal(context.customerRefreshVersion, 5);
  assert.equal(context.pendingCreation, null);
  assert.deepEqual(persisted, [null]);
});

test('a lost details response keeps the same creation key for recovery', async () => {
  const fixture = guestBooking(async (url) => {
    if (url.endsWith('/edit')) throw new Error('Details unavailable');
    return { booking: fixture.booking };
  });
  await assert.rejects(fixture.context.resolveReservationCreation(), /was saved/);
  assert.equal(fixture.context.pendingCreation, fixture.pending);
});

test('an edit conflict loads the latest version while keeping the guest draft', async () => {
  const fixture = guestBooking(async () => ({ booking: { ...fixture.booking, table_id: 2, version: 2 } }));
  fixture.context.editingBooking = fixture.context.bookingRecord(fixture.booking);
  await fixture.context.loadCustomerEditConflict();
  assert.equal(fixture.context.editingBooking.version, 1);
  assert.equal(fixture.context.editConflict.latest.version, 2);
  assert.match(fixture.context.editConflict.message, /Table A2/);
  assert.equal(fixture.context.state.draft, fixture.draft);
  assert.equal(fixture.context.state.draft.table, 'A1');
});

test('a booking race tells the guest to choose another table', async () => {
  const context = vm.createContext({
    URLSearchParams,
    document: { querySelector: () => ({ content: 'csrf' }) },
    fetch: async () => ({
      ok: false, status: 409, headers: { get: () => 'application/json' },
      json: async () => ({ error: 'TABLE_UNAVAILABLE' }),
    }),
  });
  vm.runInContext(take(script('restaurant-api.js'), 'const restaurantCsrf', 'async function restaurantSeating'), context);
  await assert.rejects(context.restaurantRequest('/bookings', {}), {
    status: 409, code: 'TABLE_UNAVAILABLE', message: 'That table was just reserved. Choose another table.',
  });
});

test('arrival-time buttons group lunch and dinner and stay in place during table refreshes', () => {
  function timeGroup(name) {
    const grid = { innerHTML: '' };
    return { dataset: { arrivalGroup: name }, hidden: true, querySelector: () => grid, grid };
  }
  const lunch = timeGroup('lunch');
  const dinner = timeGroup('dinner');
  const picker = { dataset: {}, contains: () => false, querySelectorAll: () => [lunch, dinner] };
  const context = vm.createContext({ document: { activeElement: null }, picker });
  vm.runInContext([
    take(guest, 'const esc =', 'const pair ='),
    take(guest, 'function renderArrivalTimes(', 'function syncDraft('),
  ].join('\n'), context);
  const times = ['11:45', '12:00', '17:00', '17:15'];
  context.renderArrivalTimes(picker, times);
  assert.equal(lunch.hidden, false);
  assert.equal(dinner.hidden, false);
  assert.match(lunch.grid.innerHTML, /type="button"[^>]*data-action="time:11:45"[^>]*aria-pressed="false"/);
  assert.doesNotMatch(lunch.grid.innerHTML, /17:00/);
  assert.match(dinner.grid.innerHTML, /17:00.*17:15/);
  dinner.grid.innerHTML = dinner.grid.innerHTML.replace('aria-pressed="false"', 'aria-pressed="true"');
  context.renderArrivalTimes(picker, times);
  assert.match(dinner.grid.innerHTML, /time:17:00"[^>]*aria-pressed="true"/);
  context.renderArrivalTimes(picker, ['17:15']);
  assert.equal(lunch.hidden, true);
  assert.equal(dinner.hidden, false);
  assert.doesNotMatch(dinner.grid.innerHTML, /17:00/);
});

test('a late availability poll cannot clear a newer party size or replace its tables', async () => {
  const pending = [];
  let renders = 0;
  const context = vm.createContext({
    state: { draft: { date: '2048-02-20', time:'1', guests: 2 } },
    reservationFlow: false, editingBooking: null,
    restaurantQuery: (_, fields) => String(fields.party_size),
    restaurantRequest: () => new Promise(resolve => pending.push(resolve)),
    app: { querySelector: () => true }, syncDraft: () => renders++,
  });
  vm.runInContext(take(guest, 'let lastAvailability =', 'let customerPending =') +
    take(guest, 'function syncAvailability(', 'function prettyDate('), context);
  const initial = context.syncAvailability();
  pending.shift()({tables:[{table_id:1}]});
  await initial;
  const oldPoll = context.syncAvailability(true, true);
  assert.equal(vm.runInContext('availabilityReady()', context), true);
  context.state.draft.guests = 6;
  const next = context.syncAvailability();
  assert.equal(vm.runInContext('availabilityReady()', context), false);
  const [oldResponse, newestResponse] = pending.splice(0);
  newestResponse({tables:[{table_id:5}]});
  await next;
  oldResponse({tables:[]});
  await oldPoll;
  assert.deepEqual(Array.from(vm.runInContext('lastAvailability.tables', context)), [5]);
  const unchanged = context.syncAvailability(true, true);
  pending.shift()({tables:[{table_id:5}]});
  await unchanged;
  assert.equal(renders, 2);
});
