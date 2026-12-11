/* Connect reviewed suggestions to the existing guest drafts. Booking and order
   submission remain in their respective forms. */
(() => {
  if (isStaff) return;
  const plans = new WeakSet();
  const applying = new WeakSet();
  let snapshot;
  let preparing;
  function prepare() {
    if (!customer) return Promise.resolve(context());
    if (!preparing) preparing = Promise.all([
      restaurantRequest(reservationBase, undefined, "GET", AbortSignal.timeout(10000)),
      reservationFlow ? [] : restaurantSeating(),
      reservationFlow ? null : restaurantRequest("/waiting-queue/mine", undefined, "GET", AbortSignal.timeout(10000)),
    ]).then(([data, visits, waitlist]) => {
      const visit = reservationFlow ? data.visit : visits[0];
      const bookings = data.bookings.map(bookingRecord);
      snapshot = {visit, booking:bookings.find(b => b.id === visit?.booking_id) ?? bookings.find(activeReservation),
        queue:reservationFlow ? data.queue : waitlist.queue};
      return context();
    }).finally(() => { preparing = null; });
    return preparing;
  }
  const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  function context() {
    const current = snapshot ? snapshot.booking : state.booking;
    const visit = snapshot ? snapshot.visit : customerVisit;
    return { date: today(), guests: visit?.party_size ?? current?.guests ?? null,
      signedIn: Boolean(customer), hasBooking: Boolean(current && activeReservation(current)),
      seated: Boolean(visit), bagTotal: mealTotal(state.bag),
      booking: current ? {date:current.date,time:slots[current.time] ?? current.time,table:current.table,guests:current.guests} : null };
  }
  function checkBookingFlow() {
    if (!customer) throw new Error("Sign in to find a table.");
    if (context().hasBooking || snapshot?.visit || snapshot?.queue || editingBooking || pendingCreation || editConflict)
      throw new Error("Continue your current reservation or visit on the booking page.");
  }
  function legacySlot(time) {
    return Object.keys(slots).find(key => {
      const [start, end] = slots[key].split("-");
      return time >= start && time < end;
    });
  }
  async function lookup(date, guests, time) {
    const slot = legacySlot(time);
    if (!reservationFlow && !slot) return {options:[],times:[]};
    const path = reservationFlow ? restaurantQuery("/reservation-api/available", {date,party_size:guests,arrival_time:time}) :
      restaurantQuery("/tables/available", {date,party_size:guests,time_slot_id:slot});
    const data = await restaurantRequest(path,undefined,"GET",AbortSignal.timeout(10000));
    const options = data.tables.map(row => ({table:tableLabels.get(row.table_id),seats:row.capacity,time,
      ...(reservationFlow ? {} : {slotLabel:slots[slot]})})).filter(row => row.table && row.seats >= guests)
      .sort((a,b) => a.seats-b.seats || a.table.localeCompare(b.table));
    return {options,times:data.times ?? []};
  }
  async function findTables({date,time,guests}, alternatives=true) {
    await prepare();
    checkBookingFlow();
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || date<today() || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
        !Number.isInteger(guests) || guests<1 || guests>6) throw new Error("Choose a date, arrival time and 1–6 guests.");
    const found = await lookup(date,guests,time);
    let options = found.options;
    if (alternatives && !options.length) {
      const times = reservationFlow ? found.times : Object.values(slots).map(s=>s.slice(0,5));
      const nearby = times.filter(t=>t!==time).sort((a,b)=>Math.abs(minutes(a)-minutes(time))-Math.abs(minutes(b)-minutes(time))).slice(0,3);
      const checked = await Promise.all(nearby.map(t=>lookup(date,guests,t)));
      options = checked.flatMap(result=>result.options.slice(0,1));
    }
    return {options,date,guests};
  }
  async function reviewBooking(selection, stillCurrent=()=>true) {
    const found = await findTables(selection,false);
    if (!stillCurrent()) return;
    checkBookingFlow();
    if (!found.options.some(row=>row.table===selection.table)) throw new Error("That table is no longer available. Find a table again.");
    state.draft = {...state.draft,date:selection.date,guests:selection.guests,
      time:reservationFlow ? selection.time : legacySlot(selection.time),table:selection.table};
    availabilityKey = "";
    persist();
    go("Book a table");
  }
  async function planMeal({budget,guests,preference}) {
    await prepare();
    const result = DiningPlanner.meal(dishes,{budget,guests,preference});
    const lines = result.lines.map(row => Object.freeze({...row,name:menu.get(row.key).name,price:menu.get(row.key).price}));
    const plan = Object.freeze({...result,lines:Object.freeze(lines),budget,guests,preference});
    plans.add(plan);
    return plan;
  }
  async function addMeal(plan,stillCurrent=()=>true) {
    if (!plans.has(plan) || !plan.lines.length || applying.has(plan)) throw new Error("Review a fresh meal suggestion.");
    applying.add(plan);
    try {
      await prepare();
      if (!stillCurrent()) return;
      if (!customer || !(context().hasBooking || context().seated)) throw new Error("Confirm a table first, then add your meal.");
      const originalBag = JSON.stringify(state.bag);
      const prices = await Promise.all(plan.lines.map(({key})=>restaurantRequest("/menu/"+menu.get(key).id+"/check",undefined,"GET",AbortSignal.timeout(10000))));
      if (!stillCurrent()) return;
      if (prices.some(row=>row.username!==customer.username)) { location.reload(); return; }
      let changed = false;
      plan.lines.forEach((line,index)=>{
        const dish = menu.get(line.key), price=prices[index].price;
        dish.sold = price == null;
        if (!dish.sold) dish.price = Number(price);
        if (dish.sold || line.price !== dish.price) changed=true;
      });
      if (changed) {
        plans.delete(plan);
        syncMenuPrices(document.getElementById("view-menu").content);
        syncMenuPrices(app);
        throw new Error("The menu has changed. Request a fresh meal suggestion before adding it.");
      }
      if (originalBag !== JSON.stringify(state.bag)) throw new Error("Your bag changed. Review it before adding this meal.");
      let next = state.bag;
      for (const line of plan.lines) next = mergeMealLine(next,makeMealLine(menu.get(line.key),null,line.quantity));
      state.bag = next;
      persist();
      plans.delete(plan);
      if (route()==="Your table") visitView();
      else if (route()==="Menu") show(false);
    } finally { applying.delete(plan); }
  }
  function openVisit() {
    history.pushState({visitBag:true},"","#Your%20table");
    show(false);
    refreshCustomer();
  }
  window.DiningAssistantBridge=Object.freeze({context,prepare,tables:findTables,reviewBooking,planMeal,addMeal,openVisit,signIn:openCustomerLogin});
})();
