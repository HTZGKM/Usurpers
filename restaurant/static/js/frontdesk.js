function mountFrontdeskWorkspace(workspace, navigate, reservationFlow) {
  const find = (selector) => workspace.querySelector(selector);
  const flowBase = "/frontdesk/reservation-api";
  const bookingBase = reservationFlow ? flowBase + "/bookings" : "/frontdesk/bookings";
  const dateFilter = find("[data-desk-view-date]");
  const slotFilter = find("[data-desk-slot]");
  const phoneFilter = find("[data-desk-search]");
  const billingOrderFilter = find("[data-billing-order-filter]");
  const billingTableFilter = find("[data-billing-table-filter]");
  const billingPaymentFilter = find("[data-billing-payment-filter]");
  const dialog = find(".desk-dialog");
  const editor = find("[data-desk-editor]");
  const linkDialog = find("[data-account-link-dialog]");
  const linkForm = find("[data-account-link-form]");
  const walkIn = find("[data-desk-walk-in]");
  const cancellation = find("[data-desk-cancellation]");
  const serviceForm = find("[data-service-form]");
  const checkIn = find("[data-desk-check-in]");
  const alternative = find("[data-desk-alternative]");
  const changeTable = find("[data-desk-change-table]");
  const arrivalSubmit = checkIn.querySelector("[type=submit]");
  const editorSubmit = find("[data-desk-editor-submit]");
  const rebase = find("[data-desk-rebase]");
  const callForm = find("[data-desk-call]");
  const ticketForm = find("[data-desk-ticket]");
  const flowActions = find("[data-desk-flow-actions]");
  const feedback = find("[data-desk-floor-feedback]");
  const workspaceNotice = find("[data-desk-live-notice]");
  const syncNotice = find("[data-desk-sync]");
  let view = "reservations";
  let sectionVersion = 0;
  let checkoutDialog;
  let bookingId;
  let tableId;
  let visitId;
  let arrivalOverride;
  let editBooking;
  let bookings = [];
  let occupancy = [];
  let visits = [];
  let queue = [];
  let freeTables = [];
  let serviceMenu = [];
  let serviceOrders = [];
  let draft = [];
  let revision = 0;
  let pending = false;
  let polling = false;
  let filtersTimer;
  let todaysArrivals = 0;
  let focusReadyOrder = false;
  let focusCloseoutVisit;
  let offerDraft;
  let deskClockOffset = 0;
  let editorTimeRequest = 0;
  let recentTickets = [];
  let billingOrders = [];
  const showCloseout = mountShiftCloseout(find("[data-closeout]"), async item => {
    if (item.kind === "uncleared_table" || item.kind === "waiting_reservation") {
      tableId = item.table_id;
      offerDraft = null;
      bookingId = item.kind === "waiting_reservation" ? item.booking_id : undefined;
      dateFilter.value = item.kind === "waiting_reservation" ? item.business_date : today();
      slotFilter.value = phoneFilter.value = "";
      await update(async () => "");
      const row = item.kind === "waiting_reservation"
        ? find('[data-desk-booking="' + item.id + '"]')
        : find('[data-desk-table="' + tableLabel(item.table_id) + '"]');
      (row || find("#desk-bookings-title")).focus();
      return;
    }
    focusCloseoutVisit = item.visit_id;
    selectServiceVisit(item.visit_id);
    navigate("service");
  });

  dateFilter.value = today();
  find("[data-desk-date]").textContent = today();
  const chosenBooking = () => bookings.find(row => row.booking_id === bookingId);
  const chosenVisit = () => visits.find(row => row.visit_id === visitId && row.status === "seated");
  const fieldValues = (form) => Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ""));
  const option = (value, label) => '<option value="' + value + '">' + esc(label) + '</option>';
  const deskButton = (label, attrs) => '<button type="button" class="desk-subtle" ' + attrs + '>' + label + '</button>';
  const readyVisits = () => visits.filter(row => row.status === "seated" && row.ready_count > 0)
    .sort((a, b) => a.table_id - b.table_id);
  const readyDishes = (count) => count + (count === 1 ? " order ready" : " orders ready");
  const hasReadyItems = (order) => order.kitchen_stage === "ready";

  function replaceList(target, markup, background) {
    if (target.innerHTML === markup) return;
    const focused = document.activeElement;
    const hasFocus = target.contains(focused);
    const key = hasFocus && focused.matches("button") && !focused.closest("form") ? Object.keys(focused.dataset)[0] : null;
    if (background && hasFocus && !key) return;
    target.innerHTML = markup;
    if (key) Array.from(target.querySelectorAll("button")).find(button =>
      button.dataset[key] === focused.dataset[key])?.focus({ preventScroll: true });
  }

  function renderTasks() {
    const counts = {
      ready: readyVisits().reduce((sum, row) => sum + row.ready_count, 0),
      arrivals: todaysArrivals,
      waitlist: queue.length,
    };
    for (const task of workspace.querySelectorAll("[data-desk-task]")) {
      const count = counts[task.dataset.deskTask];
      task.querySelector("strong").textContent = count;
      task.disabled = !count;
    }
    const tableCount = readyVisits().length;
    find("[data-desk-ready-tables]").textContent = tableCount
      ? tableCount + (tableCount === 1 ? " table" : " tables") : "";
  }

  function setTableOptions(select, rows, selected) {
    select.innerHTML = option("", "Choose a table") +
      rows.map(row => option(row.table_id, tableLabel(row.table_id) + " · " + row.capacity + " seats")).join("");
    if (rows.some(row => row.table_id === selected)) select.value = selected;
  }

  function resetArrivalOverride() {
    arrivalOverride = null;
    checkIn.elements.table_id.value = "";
  }

  function renderReception(background = false) {
    const visible = bookings.filter(row => !phoneFilter.value.trim() ||
      row.phone_number.includes(phoneFilter.value.trim())).sort((a, b) => (b.status === "booked") - (a.status === "booked"));
    replaceList(find("[data-desk-bookings]"), visible.map(row =>
      '<li><button type="button" class="desk-booking" data-desk-booking="' + row.booking_id +
      '" aria-pressed="' + (row.booking_id === bookingId) + '"><span class="desk-booking-guest"><strong>' + esc(row.contact_name) +
      '</strong><small>' + esc(row.phone_number) + '</small></span><span class="desk-booking-time">' +
      esc(row.arrival_label ?? row.time_slot) + (row.deadline_label ? ' · by ' + esc(row.deadline_label) : '') +
      ' · ' + esc(tableLabel(row.table_id) || "Unassigned") + '</span><span class="desk-chip" data-tone="' +
      (row.status === "booked" ? "reserved" : row.status === "arrived" ? "available" : "cancelled") + '">' +
      esc(reservationFlow ? phaseLabels[row.phase] ?? row.phase : bookingLabels[row.status] ?? row.status) + '</span></button></li>'
    ).join(""), background);
    find("[data-desk-empty]").hidden = visible.length > 0;
    find("[data-desk-booking-count]").textContent = visible.length + " reservations";
    find("[data-desk-occupied]").textContent = occupancy.filter(table => table.status === "occupied").length +
      " / " + occupancy.length + " occupied";
    for (const tile of workspace.querySelectorAll("[data-desk-table]")) {
      const id = tableIds[tile.dataset.deskTable];
      const row = occupancy.find(table => table.table_id === id);
      tile.dataset.tone = row?.status ?? "available";
      const tableStatus = tile.dataset.tone;
      const status = tile.querySelector("small");
      const reasonLabels = {cleaning:"Cleaning", closed:"Service ended", service_closed:"Service ended", reservation:"Protected",
        disabled:"Disabled", occupied:"Occupied", call:"Called party", offer:"Replacement held", reported:"Guest waiting", replacement:"Replacement priority", capacity:"Too small"};
      status.textContent = row?.reason === "cleaning" && row.cleaning_overdue ? "Cleaning overdue" :
        reasonLabels[row?.reason] ?? tableStatus[0].toUpperCase() + tableStatus.slice(1);
      tile.dataset.state = row?.reason ?? tableStatus;
      tile.setAttribute("aria-label", "Table " + tile.dataset.deskTable + " · " + status.textContent +
        (row?.capacity ? " · " + row.capacity + " seats" : ""));
      tile.setAttribute("aria-pressed", id === tableId);
    }
    const selectedTable = occupancy.find(table => table.table_id === tableId);
    find('[data-desk-open="walk-in"]').hidden = selectedTable?.status !== "available";
    find('[data-desk-open="service"]').hidden = !visits.some(row => row.table_id === tableId && row.status === "seated");
    const row = chosenBooking();
    find('[data-link-request="booking"]').hidden = !row || Boolean(row.customer_phone) || !["booked", "arrived", "transferred"].includes(row.status);
    if (reservationFlow) {
      checkIn.hidden = true;
      const disable = find("[data-desk-disable-table]");
      disable.hidden = !selectedTable;
      find("[data-desk-clear-table]").hidden = !selectedTable?.clearance_visit_id;
      disable.textContent = selectedTable?.is_disabled ? "Enable table" : "Disable table";
      feedback.textContent = selectedTable ? "Table " + tableLabel(selectedTable.table_id) +
        (selectedTable.reason_text ? " · " + selectedTable.reason_text : " · Available for seating") +
        (selectedTable.next_booking ? " Next reservation: " + selectedTable.next_booking.booking_date + " · " +
          selectedTable.next_booking.label + "." : "") : "";
      const active = row?.status === "booked";
      find("[data-desk-booking-actions]").hidden = !active;
      find('[data-desk-open="edit"]').hidden = Boolean(row?.checked_in_at);
      find('[data-desk-party-size]').hidden = !row?.checked_in_at;
      flowActions.hidden = !active || (!row.can_check_in && !row.checked_in_at);
      const visibility = { arrive: !row?.can_check_in, ready: !row?.can_prepare || Boolean(row?.ready_at),
        seat: !row?.checked_in_at || !row?.ready_at || !row?.can_prepare,
        offer: offerDraft?.booking !== row?.booking_id || offerDraft?.table === row?.table_id || !selectedTable ||
          selectedTable.is_disabled || selectedTable.status === "occupied" || selectedTable.capacity < (row?.party_size ?? 0),
        accept_offer: !row?.offered_table_id };
      for (const button of flowActions.querySelectorAll("[data-booking-phase]")) button.hidden = Boolean(visibility[button.dataset.bookingPhase]);
      find("[data-desk-arrival-copy]").textContent = row ? row.contact_name + " · " +
        (phaseLabels[row.phase] ?? row.phase) + " · " + (tableLabel(row.table_id) || "Unassigned") +
        (row.arrival_label ? " · " + row.arrival_label : "") + (row.deadline_label ? " · Check in by " + row.deadline_label : "") +
        (row.table_note ? " · " + row.table_note : "") +
        (row.offered_table_id ? " · Replacement offered: " + tableLabel(row.offered_table_id) : "") +
        (row.phase === "waiting_to_seat" ? " · " + visitEstimate(row.estimate) : "") :
        "Select a reservation to record arrival or prepare a table.";
      return;
    }
    find("[data-desk-arrival-copy]").textContent = row
      ? row.contact_name + " · " + (bookingLabels[row.status] ?? row.status) + " · " + (tableLabel(row.table_id) || "Unassigned")
      : "Select a reservation to check in the guest.";
    const canEdit = row?.status === "booked";
    const canCheckIn = canEdit && row.booking_date === today();
    checkIn.hidden = !canCheckIn;
    find("[data-desk-booking-actions]").hidden = !canEdit;
    if (canEdit && !canCheckIn) find("[data-desk-arrival-copy]").textContent += " · Check-in opens on the booking date.";
    if (!canCheckIn || arrivalOverride?.id !== row.booking_id) resetArrivalOverride();
    if (!canCheckIn) return;
    const select = checkIn.elements.table_id;
    const overriding = Boolean(arrivalOverride);
    alternative.hidden = select.disabled = !overriding;
    changeTable.textContent = overriding ? "Use reserved table" : "Change table for check-in";
    changeTable.setAttribute("aria-expanded", String(overriding));
    if (overriding && (!background || document.activeElement !== select)) {
      const available = occupancy.filter(table => table.capacity >= row.party_size && table.status === "available" &&
        table.table_id !== row.table_id);
      setTableOptions(select, available, Number(select.value));
    }
    arrivalSubmit.textContent = overriding ? "Confirm arrival with new table" : "Confirm arrival";
    arrivalSubmit.disabled = overriding ? !select.value : !row.table_id;
  }

  function renderDraft() {
    find("[data-service-draft]").innerHTML = draft.map((line, index) =>
      '<li><span>' + line.quantity + ' × ' + esc(line.name) + (line.note ? ' · ' + esc(line.note) : '') +
      (Number.isFinite(line.unitPrice) ? ' · ¥' + (line.quantity * line.unitPrice).toFixed(2) : ' · Unavailable') +
      '</span>' + deskButton("Remove", 'data-draft-remove="' + index + '"') + '</li>').join("");
    find("[data-place-desk-order]").disabled = !draft.length || draft.some(line => !Number.isFinite(line.unitPrice));
  }

  function renderWaitlist(background = false) {
    const select = callForm.elements.table_id;
    if (!background || !callForm.contains(document.activeElement)) setTableOptions(select, freeTables, Number(select.value));
    select.disabled = !freeTables.length;
    callForm.querySelector("[type=submit]").disabled = !select.value || !queue.some(row => row.status === "waiting");
    find("[data-desk-waiting-empty]").hidden = queue.length > 0;
    replaceList(find("[data-desk-waiting-list]"), queue.map(row => {
      const called = row.status === "called";
      if (reservationFlow) {
        const ticket = row.queue_id;
        const label = "Ticket #" + ticket + " · " + esc(row.contact_name || "Walk-in") + " · " + row.party_size + " guests";
        const status = called ? "Called for " + esc(tableLabel(row.called_table_id)) +
          ' · <strong data-call-deadline="' + esc(row.call_expires_at) + '"></strong>' :
          "Waiting · Position " + row.position + " · " + esc(visitEstimate(row.estimate));
        const attributes = ' data-ticket-version="' + row.version + '" data-flow-ticket="' + ticket + '" data-called-table="' + (row.called_table_id ?? "") + '"';
        return '<li><span><strong>' + label + '</strong><small>' + status + '</small></span><div class="desk-arrival-actions">' +
          (called ? deskButton("Seat party", attributes + ' data-ticket-action="seat"') +
            deskButton("Pass &amp; call next", attributes + ' data-ticket-action="pass"') : '') +
          deskButton("Cancel ticket", attributes + ' data-ticket-action="cancel"') +
          (!row.customer_phone ? deskButton("Request account link", 'data-link-request="queue" data-link-id="' + ticket + '"') : '') + '</div></li>';
      }
      const chairs = Math.max(row.party_size, row.table_type || 0);
      const choices = row.called_table_id
        ? option(row.called_table_id, tableLabel(row.called_table_id))
        : freeTables.filter(table => table.capacity >= chairs).map(table => option(table.table_id, tableLabel(table.table_id))).join("");
      return '<li><span><strong>Ticket #' + row.queue_id + '</strong> · ' + esc(row.contact_name || "Walk-in") +
        ' · ' + row.party_size + ' guests · ' + (called ? "Called" : "Waiting") + '</span>' +
        (called && choices ? '<form class="desk-check-in" data-seat-ticket="' + row.queue_id +
          '"><label>Table <select name="table_id" required>' + (row.called_table_id ? "" : option("", "Choose a table")) + choices +
          '</select></label><button type="submit" class="desk-confirm">Seat party</button></form>' : '') +
        (!row.customer_phone ? deskButton("Request account link", 'data-link-request="queue" data-link-id="' + row.queue_id + '"') : '') + '</li>';
    }).join(""), background);
    if (reservationFlow) {
      find("[data-desk-recent-tickets]").textContent = recentTickets.map(row =>
        "#" + row.queue_id + " " + row.status).join(" · ");
      updateCountdowns();
    }
  }

  function updateCountdowns() {
    for (const clock of workspace.querySelectorAll("[data-call-deadline]")) {
      const remaining = Date.parse(clock.dataset.callDeadline) - (Date.now() + deskClockOffset);
      const left = Math.ceil(remaining / 1000);
      clock.textContent = remaining > 0 ? left + "s left" : "Call ended";
      const seat = clock.closest("li").querySelector('[data-ticket-action="seat"]');
      if (seat) seat.disabled = remaining <= 0;
    }
  }

  function orderCard(order) {
    const items = order.items.filter(item => item.status !== "cancelled").map(item => {
      const path = "/frontdesk/orders/" + order.order_id + "/items/" + item.order_item_id;
      return '<li data-item-stage="' + esc(item.status) + '"><div><strong>' + item.quantity + ' × ' + esc(item.dish_name) +
        '</strong><span class="desk-item-status">' + esc(item.supply_issue ? "Needs guest decision: " + item.supply_issue :
          restaurantPreorderWaiting(order, item) || ({ waiting: "Waiting", cooking: "Cooking", ready: "Dish ready", served: "Served" })[item.status] || item.status) +
        '</span>' + (item.note ? '<small>' + esc(item.note) + '</small>' : '') + '</div>' +
        (item.supply_issue ? deskButton("Resolve with guest", 'data-resolve-item="' + item.order_item_id + '" data-order-id="' + order.order_id + '"') :
          item.status === "waiting" && order.payment_status === "unpaid" ? deskButton("Cancel item", 'data-desk-write="' + path + '/cancel" data-order-version="' + order.version + '"') : '') + '</li>';
    }).join("");
    return '<article class="desk-service-order" data-service-order="' + order.order_id + '" data-ready="' + hasReadyItems(order) + '"><h4 tabindex="-1">' +
      (order.order_type === "preorder" ? "Preorder #" : "Order #") + order.order_id + ' · ¥' + esc(order.total_amount) + '</h4><p>' +
      esc(order.kitchen_stage ?? order.status) + ' · ' + (order.payment_status === "paid" ? "Paid" : "Unpaid") + '</p><ul class="desk-service-list">' +
      items + '</ul>' + restaurantCancelledItems(order.items) + (restaurantCanEditOrder(order) ?
        deskButton("Edit order", 'data-desk-edit-order="' + order.order_id + '"') : '') +
      (hasReadyItems(order) ? deskButton("Confirm whole order served", 'data-desk-write="/frontdesk/orders/' + order.order_id + '/serve" data-order-version="' + order.version + '"') : '') + '</article>';
  }

  function resolveItem(order, item) {
    const box = document.createElement("dialog");
    box.className = "restaurant-order-dialog";
    box.innerHTML = '<h2>Resolve unavailable dish</h2><p>' + esc(item.dish_name) + ' · ' + esc(item.supply_issue) + '</p><form>' +
      '<label>Resolution<select name="action"><option value="cancel">Cancel this dish</option><option value="replace">Replace with a new order</option></select></label>' +
      '<fieldset data-replacement hidden><label>Replacement dish<select name="dish_id">' + serviceMenu.map(d => option(d.dish_id, d.dish_name + " · ¥" + d.price)).join("") +
      '</select></label><label>Quantity<input name="quantity" type="number" min="1" max="99" value="1"></label><p data-price></p></fieldset>' +
      '<label>Reason<input name="reason" required maxlength="500"></label><label><input name="customer_agreed" type="checkbox" required> Guest agrees to this resolution and replacement price</label>' +
      '<p role="alert"></p><button type="button" data-close>Close</button><button type="submit">Confirm resolution</button></form>';
    const form = box.querySelector("form"), submit = form.querySelector('[type="submit"]');
    const showPrice = () => {
      const dish = serviceMenu.find(d => d.dish_id === Number(form.elements.dish_id.value));
      form.querySelector("[data-replacement]").hidden = form.elements.action.value !== "replace";
      form.querySelector("[data-price]").textContent = dish ? "Replacement total: ¥" + (Number(dish.price) * Number(form.elements.quantity.value)).toFixed(2) : "No replacement dishes available";
    };
    form.addEventListener("input", showPrice); showPrice();
    form.querySelector("[data-close]").onclick = () => box.close();
    form.onsubmit = async event => {
      event.preventDefault(); if (submit.disabled) return;
      const fields = {action:form.elements.action.value,reason:form.elements.reason.value,customer_agreed:"true",expected_version:order.version};
      if (fields.action === "replace") {
        const dish = serviceMenu.find(d => d.dish_id === Number(form.elements.dish_id.value));
        if (!dish) { form.querySelector('[role="alert"]').textContent = "Choose an available replacement."; return; }
        Object.assign(fields, restaurantOrderFields([{dishId:dish.dish_id,quantity:Number(form.elements.quantity.value),unitPrice:Number(dish.price),note:""}]));
      }
      submit.disabled = true;
      try {
        await restaurantSubmitOnce("/frontdesk/orders/" + order.order_id + "/items/" + item.order_item_id + "/resolve", fields);
        box.close(); await update(async () => "Resolution saved. Any replacement is a separate order.");
      } catch (error) { form.querySelector('[role="alert"]').textContent = error.message + " Close and reload this table to review the latest order and prices."; }
      finally { submit.disabled = false; }
    };
    box.addEventListener("close", () => box.remove(), {once:true}); document.body.append(box); box.showModal();
  }

  function renderBilling() {
    const list = find("[data-desk-billing-list]");
    const order = billingOrderFilter.value.trim();
    const table = billingTableFilter.value.trim().toLowerCase();
    const payment = billingPaymentFilter.value;
    const orders = billingOrders.filter(row => {
      if (order && !String(row.order_id).includes(order)) return false;
      if (table && !(tableLabel(row.table_id) || "").toLowerCase().includes(table)) return false;
      if (payment === "cancelled") return row.status === "cancelled";
      if (payment) return row.status !== "cancelled" && row.payment_status === payment;
      return true;
    });
    if (!orders.length) {
      list.textContent = billingOrders.length ? "No orders match these filters." : "No orders found.";
      return;
    }
    const records = new Map([...list.querySelectorAll("[data-billing-order]")].map(node => [node.dataset.billingOrder, node]));
    if (!records.size) list.replaceChildren();
    orders.forEach((row, index) => {
      const id = String(row.order_id);
      let record = records.get(id);
      records.delete(id);
      if (!record) {
        record = document.createElement("details");
        record.className = "desk-service-order";
        record.dataset.billingOrder = id;
        record.innerHTML = '<summary></summary><div data-billing-detail></div>';
      }
      if (record !== list.children[index]) list.insertBefore(record, list.children[index] || null);
      const signature = JSON.stringify(row);
      if (record.dataset.snapshot !== signature) {
        record.dataset.snapshot = signature;
        record.querySelector("summary").textContent = "Order #" + id + " · " + (tableLabel(row.table_id) || "No table") +
          " · " + (row.status === "cancelled" ? "Cancelled" : row.payment_status === "paid" ? "Paid" : "Unpaid");
        delete record.dataset.loaded;
      }
      if (record.open) loadBillingDetail(record);
    });
    records.forEach(record => record.remove());
  }

  function celebratePayment() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (let i = 0; i < 56; i++) {
      const piece = document.createElement("i");
      piece.className = "desk-confetti";
      piece.setAttribute("aria-hidden", "true");
      piece.style.background = ["#edc779", "#f7efcf", "#ce7759", "#6cbb9a"][i % 4];
      document.body.append(piece);
      const dx = Math.random() * 94 - 47;
      const arc = 12 + Math.random() * 37;
      const burst = piece.animate([
        {transform:"translate(0,0) rotate(0deg)"},
        {transform:"translate(" + dx*.65 + "vw,-" + arc + "vh) rotate(330deg)", offset:.38},
        {transform:"translate(" + dx + "vw,46vh) rotate(850deg)", opacity:0},
      ], {duration:1100 + Math.random()*720, easing:"ease-out"});
      burst.onfinish = burst.oncancel = () => piece.remove();
    }
  }

  async function choosePayment(bill) {
    const origin = sectionVersion;
    const base = "/visits/" + bill.visit_id;
    const box = document.createElement("dialog");
    box.className = "desk-checkout";
    checkoutDialog = box;
    box.setAttribute("aria-labelledby", "desk-checkout-heading");
    const amount = "¥" + bill.total_cents / 100;
    box.innerHTML = '<form method="dialog"><h2 id="desk-checkout-heading">Table ' +
      esc(tableLabel(bill.table_id)) + ' · ' + amount + '</h2><p>Orders ' +
      bill.order_ids.map(id => "#" + id).join(", ") + '</p><ul>' +
      bill.items.map(i => '<li>' + i.quantity + ' × ' + esc(i.name) + ' · ¥' + i.cents/100 + '</li>').join("") +
      '</ul><p>' + (bill.later_orders ? 'Later orders are billed separately.' : 'Any dishes added later will be billed separately.') +
      '</p><button value="web"' + (bill.web_available && !bill.requested ? "" : " disabled") +
      '>Request website payment</button><p>' + (!bill.web_available ? "No active account linked." :
        bill.requested ? "Already requested. Awaiting customer payment." : "Send a reminder only. No payment will be recorded.") +
      '</p><button value="counter">Pay at counter</button><p>Record cash or card received by staff. Simulated checkout.</p>' +
      '<button value="cancel" autofocus>Cancel</button></form>';
    document.body.append(box);
    const key = crypto.randomUUID();
    const fields = {order_ids:bill.order_ids.join(","), total_cents:bill.total_cents, idempotency_key:key};
    if (bill.bill_id) fields.bill_id = bill.bill_id;
    let checking = false;
    const watch = setInterval(async () => {
      if (checking || document.hidden || !box.open) return;
      checking = true;
      try {
        const {bill:current} = await restaurantRequest(base + "/bill");
        if (box.open && (!current.can_pay || current.total_cents !== bill.total_cents ||
            current.order_ids.join(",") !== fields.order_ids)) box.close("changed");
      } catch { /* The write transaction also validates the reviewed quote. */ }
      finally { checking = false; }
    }, 3500);
    try {
      const choice = () => new Promise(resolve => {
        box.returnValue = "";
        box.onclose = () => resolve(box.returnValue);
        box.showModal();
      });
      let value = await choice();
      if (origin !== sectionVersion) return;
      if (value === "counter") {
        box.querySelector("form").innerHTML = '<h2 id="desk-checkout-heading">Cash or card received?</h2><p>Table ' +
          esc(tableLabel(bill.table_id)) + ' · ' + amount + ' · ' + bill.order_ids.map(id => "#" + id).join(", ") +
          '</p><button value="received">Confirm ' + amount + ' received</button><button value="cancel" autofocus>Cancel</button>';
        value = await choice();
        if (origin !== sectionVersion) return;
      }
      if (value === "changed") return "This bill was settled or changed. Check the updated balance before collecting payment.";
      if (value === "web") {
        await restaurantRequest(base + "/checkout", fields);
        return "Bill sent to the customer. Awaiting payment.";
      }
      if (value !== "received") return;
      const {payment} = await restaurantRequest(base + "/pay", fields);
      if (payment.already_paid) return "This bill has already been paid.";
      celebratePayment();
      return "Payment complete · Table " + tableLabel(bill.table_id) + " · " + amount + " received.";
    } finally {
      clearInterval(watch);
      checkoutDialog = null;
      box.remove();
    }
  }

  function renderCloseControls(orders) {
    let message = "";
    if (!orders) message = "Checking whether this table can be released…";
    else if (orders.some(order => order.status !== "cancelled" && order.payment_status !== "paid")) {
      message = "Settle all open orders before releasing this table.";
    } else if (orders.some(order => order.items.some(item => item.supply_issue || !["served", "cancelled"].includes(item.status)))) {
      message = "Serve all remaining dishes before releasing this table.";
    }
    find("[data-pay-table]").hidden = !orders?.some(order =>
      order.status !== "cancelled" && order.payment_status === "unpaid");
    const releaseNotice = find("[data-service-feedback]");
    if (releaseNotice.textContent !== message) releaseNotice.textContent = message;
    find("[data-close-desk-visit]").disabled = Boolean(message);
    find("[data-release-desk-table]").disabled = Boolean(message);
    if (message) find("[data-confirm-desk-close]").hidden = true;
  }

  function selectServiceVisit(next) {
    if (visitId === next) return;
    visitId = next;
    draft = [];
    serviceForm.reset();
    serviceOrders = [];
    renderCloseControls(null);
    find("[data-service-orders]").textContent = "Loading orders…";
    find("[data-confirm-desk-close]").hidden = true;
  }

  const canPoll = () => !pending && !document.hidden && !document.querySelector("dialog[open]");

  async function refresh(background = false) {
    const current = ++revision;
    if (view !== "billing") await restaurantRefreshOperations();
    if (view === "reservations" && reservationFlow) {
      const requestedDate = dateFilter.value;
      const [snapshot, seating] = await Promise.all([
        restaurantRequest(restaurantQuery(flowBase + "/snapshot", { date: requestedDate })), restaurantSeating(),
      ]);
      if (current !== revision || (background && !canPoll())) return;
      bookings = snapshot.bookings;
      todaysArrivals = snapshot.arrivals;
      occupancy = snapshot.tables;
      visits = seating;
      queue = snapshot.queue;
      recentTickets = snapshot.recent_tickets;
      freeTables = occupancy.filter(table => table.status === "available");
      deskClockOffset = Date.parse(snapshot.server_now) - Date.now();
      find("[data-desk-date]").textContent = snapshot.service_date;
      renderTasks();
      renderReception(background);
      renderWaitlist(background);
    } else if (view === "reservations") {
      const filters = { date: dateFilter.value };
      if (slotFilter.value) filters.time_slot_id = slotFilter.value;
      const occupancySlot = chosenBooking()?.time_slot;
      const slot = slotFilter.value || Object.keys(slots).find(key => slots[key] === occupancySlot) || "2";
      const listRequest = restaurantRequest(restaurantQuery("/frontdesk/bookings", filters));
      const todayRequest = filters.date === today() && !filters.time_slot_id ? listRequest :
        restaurantRequest(restaurantQuery("/frontdesk/bookings", { date: today() }));
      const [list, floor, seating, waiting, todayList] = await Promise.all([
        listRequest,
        restaurantRequest(restaurantQuery("/frontdesk/tables", { date: filters.date, time_slot_id: slot })),
        restaurantSeating(),
        restaurantRequest("/frontdesk/waiting-queue"),
        todayRequest,
      ]);
      if (current !== revision || (background && !canPoll())) return;
      bookings = list.bookings;
      todaysArrivals = todayList.bookings.filter(row => row.status === "booked").length;
      occupancy = floor.tables;
      visits = seating;
      queue = waiting.queue;
      freeTables = waiting.tables;
      renderTasks();
      renderReception(background);
      renderWaitlist(background);
    } else if (view === "service") {
      if (!background) renderCloseControls(null);
      const [seating, waiting] = await Promise.all([restaurantSeating(),
        restaurantRequest(reservationFlow ? flowBase + "/snapshot" : "/frontdesk/waiting-queue")]);
      if (current !== revision || (background && !canPoll())) return;
      visits = seating;
      const unassigned = visits.filter(row => row.status === "waiting");
      replaceList(find("[data-desk-unassigned]"), unassigned.map(row =>
        '<form class="desk-check-in" data-assign-visit="' + row.visit_id + '"><span>' + esc(row.contact_name || "Walk-in") +
        '</span><label>Table <select name="table_id" required>' +
        waiting.tables.filter(table => table.capacity >= row.party_size && (!reservationFlow || table.status === "available"))
          .map(table => option(table.table_id, tableLabel(table.table_id))).join("") +
        '</select></label><button type="submit" class="desk-confirm">Assign table</button></form>'
      ).join(""), background);
      const seated = visits.filter(row => row.status === "seated").sort((a, b) =>
        Number(b.ready_count > 0) - Number(a.ready_count > 0) || a.table_id - b.table_id);
      replaceList(find("[data-desk-service-picker]"), seated.map(row =>
        '<button type="button" class="desk-table-card" data-live-visit="' + row.visit_id +
        '" data-ready="' + Boolean(row.ready_count) + '" aria-pressed="' + (visitId === row.visit_id) +
        '"><span class="desk-table-card-top"><strong>' + esc(tableLabel(row.table_id)) + '</strong>' +
        '<span>' + row.party_size + (row.party_size === 1 ? ' guest' : ' guests') + '</span></span>' +
        '<span class="desk-table-guest">' + esc(row.contact_name || "Walk-in") + '</span>' +
        '<span class="desk-table-status">' + (row.ready_count ? readyDishes(row.ready_count) :
          row.unpaid_count ? "Payment due" : "In service") + '</span></button>'
      ).join("") || "<p>No guests are seated.</p>", background);
      const totalReady = seated.reduce((sum, row) => sum + row.ready_count, 0);
      find("[data-desk-service-count]").textContent = seated.length + " occupied · " + readyDishes(totalReady);
      const visit = chosenVisit();
      find("[data-desk-service]").hidden = !visit;
      find("[data-desk-choose-table]").hidden = Boolean(visit) || !seated.length;
      if (focusCloseoutVisit != null) {
        const target = visit?.visit_id === focusCloseoutVisit ? find("#desk-service-title") :
          find('[data-assign-visit="' + focusCloseoutVisit + '"] select');
        target?.focus();
        focusCloseoutVisit = undefined;
      }
      if (!visit) {
        focusReadyOrder = false;
        syncNotice.textContent = "Auto-updates on";
        return;
      }
      find("[data-service-visit]").textContent = "Table " + tableLabel(visit.table_id);
      const [menuData, orderData] = await Promise.all([
        restaurantRequest("/frontdesk/menu"),
        restaurantRequest(restaurantQuery("/frontdesk/orders", { table_id: visit.table_id })),
      ]);
      const orders = await Promise.all(orderData.orders.filter(row => row.visit_id === visit.visit_id)
        .map(row => restaurantRequest("/frontdesk/orders/" + row.order_id)));
      if (current !== revision || (background && !canPoll())) return;
      serviceMenu = menuData.items;
      serviceOrders = orders.map(result => result.order)
        .sort((a, b) => Number(hasReadyItems(b)) - Number(hasReadyItems(a)));
      const dishField = serviceForm.elements.dish;
      const selected = dishField.value;
      replaceList(dishField, menuData.items.map(row => option(row.dish_id, row.dish_name + " · ¥" + row.price)).join(""), background);
      if (menuData.items.some(row => row.dish_id === Number(selected))) dishField.value = selected;
      serviceForm.querySelector("[type=submit]").disabled = !menuData.items.length;
      if (!background) renderDraft();
      replaceList(find("[data-service-orders]"), serviceOrders.map(orderCard).join("") || "<p>No orders for this visit.</p>", background);
      if (focusReadyOrder) {
        focusReadyOrder = false;
        (find('[data-service-order][data-ready="true"] h4') ?? find("#desk-service-title")).focus();
      }
      renderCloseControls(serviceOrders);
    } else {
      const { orders } = await restaurantRequest("/frontdesk/orders");
      if (current === revision) {
        billingOrders = orders;
        renderBilling();
      }
    }
    if (current === revision) syncNotice.textContent = "Auto-updates on";
  }

  async function update(work) {
    if (pending) return;
    pending = true;
    if (view === "service") {
      find("[data-close-desk-visit]").disabled = true;
      find("[data-release-desk-table]").disabled = true;
    }
    find("[data-pay-table]").disabled = true;
    workspace.setAttribute("aria-busy", "true");
    ++revision;
    workspaceNotice.textContent = "";
    try {
      const message = await work();
      if (message) workspaceNotice.textContent = message;
      try {
        await refresh();
      } catch (error) {
        workspaceNotice.textContent = message
          ? message + " The view could not refresh. Use Refresh to update it." : error.message;
      }
    } catch (error) {
      workspaceNotice.textContent = error.message;
      if (["BOOKING_CHANGED", "CHECK_IN_REFRESH_REQUIRED", "WAITLIST_CHANGED", "TABLE_UNAVAILABLE",
        "WAITLIST_PRIORITY", "ARRIVAL_WINDOW", "TABLE_NOT_READY", "ORDER_CHANGED", "BILL_CHANGED", "BILL_NOT_READY"].includes(error.code)) {
        try { await refresh(); } catch {}
      }
      if (dialog.open) {
        const errorField = dialog.querySelector("form:not([hidden]) [role=alert]");
        if (errorField) {
          errorField.hidden = false;
          errorField.textContent = error.message;
        }
      }
    } finally {
      pending = false;
      find("[data-pay-table]").disabled = false;
      workspace.setAttribute("aria-busy", "false");
    }
  }

  function openDialog(mode) {
    const booking = chosenBooking();
    editor.hidden = !["new", "edit"].includes(mode);
    walkIn.hidden = mode !== "walk-in";
    cancellation.hidden = mode !== "cancel";
    find("[data-desk-dialog-copy]").hidden = !["walk-in", "cancel"].includes(mode);
    find("[data-desk-dialog-copy]").textContent = mode === "walk-in"
      ? "Table " + tableLabel(tableId) : "Release the table for this reservation?";
    find("#desk-dialog-title").textContent = {
      new: "New booking", edit: "Edit booking", "walk-in": "Seat walk-in", cancel: "Cancel booking",
    }[mode];
    for (const error of dialog.querySelectorAll("[role=alert]")) {
      error.hidden = true;
      error.textContent = "";
    }
    if (!editor.hidden) {
      editBooking = mode === "edit" ? { id: booking.booking_id, version: booking.version } : null;
      editorSubmit.disabled = false;
      rebase.hidden = true;
      editor.reset();
      editor.elements.booking_date.min = today();
      editor.elements.booking_date.value = mode === "edit" ? booking.booking_date : dateFilter.value;
      if (!reservationFlow) editor.elements.time_slot_id.value = mode === "edit"
        ? Object.keys(slots).find(key => slots[key] === booking.time_slot) : slotFilter.value || "2";
      editor.elements.party_size.value = mode === "edit" ? booking.party_size : 2;
      editor.elements.table_id.value = mode === "edit" ? booking.table_id ?? "" : "";
      editor.elements.contact_name.value = mode === "edit" ? booking.contact_name : "";
      editor.elements.phone_number.value = mode === "edit" ? booking.phone_number : "";
      editor.elements.contact_name.readOnly = mode === "edit";
      editor.elements.phone_number.readOnly = mode === "edit";
    }
    if (mode === "walk-in") walkIn.reset();
    dialog.showModal();
    if (reservationFlow && !editor.hidden) syncEditorTimes(booking?.arrival_time);
  }

  async function syncEditorTimes(preferred) {
    const serial = ++editorTimeRequest;
    const fields = fieldValues(editor);
    const select = editor.elements.arrival_time;
    const selectedTime = preferred ?? select.value;
    editorSubmit.disabled = true;
    try {
      const { times } = await restaurantRequest(restaurantQuery(flowBase + "/available", {
        date: fields.booking_date, party_size: fields.party_size,
      }));
      if (serial !== editorTimeRequest) return;
      select.innerHTML = option("", times.length ? "Choose an arrival time" : "No times for this party");
      select.insertAdjacentHTML("beforeend", times.map(time => option(time, time)).join(""));
      select.value = times.includes(selectedTime) ? selectedTime : "";
      editorSubmit.disabled = !times.length || !rebase.hidden;
    } catch (error) {
      if (serial !== editorTimeRequest) return;
      const errorField = find("[data-desk-editor-error]");
      errorField.hidden = false;
      errorField.textContent = error.message;
    }
  }

  async function loadEditConflict() {
    const errorField = find("[data-desk-editor-error]");
    editorSubmit.disabled = true;
    rebase.hidden = false;
    rebase.textContent = "Fetch latest booking";
    errorField.hidden = false;
    errorField.textContent = "This booking changed. Your entries have been kept.";
    try {
      const { booking } = await restaurantRequest(bookingBase + "/" + editBooking.id + (reservationFlow ? "" : "/edit"));
      if (booking.status !== "booked" || booking.checked_in_at) {
        errorField.textContent += " The booking is now " + (bookingLabels[booking.status] ?? booking.status) + ".";
        rebase.hidden = true;
        return;
      }
      editBooking.latest = booking.version;
      errorField.textContent += " Latest: " + booking.booking_date + " · " + (booking.arrival_label ?? booking.time_slot) + " · " +
        booking.party_size + " guests · " + (tableLabel(booking.table_id) || "Unassigned") + ".";
      rebase.textContent = "Keep my entries and review";
    } catch {
      errorField.textContent += " The latest booking could not load.";
    }
  }

  linkForm.addEventListener("submit", async event => {
    event.preventDefault();
    const send = linkForm.querySelector('[type="submit"]');
    if (pending || send.disabled) return;
    pending = true;
    send.disabled = true;
    const notice = find("[data-account-link-feedback]");
    notice.textContent = "Sending request…";
    try {
      await restaurantRequest("/auth/link-requests", fieldValues(linkForm));
      notice.textContent = "Request pending. Ask the guest to sign in and confirm it in their account. The record remains unlinked until they agree.";
    } catch (error) {
      notice.textContent = error.message;
      send.disabled = false;
    } finally { pending = false; }
  });
  linkDialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });

  workspace.addEventListener("submit", (event) => {
    const form = event.target;
    if (![editor, checkIn, walkIn, cancellation, serviceForm, callForm, ticketForm].includes(form) &&
      !form.matches("[data-seat-ticket],[data-assign-visit]")) return;
    event.preventDefault();
    if (pending) return;
    const fields = fieldValues(form);
    if (form === ticketForm) return update(async () => {
      const { queue: ticket, recoveredPrevious } = await restaurantSubmitOnce(flowBase + "/tickets", fields);
      if (recoveredPrevious) return "Previous ticket #" + ticket.queue_id + " recovered. Review this draft before sending it.";
      ticketForm.reset();
      return "Ticket #" + ticket.queue_id + " issued.";
    });
    if (form === callForm) return update(async () => {
      const path = reservationFlow ? flowBase + "/tables/" + fields.table_id + "/call" :
        "/frontdesk/tables/" + fields.table_id + "/call-next";
      const { queue } = await restaurantRequest(path, {});
      return queue ? "Ticket #" + queue.queue_id + " called for table " + tableLabel(queue.table_id) + "." :
        "No waiting party fits this table.";
    });
    if (form.matches("[data-seat-ticket],[data-assign-visit]")) return update(async () => {
      if (!fields.table_id) return "No suitable table is available.";
      const path = form.dataset.seatTicket ? "/frontdesk/waiting-queue/" + form.dataset.seatTicket + "/seat" :
        "/frontdesk/visits/" + form.dataset.assignVisit + "/assign";
      const { visit } = await restaurantRequest(path, fields);
      tableId = visit.table_id;
      selectServiceVisit(visit.visit_id);
      return "Guests seated at " + tableLabel(tableId) + ".";
    });
    if (form === serviceForm) {
      const dish = serviceForm.elements.dish.selectedOptions[0];
      const current = serviceMenu.find(item => item.dish_id === Number(fields.dish));
      draft.push({ dishId: Number(fields.dish), quantity: Number(fields.quantity), note: fields.note ?? "",
        name: dish.textContent.split(" · ¥")[0], unitPrice: Number(current?.price) });
      serviceForm.elements.note.value = "";
      renderDraft();
      return;
    }
    if (form === editor) return update(async () => {
      if (editorSubmit.disabled) return;
      const path = editBooking ? bookingBase + "/" + editBooking.id + "/edit" : bookingBase;
      if (editBooking) fields.expected_version = editBooking.version;
      let booking;
      try {
        const result = await (editBooking ? restaurantRequest(path, fields) : restaurantSubmitOnce(path, fields));
        booking = result.booking;
        if (result.recoveredPrevious) return "Previous reservation #" + booking.booking_id + " recovered. Review this draft before sending it.";
      } catch (error) {
        if (error.code !== "BOOKING_CHANGED") throw error;
        await loadEditConflict();
        return;
      }
      bookingId = booking.booking_id;
      dateFilter.value = fields.booking_date;
      dialog.close();
      return "Reservation saved.";
    });
    if (form === cancellation) update(async () => {
      await restaurantRequest(bookingBase + "/" + bookingId + "/cancel", { expected_version: chosenBooking()?.version });
      dialog.close();
      return "Reservation cancelled.";
    });
    if (form === checkIn || form === walkIn) update(async () => {
      const path = form === checkIn ? "/frontdesk/bookings/" + bookingId + "/check-in" :
        reservationFlow ? flowBase + "/walk-ins" : "/frontdesk/walk-ins";
      if (form === walkIn) fields.table_id = tableId;
      if (form === checkIn && arrivalOverride) {
        if (!fields.table_id) return "Choose a replacement table.";
        fields.change_table = "true";
        fields.expected_version = arrivalOverride.version;
      }
      let visit;
      try {
        ({ visit } = await restaurantRequest(path, fields));
      } catch (error) {
        if (form === checkIn && error.code === "BOOKING_CHANGED") resetArrivalOverride();
        throw error;
      }
      tableId = visit.table_id;
      selectServiceVisit(visit.visit_id);
      if (dialog.open) dialog.close();
      return "Guests seated at " + tableLabel(visit.table_id) + ".";
    });
  });

  workspace.addEventListener("change", (event) => {
    if (event.target === checkIn.elements.table_id) arrivalSubmit.disabled = !event.target.value;
    if (event.target === callForm.elements.table_id) renderWaitlist(true);
    if (reservationFlow && event.target.form === editor && ["booking_date", "party_size"].includes(event.target.name)) syncEditorTimes();
  });

  workspace.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled || pending) return;
    const data = button.dataset;
    if (button.matches("[data-account-link-close]")) return linkDialog.close();
    if (data.linkRequest) {
      const kind = data.linkRequest;
      const row = kind === "booking" ? chosenBooking() : kind === "visit" ? chosenVisit() : queue.find(q => q.queue_id === Number(data.linkId));
      if (!row) return;
      linkForm.reset();
      linkForm.elements.target_type.value = kind;
      const id = row[kind === "booking" ? "booking_id" : kind === "visit" ? "visit_id" : "queue_id"];
      linkForm.elements.target_id.value = id;
      linkForm.elements.candidate_phone.value = row.phone_number ?? "";
      find("[data-account-link-record]").textContent = ({booking:"Reservation",visit:"Visit",queue:"Waitlist ticket"})[kind] + " #" + id +
        (row.contact_name ? " · " + row.contact_name : "");
      find("[data-account-link-feedback]").textContent = "Confirm the account phone number with the guest.";
      linkForm.querySelector('[type="submit"]').disabled = false;
      linkDialog.showModal();
      linkForm.elements.candidate_phone.focus();
      return;
    }
    if (data.resolveItem) {
      const order = serviceOrders.find(o => o.order_id === Number(data.orderId));
      if (order) resolveItem(order, order.items.find(i => i.order_item_id === Number(data.resolveItem)));
      return;
    }
    if (button.matches("[data-pay-table]") || data.payVisit) return update(async () => {
      const origin = sectionVersion;
      const id = data.payVisit || visitId;
      const {bill} = await restaurantRequest("/visits/" + id + "/bill");
      if (sectionVersion !== origin || !button.isConnected) return;
      if (!bill.can_pay) return bill.blocked_reason;
      return choosePayment(bill);
    });
    if (button.matches("[data-desk-clear-table]")) return update(async () => {
      const row = occupancy.find(t => t.table_id === tableId);
      if (!row?.clearance_visit_id || !window.confirm("Has table " + tableLabel(tableId) + " been fully cleared and cleaned?")) return;
      await restaurantSubmitOnce(flowBase + "/tables/" + tableId + "/clear", {visit_id:row.clearance_visit_id});
      return "Table clearing confirmed.";
    });
    if (button.matches("[data-desk-party-size]")) {
      const row = chosenBooking();
      const entered = window.prompt("Current party size", row.party_size);
      if (entered === null) return;
      const size = Number(entered);
      if (!Number.isInteger(size) || size < 1 || size > 20) { workspaceNotice.textContent = "Enter a party size from 1 to 20."; return; }
      return update(async () => {
        const fields = {party_size:size,expected_version:row.version};
        try { await restaurantRequest(bookingBase + "/" + row.booking_id + "/party-size", fields); return "Party size updated."; }
        catch (error) {
          if (error.code !== "PARTY_CHANGE_REQUIRES_WAITLIST") throw error;
          const alternative = occupancy.find(t => t.table_id === tableId && t.table_id !== row.table_id && t.capacity >= size && t.status === "available");
          if (alternative && window.confirm("Has the guest agreed to change to selected table " + tableLabel(tableId) + " for " + size + " guests?")) {
            await restaurantRequest(bookingBase + "/" + row.booking_id + "/party-size", {...fields,table_id:tableId,customer_agreed:"true"});
            return "Party size and agreed replacement table updated.";
          }
          if (!window.confirm("The reserved table cannot accommodate this party. Has the guest agreed to give up this reservation and join the current meal's waitlist?")) return "Reservation kept unchanged.";
          const result = await restaurantSubmitOnce(bookingBase + "/" + row.booking_id + "/transfer-to-waitlist", fields);
          return "Reservation transferred to waitlist ticket #" + result.transfer.queue_id + ". Existing preorders are retained.";
        }
      });
    }
    if (data.bookingPhase) {
      const row = chosenBooking();
      if (!row) return;
      const action = data.bookingPhase;
      if (action === "accept_offer" && !window.confirm("Has the guest agreed to use table " + tableLabel(row.offered_table_id) + "?")) return;
      const fields = action === "offer" ? { table_id: offerDraft?.table, expected_version: offerDraft?.version } :
        action === "accept_offer" ? { customer_agreed: "true", expected_version: row.version } :
        action === "ready" || action === "seat" ? { table_id: row.table_id, expected_version: row.version } : {};
      return update(async () => {
        const result = await restaurantRequest(bookingBase + "/" + row.booking_id + "/" + action, fields);
        if (result.visit) {
          tableId = result.visit.table_id;
          selectServiceVisit(result.visit.visit_id);
        }
        if (action === "offer") offerDraft = null;
        return { arrive: "Arrival recorded.", ready: "Table ready. The guest can now see this update.",
          seat: "Guest seated.", offer: "Replacement held. Ask the guest before changing the reservation.",
          accept_offer: "Replacement confirmed. Confirm when the table is ready." }[action];
      });
    }
    if (data.flowTicket) return update(async () => {
      const result = await restaurantRequest(flowBase + "/tickets/" + data.flowTicket + "/" + data.ticketAction,
        { expected_version: data.ticketVersion, ...(data.ticketAction === "seat" ? { table_id: data.calledTable } : {}) });
      if (result.visit) {
        tableId = result.visit.table_id;
        selectServiceVisit(result.visit.visit_id);
      }
      return "Ticket #" + data.flowTicket + (result.visit ? " seated." :
        data.ticketAction === "pass" ? " passed." : " cancelled.");
    });
    if (button.matches("[data-desk-disable-table]")) return update(async () => {
      const row = occupancy.find(table => table.table_id === tableId);
      if (!row) return;
      await restaurantRequest(flowBase + "/tables/" + row.table_id + "/disabled", { disabled: String(!row.is_disabled) });
      return row.is_disabled ? "Table enabled." : "Table disabled.";
    });
    if (button === changeTable) {
      if (arrivalOverride) resetArrivalOverride();
      else {
        const row = chosenBooking();
        arrivalOverride = { id: row.booking_id, version: row.version };
      }
      renderReception();
      if (arrivalOverride) checkIn.elements.table_id.focus();
      return;
    }
    if (button === rebase) {
      if (!editBooking.latest) return update(loadEditConflict);
      editBooking.version = editBooking.latest;
      editBooking.latest = null;
      rebase.hidden = true;
      editorSubmit.disabled = false;
      find("[data-desk-editor-error]").textContent = "Review your entries before saving again.";
      editorSubmit.focus();
      return;
    }
    if (button.matches("[data-desk-refresh]")) return update(async () => "");
    if (button.matches("[data-desk-close]")) return dialog.close();
    if (data.deskTask === "ready") {
      selectServiceVisit(readyVisits()[0]?.visit_id);
      focusReadyOrder = true;
      return navigate("service");
    }
    if (data.deskTask) {
      if (data.deskTask === "arrivals" && (dateFilter.value !== today() || slotFilter.value || phoneFilter.value)) {
        dateFilter.value = today();
        slotFilter.value = phoneFilter.value = "";
        bookingId = undefined;
        update(async () => "");
      }
      const target = find(data.deskTask === "arrivals" ? "#desk-bookings-title" : "#desk-waitlist-title");
      target.focus();
      target.scrollIntoView({ block: "start" });
      return;
    }
    if (data.deskBooking) {
      bookingId = Number(data.deskBooking);
      offerDraft = null;
      tableId = chosenBooking()?.table_id;
      renderReception();
      return update(async () => "");
    }
    if (data.deskTable) {
      tableId = tableIds[data.deskTable];
      const booking = chosenBooking();
      offerDraft = reservationFlow && booking ? { booking: booking.booking_id, table: tableId, version: booking.version } : null;
      feedback.textContent = "Table " + data.deskTable;
      return renderReception();
    }
    if (data.deskOpen === "service") {
      selectServiceVisit(visits.find(row => row.table_id === tableId && row.status === "seated")?.visit_id);
      return navigate("service");
    }
    if (data.deskOpen) return openDialog(data.deskOpen);
    if (data.liveVisit) {
      focusReadyOrder = false;
      selectServiceVisit(Number(data.liveVisit));
      return update(async () => "");
    }
    if (data.draftRemove !== undefined) {
      draft.splice(Number(data.draftRemove), 1);
      return renderDraft();
    }
    if (data.deskEditOrder) {
      const order = serviceOrders.find(row => row.order_id === Number(data.deskEditOrder));
      if (order) restaurantOrderEditor(order, "/frontdesk/orders/" + order.order_id + "/edit", serviceMenu,
        () => update(async () => "Order updated."));
      return;
    }
    if (button.matches("[data-place-desk-order]")) return update(async () => {
      let result;
      try {
        result = await restaurantSubmitOnce("/frontdesk/orders", { visit_id: visitId, ...restaurantOrderFields(draft) });
      } catch (error) {
        if (["PRICE_CHANGED", "DISH_UNAVAILABLE"].includes(error.code)) {
          const { items } = await restaurantRequest("/frontdesk/menu");
          for (const line of draft) {
            const dish = items.find(item => item.dish_id === line.dishId);
            line.unitPrice = dish ? Number(dish.price) : NaN;
          }
          renderDraft();
        }
        throw error;
      }
      if (!result.recoveredPrevious) draft = [];
      renderDraft();
      return "Order #" + result.order.order_id + (result.recoveredPrevious ? " recovered. Review the current draft before sending it." :
        " sent to the kitchen.");
    });
    if (data.deskWrite) return update(async () => {
      const table = tableLabel(chosenVisit()?.table_id);
      await restaurantRequest(data.deskWrite, {expected_version:data.orderVersion});
      if (data.deskWrite.endsWith("/serve")) return "Whole order served" + (table ? " at table " + table : "") + ".";
      return "Item cancelled.";
    });
    const closeConfirmation = find("[data-confirm-desk-close]");
    if (button.matches("[data-close-desk-visit],[data-keep-desk-visit]")) {
      closeConfirmation.hidden = button.matches("[data-keep-desk-visit]");
    }
    if (button.matches("[data-release-desk-table]")) return update(async () => {
      const { visit } = await restaurantRequest("/frontdesk/visits/" + visitId + "/close", {});
      selectServiceVisit(undefined);
      if (reservationFlow) return "Table closed. Confirm clearing after the table has been cleaned.";
      return visit.next_queue ? "Table released. Ticket #" + visit.next_queue.queue_id + " was called." : "Table released.";
    });
  });

  async function loadBillingDetail(record) {
    if (!record.matches("[data-billing-order][open]") || record.dataset.loaded) return;
    const detail = record.querySelector("[data-billing-detail]");
    const snapshot = record.dataset.snapshot;
    if (record.dataset.loading === snapshot) return;
    record.dataset.loading = snapshot;
    if (detail.contains(document.activeElement)) record.querySelector("summary").focus({preventScroll:true});
    detail.textContent = "Loading order…";
    try {
      const { order } = await restaurantRequest("/frontdesk/orders/" + record.dataset.billingOrder);
      if (!record.isConnected || record.dataset.snapshot !== snapshot) return;
      detail.innerHTML = '<p>Total · ¥' + esc(order.total_amount) + '</p><ul class="desk-service-list">' + order.items
        .filter(item => item.status !== "cancelled").map(item => '<li>' + item.quantity + ' × ' + esc(item.dish_name) + '</li>').join("") + '</ul>' +
        restaurantCancelledItems(order.items) + (order.visit_id && order.status !== "cancelled" && order.payment_status === "unpaid"
          ? deskButton("Review table payment", 'data-pay-visit="' + order.visit_id + '"') : '');
      record.dataset.loaded = "true";
    } catch (error) {
      if (record.dataset.snapshot === snapshot) detail.textContent = error.message;
    } finally {
      if (record.dataset.loading === snapshot) delete record.dataset.loading;
    }
  }
  workspace.addEventListener("toggle", event => {
    if (event.target.matches("[data-billing-order][open]")) loadBillingDetail(event.target);
  }, true);

  for (const field of [dateFilter, slotFilter]) field.addEventListener("change", () => {
    bookingId = undefined;
    if (dateFilter.value) update(async () => "");
  });
  phoneFilter.addEventListener("input", () => {
    clearTimeout(filtersTimer);
    filtersTimer = setTimeout(renderReception, 100);
  });
  for (const field of [billingOrderFilter, billingTableFilter]) field.addEventListener("input", renderBilling);
  billingPaymentFilter.addEventListener("change", renderBilling);

  async function poll() {
    if (polling || !canPoll()) return;
    polling = true;
    try {
      await refresh(true);
    } catch (error) {
      if (canPoll()) syncNotice.textContent = "Updates paused · Refresh";
    } finally {
      polling = false;
    }
  }
  setInterval(poll, 3000);
  if (reservationFlow) setInterval(updateCountdowns, 250);
  document.addEventListener("visibilitychange", poll);

  return (section, focus) => {
    if (view !== section) {
      ++sectionVersion;
      if (checkoutDialog?.open) checkoutDialog.close("cancel");
      workspaceNotice.textContent = "";
    }
    view = section;
    if (view !== "service") {
      focusReadyOrder = false;
      focusCloseoutVisit = undefined;
    }
    const sections = { reservations: find("[data-desk-reception]"), service: find("[data-desk-service-view]"),
      billing: find("[data-desk-billing]") };
    for (const [key, panel] of Object.entries(sections)) panel.hidden = key !== view;
    find("[data-desk-tasks]").hidden = view !== "reservations";
    showCloseout(view === "reservations");
    find("[data-desk-waitlist]").hidden = view !== "reservations";
    if (focus) (sections[view].querySelector("h2[tabindex]") ?? find("h1")).focus();
    refresh().catch(error => {
      if (view !== section) return;
      focusReadyOrder = false;
      workspaceNotice.textContent = error.message;
    });
  };
}
