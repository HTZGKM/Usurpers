const app = document.querySelector("#app"),
  nav = document.querySelector("#nav"),
  reduce = matchMedia("(prefers-reduced-motion: reduce)");
const dishSheet = document.querySelector(".dish-modal");
const {
  dishes,
  tables,
  tableIds,
  slots,
  categories: cats,
  account,
  staffLinks,
  reservationFlow,
} = JSON.parse(document.querySelector("#guest-data").textContent);
const reservationBase = reservationFlow ? "/reservation-api/bookings" : "/bookings";
const isStaff = staffLinks.length > 0;
const guestPageTransition = !isStaff && typeof createGuestPageTransition === "function"
  ? createGuestPageTransition({ document, reducedMotion: reduce })
  : null;
const customer = account?.role === "customer" ? account : null;
const loginPrompt = document.querySelector("#customer-login-prompt");
const menu = new Map(dishes.map((d) => [d.key, d]));
const tableLabels = new Map(Object.entries(tableIds).map(([label, id]) => [id, label]));
const imageBase = document.body.dataset.images;
function asset(dish, detail = false) {
  if (!dish.photo) return imageBase + "editorial/place-setting.webp";
  const folder = detail && dish.category === "pizza" ? "detail" : "catalog";
  return imageBase + folder + "/" + dish.photo + ".webp";
}
function showDishImage(dish) {
  const frame = dishSheet.querySelector(".dish-image");
  const thumbnailUrl = asset(dish);
  const detailUrl = asset(dish, true);
  const current = frame.firstElementChild;
  if (current?.complete && current.naturalWidth && current.getAttribute("src") === detailUrl) {
    current.alt = dish.name;
    return;
  }

  const thumbnail = new Image();
  thumbnail.alt = dish.name;
  thumbnail.fetchPriority = "high";
  thumbnail.onerror = () => {
    thumbnail.onerror = null;
    const fallback = imageBase + "editorial/place-setting.webp";
    if (thumbnailUrl !== fallback) thumbnail.src = fallback;
  };
  thumbnail.src = thumbnailUrl;
  frame.replaceChildren(thumbnail);
  if (thumbnailUrl === detailUrl) return;

  const fullImage = new Image();
  fullImage.alt = dish.name;
  fullImage.fetchPriority = "low";
  fullImage.src = detailUrl;
  fullImage.decode().then(() => {
    if (frame.firstElementChild === thumbnail) frame.replaceChildren(fullImage);
  }, () => {});
}
function mount(name) {
  app.replaceChildren(
    document.getElementById("view-" + name).content.cloneNode(true),
  );
}
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
const blank = () => ({
  draft: {
    date: today(),
    guests: 2,
    time: reservationFlow ? "" : "2",
    table: "",
  },
  booking: null,
  bag: [],
  bookingHistory: [],
  orderHistory: [],
});
let state = blank(),
  editingBooking = null,
  editConflict = null,
  pendingCreation = null,
  focusedBookingId = null;
let roomView3d = false;
let room3d = null;
const key = customer ? "double-portion-order-draft." + customer.username : null;
document.addEventListener("restaurant-profile-updated", event => {
  if (!customer || typeof event.detail?.name !== "string") return;
  const previousName = customer.name;
  customer.name = event.detail.name;
  if (!state.draft.name || state.draft.name === previousName) state.draft.name = customer.name;
});
try {
  const saved = key && JSON.parse(sessionStorage.getItem(key));
  if (saved?.draft) {
    for (const field of ["date", "guests", "time", "table"]) {
      if (saved.draft[field] != null) state.draft[field] = saved.draft[field];
    }
    state.bag = restoreMealBag(saved.bag, menu);
    pendingCreation = saved.pendingCreation ?? null;
  }
} catch {}
function persist() {
  if (!key) return;
  try {
    const { date, guests, time, table } = state.draft;
    sessionStorage.setItem(key, JSON.stringify({ draft: { date, guests, time, table }, bag: state.bag, pendingCreation }));
  } catch {}
}
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const btn = (label, action, cls = "secondary", attrs = "") =>
  '<button type="button" class="' +
  cls +
  '" data-action="' +
  esc(action) +
  '" ' +
  attrs +
  ">" +
  esc(label) +
  "</button>";

const pair = (a, b) =>
  '<div class="pair"><span>' +
  esc(a) +
  "</span><strong>" +
  esc(b) +
  "</strong></div>";

const names = [
  "Home",
  "Book a table",
  "Menu",
  "Delivery",
  "Your table",
  "My account",
  "Journal",
];
const aliases = {
  home: "Home",
  menu: "Menu",
  delivery: "Delivery",
  booking: "Book a table",
  journal: "Journal",
  "Journal article": "Journal",
  account: "My account",
  workspace: "My account",
  "Sign in": "Book a table",
  "Choose a time": "Book a table",
  "Review reservation": "Book a table",
  "Reservation confirmed": "Book a table",
  "Reservation details": "Book a table",
  "Checked-in visit": "Your table",
  "Your bag": "Your table",
  "Review order": "Your table",
  "Order status": "Your table",
  "Bag empty": "Your table",
  "Awaiting check-in": "Your table",
  "Dish details": "Menu/pizza",
};
function route() {
  let raw;
  try {
    raw = decodeURIComponent(location.hash.slice(1));
  } catch {
    return "Home";
  }
  if (Object.hasOwn(aliases, raw)) raw = aliases[raw];
  if (raw.startsWith("workspace/")) return "My account";
  if (raw === "Journal/archive") return raw;
  if (raw.startsWith("Journal/")) return "Journal";
  if (raw.startsWith("Menu/category/") && Object.hasOwn(cats, raw.slice(14))) return raw;
  if (raw.startsWith("Menu/") && menu.has(raw.slice(5))) return raw;
  return names.includes(raw) ? raw : "Home";
}
function go(name) {
  if (nav.open) nav.close();
  if (route() !== name) location.hash = encodeURIComponent(name);
  else show(false);
}

let renderStaffSection;
const adminTableSections = ["tables/timeline", "tables/calendar"];

function showWorkspace(focus) {
  const defaultSection = staffLinks[0][1];
  const requestedSection = location.hash.startsWith("#workspace/") ? location.hash.slice(11) : "";
  const knownSection = staffLinks.some(([, key]) => key === requestedSection) ||
    (account.role === "admin" && adminTableSections.includes(requestedSection));
  const section = knownSection ? requestedSection : defaultSection;
  const hash = section === defaultSection ? "#workspace" : "#workspace/" + section;
  if (location.hash !== hash) history.replaceState(null, "", hash);
  if (!renderStaffSection) {
    app.className = account.role + "-page";
    mount("workspace");
    if (account.role === "kitchen") {
      renderStaffSection = mountKitchenWorkspace(app.querySelector("[data-kitchen]"));
    } else if (account.role === "frontdesk") {
      renderStaffSection = mountFrontdeskWorkspace(app.querySelector("[data-frontdesk]"), goWorkspace, reservationFlow);
    } else {
      renderStaffSection = mountAdminWorkspace(app.querySelector("[data-admin]"), tables, dishes, goWorkspace, reservationFlow);
    }
    document.title = { frontdesk: "Front desk", kitchen: "Kitchen", admin: "Administrator" }[account.role] + " · Double Portion";
  }
  for (const link of document.querySelectorAll(".staff-nav-link")) {
    if (link.dataset.action === "workspace:" + section.split("/")[0]) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  renderStaffSection(section, focus);
}

function goWorkspace(section) {
  if (nav.open) nav.close();
  const hash = section === staffLinks[0][1] ? "#workspace" : "#workspace/" + section;
  if (account.role === "admin") {
    if (location.hash !== hash) history.pushState(null, "", hash);
    showWorkspace(true);
    return;
  }
  if (location.hash === hash) showWorkspace(true);
  else location.hash = hash;
}

function promptCustomerSignIn() {
  if (!loginPrompt) return;
  const view = route();
  loginPrompt.querySelector("[data-customer-login-copy]").textContent = view === "Book a table"
    ? "Sign in to check table availability and make a reservation."
    : view === "Your table" ? "Sign in to view your reservations, orders and bag."
      : "Sign in to add dishes to your bag.";
  loginPrompt.showModal();
}

function openCustomerLogin() {
  const returnTo = location.hash;
  const fromDish = dishSheet.open && Boolean(detailKey);
  if (loginPrompt?.open) loginPrompt.close();
  const fromVisit = route() === "Your table";
  const fromBooking = route() === "Book a table";
  history.pushState({ returnTo, fromDish, fromVisit, fromBooking }, "", "#My%20account");
  show(true);
}
function animate(el, ms) {
  if (!reduce.matches)
    el?.animate(
      [
        { opacity: 0.15, transform: "translateY(4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: ms, easing: "ease-out" },
    );
}

let lastAvailability = null;
let availabilityKey = "";
let availabilityLoading = false;
let availabilityError = false;
let availabilityVersion = 0;
let customerPending = false;
let customerFeedback = "";
let visitRefreshNoticeTimer;
let customerVisit = null;
let customerLoaded = false;
let customerRefreshVersion = 0;

function available(t, d) {
  if (lastAvailability?.tables.has(tableIds[t[0]])) return true;
  if (reservationFlow) return false;
  const original = editingBooking;
  return Boolean(lastAvailability && original?.table === t[0] &&
    original.date === d.date && original.time === d.time && t[1] >= d.guests);
}

function syncAvailability(force = false, background = false) {
  const d = { ...state.draft };
  const query = reservationFlow ? restaurantQuery("/reservation-api/available", {
    date: d.date, arrival_time: d.time, party_size: d.guests,
    ...(editingBooking ? { booking_id: editingBooking.id } : {}),
  }) : restaurantQuery("/tables/available", { date: d.date, time_slot_id: d.time, party_size: d.guests });
  if (query === availabilityKey && !force) return;
  const version = ++availabilityVersion;
  const retrying = force && query === availabilityKey && availabilityError;
  availabilityKey = query;
  availabilityLoading = !background;
  availabilityError = retrying;
  return restaurantRequest(query).then(({ tables: rows, times }) => {
    if (version !== availabilityVersion) return;
    const ids = new Set(rows.map(table => table.table_id));
    const unchanged = background && !availabilityError && lastAvailability &&
      ids.size === lastAvailability.tables.size && [...ids].every(id => lastAvailability.tables.has(id)) &&
      JSON.stringify(times) === JSON.stringify(lastAvailability.times);
    lastAvailability = { tables: ids, draft: d, times };
    availabilityLoading = false;
    availabilityError = false;
    if (!unchanged && app.querySelector("#reservation")) syncDraft();
  }).catch(() => {
    if (version !== availabilityVersion) return;
    availabilityLoading = false;
    availabilityError = true;
    if (app.querySelector("#reservation")) syncDraft();
  });
}

const availabilityReady = () => Boolean(lastAvailability && !availabilityLoading && !availabilityError);

function prettyDate(v, options = {}) {
  return new Date(v + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...options,
  });
}
function bookingSummary(d) {
  return (
    prettyDate(d.date) +
    " · " +
    (slots[d.time] ?? d.time) +
    " · " +
    d.guests +
    (Number(d.guests) === 1 ? " guest" : " guests") +
    (d.table ? " · Table " + d.table : "")
  );
}
function disposeRoom3D() {
  if (!room3d) return;
  room3d.dispose();
  room3d = null;
}
function roomNote(message) {
  const note = app.querySelector("[data-room-note]");
  if (note) note.textContent = message || "";
}
function selectRoomTable(label) {
  if (state.booking && !editingBooking && !pendingCreation) return;
  if (!availabilityReady()) return;
  state.draft.table = label;
  syncDraft();
}
function pushRoomState(d) {
  if (!room3d) return;
  const locked = Boolean(state.booking && !editingBooking && !pendingCreation);
  const source = lastAvailability?.draft ?? d;
  room3d.update({
    selected: d?.table ?? "",
    isAvailable: (label) => {
      if (locked) return false;
      const table = tables.find((row) => row[0] === label);
      return Boolean(table) && available(table, source);
    },
  });
}
function syncRoom(d) {
  const host = app.querySelector("[data-room-3d]");
  const toggle = app.querySelector('[data-action="toggle-room"]');
  const floor = app.querySelector(".floor-cover .floor:not(.floor-3d)");
  if (!host || !toggle) {
    disposeRoom3D();
    return;
  }
  toggle.setAttribute("aria-pressed", String(roomView3d));
  toggle.setAttribute("aria-label", roomView3d ? "Show 2D seating view" : "Show 3D seating view");
  host.hidden = !roomView3d;
  if (floor) floor.hidden = roomView3d;
  if (!roomView3d) {
    disposeRoom3D();
    return;
  }
  if (!room3d) {
    if (typeof window.mountRoom3D !== "function") {
      roomView3d = false;
      host.hidden = true;
      if (floor) floor.hidden = false;
      toggle.setAttribute("aria-pressed", "false");
      toggle.setAttribute("aria-label", "Show 3D seating view");
      roomNote("3D view could not load. Showing the floor plan.");
      return;
    }
    roomNote("");
    try {
      room3d = window.mountRoom3D(host, { tables, reduce, onSelect: selectRoomTable });
    } catch {
      room3d = null;
      roomView3d = false;
      host.hidden = true;
      if (floor) floor.hidden = false;
      toggle.setAttribute("aria-pressed", "false");
      toggle.setAttribute("aria-label", "Show 3D seating view");
      roomNote("3D view could not start. Showing the floor plan.");
      return;
    }
  }
  pushRoomState(d);
}
function bookingView() {
  mount("booking");
  disposeRoom3D();
  if (!customer) return;
  if (!state.booking && (customerQueue || customerVisit)) {
    app.querySelector(".panel h2").textContent = "Your current visit";
    const summary = document.createElement("section");
    summary.innerHTML = '<p>Your account already has an active table or waitlist ticket. Finish this visit before making another reservation.</p>' +
      btn("View your visit", "Your table", "primary");
    app.querySelector("#reservation").replaceWith(summary);
    app.querySelectorAll(".seat").forEach(button => { button.disabled = true; });
    syncRoom(state.booking ?? state.draft);
    return;
  }
  const locked = !!state.booking && !editingBooking && !pendingCreation;
  const d = locked ? state.booking : state.draft;
  const form = app.querySelector("#reservation");
  const heading = app.querySelector(".panel h2");
  if (locked) {
    const checkedIn = customerVisit?.booking_id === d.id;
    const table = checkedIn ? tableLabel(customerVisit.table_id) || d.table : d.table;
    heading.textContent = "Your reservation";
    const confirmation = document.createElement("div");
    confirmation.innerHTML =
      '<div class="booking-reservation-card">' +
      (checkedIn ? guestStatus("arrived", reservationFlow ? "Seated" : "Checked in") : reservationStatus(d)) +
      reservationFacts({ ...d, table }) + '<div class="booking-contact">' + guestFacts([["Guest name", d.name]]) + '</div></div>' +
      btn(checkedIn ? "Explore the menu" : "View your visit", checkedIn ? "Menu" : "Your table", "primary") +
      (checkedIn || (reservationFlow && !d.canEdit) ? '' : '<div class="booking-actions">' + btn("Edit reservation", "edit") +
        btn("Cancel reservation", "ask-cancel", "secondary booking-cancel", 'aria-controls="inline-confirm" aria-expanded="false"') +
        '</div><section id="inline-confirm" class="booking-cancel-confirmation" aria-labelledby="booking-cancel-title" hidden></section>') +
      (customerFeedback ? '<p class="statusline" role="status">' + esc(customerFeedback) + '</p>' : '');
    form.replaceWith(confirmation);
    app.querySelector(".floor-cover .legend").hidden = true;
    app.querySelectorAll(".seat").forEach((button) => {
      button.disabled = true;
      button.setAttribute(
        "aria-pressed",
        button.dataset.action.slice(5) === table,
      );
    });
    syncRoom(d);
    return;
  }
  form.querySelector("#date").min = today();
  for (const field of ["date", "guests"])
    form.querySelector("#" + field).value = d[field];
  const dateField = form.querySelector("#date");
  if (!dateField.validity.valid) dateField.value = d.date = dateField.min;
  installBookingCalendar(form, app.querySelector("#booking-calendar"));
  if (editingBooking) {
    heading.textContent = "Edit reservation";
    if (!editConflict) form.insertAdjacentHTML(
      "afterend",
      '<div class="booking-actions">' + btn("Keep original reservation", "discard") + '</div>',
    );
  }
  syncDraft();
}
function renderArrivalTimes(picker, times) {
  const signature = times.join(",");
  if (picker.dataset.times === signature) return;
  const focused = picker.contains(document.activeElement) ? document.activeElement.dataset.action : null;
  picker.dataset.times = signature;
  const groups = { lunch: [], dinner: [] };
  for (const time of times) {
    groups[time < "17:00" ? "lunch" : "dinner"].push(btn(time, "time:" + time, "choice", 'aria-pressed="false"'));
  }
  for (const group of picker.querySelectorAll("[data-arrival-group]")) {
    const choices = groups[group.dataset.arrivalGroup];
    group.hidden = !choices.length;
    group.querySelector(".booking-time-grid").innerHTML = choices.join("");
  }
  if (focused) {
    Array.from(picker.querySelectorAll("button")).find(button => button.dataset.action === focused)
      ?.focus({ preventScroll: true });
  }
}

function syncDraft() {
  const d = state.draft;
  syncAvailability();
  const ready = availabilityReady();
  const timePicker = app.querySelector("[data-arrival-times]");
  const times = lastAvailability?.draft.date === d.date && lastAvailability?.draft.guests === d.guests
    ? lastAvailability.times ?? [] : [];
  if (timePicker) {
    timePicker.setAttribute("aria-busy", String(availabilityLoading && !times.length));
    renderArrivalTimes(timePicker, times);
  }
  const tableAvailable = ready && d.table && tables.some(t => t[0] === d.table && available(t, d));
  const invalidated = ready && d.table && !tableAvailable;
  if (invalidated && !editConflict && !pendingCreation) d.table = "";
  const floor = app.querySelector(".floor-cover .floor");
  floor.setAttribute("aria-busy", String(availabilityLoading));
  let availableCount = 0;
  floor.querySelectorAll(".seat").forEach((b) => {
    const t = tables.find((t) => t[0] === b.dataset.action.slice(5));
    b.disabled = !available(t, lastAvailability?.draft ?? d);
    if (!ready && !b.disabled) b.setAttribute("aria-disabled", "true");
    else b.removeAttribute("aria-disabled");
    if (!b.disabled) availableCount++;
    b.setAttribute("aria-pressed", !b.disabled && t[0] === d.table);
  });
  app
    .querySelectorAll('[data-action^="time:"]')
    .forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.action.slice(5) === d.time),
    );
  const selected = Boolean(tableAvailable);
  const summary = app.querySelector("#summary");
  const noTimes = reservationFlow && ready && !times.length;
  const hint = availabilityLoading ? "Checking table availability…" : availabilityError ? "We couldn’t load available tables. Your date and party size are saved here." :
    noTimes ? "No arrival times fit this date and party size." :
    reservationFlow && !times.includes(d.time) ? "Choose an arrival time first." :
    selected ? "Table " + d.table + " selected." : !availableCount ? "No tables available. Try another dining time or date." :
    invalidated ? "Your previous table is unavailable. Choose another table." :
    "Choose from " + availableCount + (availableCount === 1 ? " available table." : " available tables.");
  if (summary.textContent !== hint) summary.textContent = hint;
  const floorLink = app.querySelector('[data-action="focus-floor"]');
  floorLink.hidden = availabilityError;
  floorLink.disabled = !ready || !availableCount;
  const retry = app.querySelector('[data-action="retry-availability"]');
  const restoreAvailabilityFocus = document.activeElement === retry && !availabilityError;
  retry.hidden = !availabilityError;
  retry.setAttribute("aria-disabled", String(availabilityLoading));
  app.querySelector("[data-table-availability]").toggleAttribute("data-load-error", availabilityError);
  if (restoreAvailabilityFocus) (floorLink.disabled || !floorLink.getClientRects().length ? summary : floorLink).focus();
  const review = app.querySelector("[data-booking-review]");
  if (d.table) review.hidden = false;
  const continueButton = app.querySelector(".booking-continue");
  continueButton.hidden = review.hidden;
  continueButton.disabled = !selected;
  if (!review.hidden) {
    const details = app.querySelector("[data-booking-selection]");
    const markup = reservationFacts({ ...d, table: d.table || "Not selected" });
    if (details.innerHTML !== markup) details.innerHTML = markup;
  }
  const submit = app.querySelector("#reservation button[type=submit]");
  submit.disabled = customerPending || !customerLoaded || !selected || Boolean(pendingCreation || editConflict);
  submit.textContent = customerPending ? "Saving…" : editingBooking ? "Save reservation" : "Confirm reservation";
  app.querySelector("[data-booking-recovery]").hidden = !pendingCreation;
  const conflict = app.querySelector("[data-booking-conflict]");
  conflict.hidden = !editConflict;
  if (editConflict) {
    conflict.querySelector("[data-booking-conflict-copy]").textContent = editConflict.message;
    const reviewConflict = conflict.querySelector('[data-action="review-booking-conflict"]');
    reviewConflict.hidden = Boolean(editConflict.latest && (editConflict.latest.status !== "booked" ||
      (reservationFlow && !editConflict.latest.canEdit)));
    reviewConflict.textContent = editConflict.latest ? "Keep my entries and review" : "Fetch latest reservation";
    const discard = conflict.querySelector('[data-action="discard"]');
    discard.hidden = false;
    discard.textContent = reviewConflict.hidden ? "View current reservation status" : "Discard my changes";
  }
  app.querySelector("[data-booking-feedback]").textContent = customerFeedback;
  syncRoom(d);
  persist();
}
function bagButton() {
  const value = mealTotal(state.bag);
  const quantity = state.bag.reduce((sum, line) => sum + line.quantity, 0);
  return quantity
    ? btn("View bag (" + quantity + ") · ¥" + value, "view-bag", "primary menu-bag")
    : "";
}
// Visual feedback only. Native button clicks and browser scrolling stay in control.
let menuPress;
function clearMenuPress(event) {
  if (!menuPress || (event?.pointerId != null && event.pointerId !== menuPress.id)) return;
  menuPress.row.removeAttribute("data-touch-pressed");
  menuPress = null;
}
app.addEventListener("pointerdown", event => {
  if (event.pointerType !== "touch") return;
  clearMenuPress();
  const row = event.target.closest(".menu-section button.row");
  if (!event.isPrimary || !row) return;
  menuPress = { row, id: event.pointerId, x: event.clientX, y: event.clientY };
  row.setAttribute("data-touch-pressed", "");
}, { passive: true });
app.addEventListener("pointermove", event => {
  if (menuPress?.id === event.pointerId &&
      Math.hypot(event.clientX - menuPress.x, event.clientY - menuPress.y) > 8) clearMenuPress(event);
}, { passive: true });
for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
  document.addEventListener(type, clearMenuPress, { passive: true, capture: true });
window.addEventListener("blur", clearMenuPress);
window.addEventListener("pagehide", clearMenuPress);

let menuEndCategory = "";
let lastMenuScroll = 0;
function menuView() {
  mount("menu");
  app.append(app.querySelector("[data-bag-receipt]"));
  menuEndCategory = "";
  lastMenuScroll = scrollY;
  // Cached failures may finish before the cloned menu is mounted.
  for (const image of app.querySelectorAll(".menu-section .row img")) {
    const fallback = imageBase + "editorial/place-setting.webp";
    const recover = () => {
      if (image.getAttribute("src") !== fallback) image.src = fallback;
    };
    image.addEventListener("error", recover, { once: true });
    if (image.complete && !image.naturalWidth) recover();
  }
  app.querySelector("#bag-entry").innerHTML = bagButton();
}
function syncMenuPrices(root) {
  for (const label of root.querySelectorAll("[data-menu-price]")) {
    const dish = menu.get(label.dataset.menuPrice);
    label.classList.toggle("sold-out", dish.sold);
    label.textContent = dish.sold ? "Sold out" : "¥" + dish.price;
  }
}
function scrollToMenuCategory(category, behavior = "instant") {
  const section = document.getElementById("section-" + category);
  const tools = app.querySelector(".menu-tools");
  if (!section || !tools) return;
  const top = section.getBoundingClientRect().top - tools.offsetHeight - 20;
  const scrollLimit = document.scrollingElement.scrollHeight - innerHeight;
  menuEndCategory = scrollY + top >= scrollLimit ? category : "";
  lastMenuScroll = scrollY;
  window.scrollBy({ top, behavior });
  syncMenuCategory();
}
function syncMenuCategory() {
  const tools = app.querySelector(".menu-tools");
  if (!tools) return;
  const boundary = Math.max(tools.getBoundingClientRect().bottom, tools.offsetHeight + 8) + 18;
  const links = [...tools.querySelectorAll(".menu-categories button")];
  if (scrollY < lastMenuScroll) menuEndCategory = "";
  lastMenuScroll = scrollY;
  const scrollLimit = document.scrollingElement.scrollHeight - innerHeight;
  const atEnd = scrollLimit > 0 && scrollLimit - scrollY <= 2;
  const current = atEnd
    ? links.find((button) => button.dataset.action === "section:" + menuEndCategory) ?? links.at(-1)
    : links.findLast((button) => {
        const section = document.getElementById(button.getAttribute("aria-controls"));
        return section.getBoundingClientRect().top <= boundary;
      }) ?? links[0];
  for (const button of links) {
    if (button === current) button.setAttribute("aria-current", "location");
    else button.removeAttribute("aria-current");
  }
}
let detailKey = "",
  detailLineId = null,
  detailQty = 1;
function stepper(k, n) {
  return (
    '<div class="stepper">' +
    btn(
      "−",
      "minus:" + k,
      "",
      'aria-label="Decrease quantity" ' +
        (n <= 1 ? "disabled" : ""),
    ) +
    '<b aria-live="polite">' +
    n +
    "</b>" +
    btn(
      "+",
      "plus:" + k,
      "",
      'aria-label="Increase quantity" ' + (n >= 99 ? "disabled" : ""),
    ) +
    "</div>"
  );
}
function detailLine() {
  const note = dishSheet.querySelector(".dish-note textarea").value.trim();
  return makeMealLine(menu.get(detailKey), detailLineId, detailQty, note);
}
function dishFeedback(message = "") {
  const feedback = dishSheet.querySelector(".dish-error");
  feedback.textContent = message;
  feedback.hidden = !message;
}
const rollingPrices = new WeakMap();
function updateRollingPrice(output, amount, animateChange = true) {
  const previous = rollingPrices.get(output);
  if (animateChange && previous?.amount === amount) return;

  const before = previous?.reels.length
    ? previous.reels.map(({ animation, digits, start, end }) => {
        const progress = animation.effect.getComputedTiming().progress ?? 0;
        return digits[Math.round(start + (end - start) * progress)];
      }).join("")
    : String(previous?.amount ?? amount);
  previous?.reels.forEach(({ animation }) => animation.cancel());

  const value = "¥" + amount;
  let accessibleValue = output.querySelector(".price-value");
  let display = output.querySelector(".price-reels");
  if (!display) {
    accessibleValue = document.createElement("span");
    accessibleValue.className = "price-value";
    display = document.createElement("span");
    display.className = "price-reels";
    display.setAttribute("aria-hidden", "true");
    output.replaceChildren(accessibleValue, display);
  }
  accessibleValue.textContent = value;
  const reels = [];
  const current = { amount, reels };
  rollingPrices.set(output, current);
  const after = String(amount);
  if (!previous || !animateChange || reduce.matches || !display.animate ||
      !/^\d+$/.test(after) || !/^[\d ]+$/.test(before)) {
    display.textContent = value;
    return;
  }

  const width = Math.max(before.length, after.length);
  const from = before.padStart(width);
  const to = after.padStart(width);
  const direction = amount > previous.amount ? 1 : -1;
  const stagger = Math.min(55, 110 / Math.max(1, width - 1));
  display.textContent = "¥";
  for (let index = 0; index < width; index++) {
    const reel = document.createElement("span");
    reel.className = "price-reel";
    const track = document.createElement("span");
    track.className = "price-track";
    const last = Number(to[index]);
    const digits = [from[index]];
    for (let step = 4; step > 0; step--) {
      digits.push(String((last - direction * step + 10) % 10));
    }
    digits.push(to[index]);
    if (direction < 0) digits.reverse();
    for (const digit of digits) {
      const cell = document.createElement("span");
      cell.className = "price-reel-digit";
      cell.textContent = digit;
      track.append(cell);
    }
    reel.append(track);
    display.append(reel);
    const start = direction > 0 ? 0 : digits.length - 1;
    const end = digits.length - 1 - start;
    const animation = track.animate(
      [start, end].map((position) => ({ transform: `translateY(${-100 * position / digits.length}%)` })),
      { duration: 340 + (width - 1 - index) * stagger, easing: "cubic-bezier(.16,.72,.35,1)", fill: "both" },
    );
    reels.push({ animation, digits, start, end });
  }
  Promise.allSettled(reels.map(({ animation }) => animation.finished)).then(() => {
    if (rollingPrices.get(output) !== current) return;
    display.textContent = value;
    reels.length = 0;
  });
}

function updateDetail(animatePrice = true) {
  const line = detailLine();
  dishFeedback();
  dishSheet.querySelector("[data-dish-quantity]").innerHTML = stepper("detail", detailQty);
  updateRollingPrice(dishSheet.querySelector("[data-dish-total]"), mealTotal([line]), animatePrice);
}
let detailCheck = null;
function showDetail(k, lineId = null) {
  if (detailKey === k && detailLineId === lineId && dishSheet.open) return;
  detailCheck = null;
  const dish = menu.get(k);
  const editingLine = state.bag.find((line) => line.id === lineId);
  detailKey = k;
  detailLineId = lineId;
  detailQty = editingLine?.quantity ?? 1;
  showDishImage(dish);
  dishSheet.querySelector(".context").textContent = editingLine ? "Edit bag item" : cats[dish.category];
  dishSheet.querySelector("#dish-name").textContent = dish.name;
  dishSheet.querySelector(".dish-description").textContent = dish.description;
  const action = dishSheet.querySelector(".primary");
  action.removeAttribute?.("aria-busy");
  delete action.dataset.added;
  action.disabled = dish.sold;
  action.dataset.action = !customer ? "customer-sign-in" : "add";
  action.textContent = dish.sold
    ? "Sold out"
    : !customer ? "Sign in to add to bag" : editingLine ? "Save changes" : "Add to bag";
  const previewPrice = dishSheet.querySelector(".dish-preview-price");
  previewPrice.hidden = Boolean(customer) || dish.sold;
  previewPrice.textContent = "¥" + dish.price;
  const canCustomize = Boolean(customer) && !dish.sold;
  dishSheet.querySelector(".dish-customization").hidden = !canCustomize;
  dishSheet.querySelector(".dish-options").hidden = !canCustomize;
  dishFeedback();
  if (canCustomize) {
    dishSheet.querySelector(".dish-note textarea").value = editingLine?.note ?? "";
    updateDetail(false);
  }
  if (!dishSheet.open) dishSheet.showModal();
  dishSheet.scrollTop = 0;
  animate(dishSheet, 180);
}
function leaveDetail() {
  if (detailLineId !== null) {
    dishSheet.close();
    detailKey = "";
    detailLineId = null;
  } else if (history.state?.dishFromMenu) history.back();
  else {
    history.replaceState(null, "", "#Menu");
    show(false);
  }
}
let dishExit = null;
function dismissDish() {
  if (dishExit || !dishSheet.open) return;
  if (reduce.matches) return leaveDetail();
  const startRoute = location.href;
  const animation = dishSheet.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 120, easing: "ease-out", fill: "forwards",
  });
  dishExit = animation;
  animation.finished.then(() => {
    if (dishExit !== animation) return;
    if (dishSheet.open && location.href === startRoute) leaveDetail();
    if (!dishSheet.open || location.href !== startRoute || !history.state?.dishFromMenu) {
      animation.cancel();
      dishExit = null;
    }
  }, () => {});
}
async function checkAndSaveDetail(button) {
  if (detailCheck || button.disabled || !dishSheet.open) return;
  const dish = menu.get(detailKey);
  const ticket = {};
  detailCheck = ticket;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const latest = await restaurantRequest("/menu/" + dish.id + "/check", undefined, "GET", AbortSignal.timeout(10000));
    if (latest.username !== customer.username) { location.reload(); return; }
    if (detailCheck !== ticket || !dishSheet.open) return;
    dish.sold = latest.price == null;
    const changed = !dish.sold && Number(latest.price) !== dish.price;
    if (changed) dish.price = Number(latest.price);
    if (dish.sold || changed) {
      syncMenuPrices(document.getElementById("view-menu").content);
      syncMenuPrices(app);
      if (dish.sold) button.textContent = "Sold out";
      else updateDetail(false);
      dishFeedback(dish.sold ? "This dish just sold out. It was not added." :
        "The price has changed. Review the new total and confirm again.");
      return;
    }
    button.disabled = false;
    saveDetailToBag();
  } catch {
    if (detailCheck === ticket && dishSheet.open)
      dishFeedback("Could not check this dish. Your changes are still here. Please try again.");
  } finally {
    if (detailCheck === ticket) {
      detailCheck = null;
      button.removeAttribute("aria-busy");
      if (!dish.sold && !button.dataset.added) button.disabled = false;
    }
  }
}
function positionBagNotice() {
  const notice = app.querySelector("[data-bag-receipt]");
  if (!notice?.textContent) return;
  const navBox = app.querySelector(".guest-navigation").getBoundingClientRect();
  const toolsBox = app.querySelector(".menu-tools").getBoundingClientRect();
  const anchor = navBox.bottom > 0 ? navBox : toolsBox;
  const top = anchor.bottom > 0 && anchor.bottom < innerHeight - 100 ? anchor.bottom : 0;
  notice.style.setProperty("--notice-left", Math.max(12, anchor.left) + "px");
  notice.style.setProperty("--notice-top", Math.max(12, top + 10) + "px");
}
let bagReceiptTimer;
let bagReceiptExitTimer;
const BAG_RECEIPT_HOLD = 6500;
const BAG_RECEIPT_EXIT = 280;

function dismissBagReceipt(receipt) {
  clearTimeout(bagReceiptTimer);
  clearTimeout(bagReceiptExitTimer);
  if (!receipt) return;
  const clear = () => {
    receipt.classList.remove("is-leaving");
    receipt.textContent = "";
  };
  if (reduce.matches) {
    clear();
    return;
  }
  // Keep the text in place while the receipt slides back down, then clear it.
  receipt.classList.add("is-leaving");
  bagReceiptExitTimer = setTimeout(clear, BAG_RECEIPT_EXIT);
}
function announceBagAddition(line) {
  const receipt = app.querySelector("[data-bag-receipt]");
  // A modal makes the menu inert. Announce only after the menu is accessible again.
  dishSheet.addEventListener("close", () => {
    if (!receipt?.isConnected || dishSheet.open) return;
    clearTimeout(bagReceiptTimer);
    clearTimeout(bagReceiptExitTimer);
    receipt.classList.remove("is-leaving");
    receipt.textContent = "Added " + line.quantity + " × " + line.name + " to your bag.";
positionBagNotice();
    bagReceiptTimer = setTimeout(() => dismissBagReceipt(receipt), BAG_RECEIPT_HOLD);
  }, { once: true });
}
function saveDetailToBag() {
  if (!dishSheet.open || dishSheet.querySelector('[data-action="add"]').disabled) return;
  const line = detailLine();
  const editing = detailLineId !== null;
  try {
    state.bag = mergeMealLine(state.bag, line, detailLineId);
  } catch (error) {
    dishFeedback(error.message);
    return;
  }
  persist();
  if (!editing) {
    dishSheet.querySelector('[data-action="add"]').disabled = true;
    dishSheet.querySelector('[data-action="add"]').dataset.added = "true";
    announceBagAddition(line);
  }
  leaveDetail();
  if (editing) show(false);
}

function mealLineMarkup(line, editable = false, cancelItemId = null) {
  const unavailable = editable && mealLineUnavailable(line, menu);
  return '<article class="order-line" aria-label="' + esc(line.name) + '">' +
    '<div class="order-line-copy"><strong>' + esc(line.name) + '</strong>' +
    (line.progress ? '<span class="dish-progress" data-stage="' + esc(line.stage) + '">' + esc(line.progress) + '</span>' : '') +
    '<small>¥' + line.unitPrice + ' each</small>' +
    (line.note ? '<small>Kitchen note: ' + esc(line.note) + '</small>' : '') +
    '</div><div class="order-line-amount">' +
    (editable && !unavailable ? '' : '<small>× ' + line.quantity + '</small>') +
    '<b>¥' + mealTotal([line]) + '</b></div>' +
    (editable ? '<div class="order-line-actions' + (unavailable ? ' sold-out-actions' : '') + '">' +
      (unavailable ? '<span class="order-unavailable">Sold out · Remove to continue</span>' : stepper(line.id, line.quantity) + btn("Edit item", "edit-line:" + line.id, "bag-line-button")) +
      btn("Remove", "remove-line:" + line.id, "bag-line-button order-destructive", 'aria-label="Remove ' + esc(line.name) + '"') + '</div>' : '') +
    (cancelItemId == null ? '' : '<div class="order-line-actions">' +
      btn("Cancel item", "cancel-item:" + cancelItemId, "cancel-line-link", 'aria-label="Cancel ' + esc(line.name) + '"') + '</div>') +
    '</article>';
}
const bookingLabels = { booked: "Reserved", arrived: "Checked in", cancelled: "Cancelled", no_show: "Missed reservation", transferred: "Moved to waitlist" };
const phaseLabels = { reserved: "Reserved", ready: "Table ready", waiting_to_seat: "Arrived · waiting to be seated",
  seated: "Seated", closed: "Visit ended", no_show: "Missed reservation", cancelled: "Cancelled",
  arrival_unresolved: "Arrived · seating not recorded", past: "Past reservation", transferred: "Moved to waitlist" };
const activeReservation = booking => booking.status === "booked" &&
  (reservationFlow ? ["reserved", "ready", "waiting_to_seat"].includes(booking.phase) : booking.date >= today());
const orderLabels = { active: "In service", completed: "Served", cancelled: "Cancelled" };
const tableLabel = (id) => tableLabels.get(id) ?? (id == null ? "" : "T" + id);

function bookingRecord(row) {
  return {
    id: row.booking_id, table: tableLabel(row.table_id), date: row.booking_date,
    time: row.arrival_label ?? Object.keys(slots).find(id => slots[id] === row.time_slot) ?? row.time_slot,
    guests: row.party_size, name: row.contact_name, status: row.status, version: row.version,
    phase: row.phase, deadline: row.deadline_label, estimate: row.estimate, canEdit: row.can_customer_edit,
  };
}

function orderLines(row) {
  const dishStatuses = {
    waiting: row.order_type === "preorder" && !row.visit_id ? "Awaiting check-in" : "Waiting for kitchen",
    cooking: "Being prepared", ready: "Ready to serve", served: "Served", cancelled: "Cancelled",
  };
  return row.items.map(item => ({
    name: item.dish_name, quantity: item.quantity, unitPrice: Number(item.unit_price), note: item.note,
    stage: item.supply_issue ? "issue" : item.status,
    progress: item.supply_issue ? "Front desk is arranging a cancellation or replacement" :
      row.queue_id && !row.visit_id ? "Held until you are seated from the waitlist" :
        restaurantPreorderWaiting(row, item) || dishStatuses[item.status] || item.status,
  }));
}

function customerPage() {
  return ["Book a table", "Your table", "My account"].includes(route());
}

let customerQueue = null;
let customerBill = null;
let customerSyncError = "";
let resumeOrderHistory = null;
let checkingVisit = false;
const bookingStatusVisible = () => route() === "Book a table" && !editingBooking &&
  !app.querySelector("#reservation, #inline-confirm:not([hidden])");
const visitUpdatesAllowed = () => (route() === "Your table" || bookingStatusVisible()) && !document.hidden && !customerPending &&
  !document.querySelector("dialog[open]");

async function refreshCustomer({ background = false } = {}) {
  const version = ++customerRefreshVersion;
  try {
    if (reservationFlow) await restaurantRefreshOperations();
    const [reservationData, orderData, visits, waitlist] = await Promise.all([
      restaurantRequest(reservationBase), restaurantRequest("/orders"), reservationFlow ? [] : restaurantSeating(),
      reservationFlow ? { queue: null } : restaurantRequest("/waiting-queue/mine"),
    ]);
    const visit = (reservationFlow ? reservationData.visit : visits[0]) ?? null;
    const billData = visit ? await restaurantRequest("/visits/" + visit.visit_id + "/bill") : null;
    const orders = orderData.orders;
    if (version !== customerRefreshVersion || (background && !visitUpdatesAllowed())) return;
    const queue = reservationFlow ? reservationData.queue : waitlist.queue;
    const bill = billData ? currentVisitBill(billData.bill, orders) : null;
    const reservations = reservationData.bookings.map(bookingRecord);
    const openDetails = new Map();
    if (background) {
      if (route() === "Book a table" && customerLoaded && !customerSyncError &&
          JSON.stringify([visit, queue, reservations]) === JSON.stringify([customerVisit, customerQueue, state.bookingHistory])) return;
      if (customerLoaded && !customerSyncError && JSON.stringify([visit, queue, bill, reservations, orders]) ===
          JSON.stringify([customerVisit, customerQueue, customerBill, state.bookingHistory, state.orderHistory])) return;
      await Promise.all([...app.querySelectorAll("[data-order-record][open]")].map(async record => {
        const id = record.dataset.orderRecord;
        const last = record.querySelector("[data-order-lines]").renderedOrder;
        const current = orders.find(order => String(order.order_id) === id);
        if (!last || !current) return;
        // Scheduled items can enter the kitchen without changing the order version.
        const previous = state.orderHistory.find(order => order.order_id === current.order_id);
        const unchanged = last.version === current.version && previous?.queued_item_count === current.queued_item_count;
        openDetails.set(id, unchanged ? last : (await restaurantRequest("/orders/" + id)).order);
      }));
      if (version !== customerRefreshVersion || !visitUpdatesAllowed()) return;
    }
    customerVisit = visit;
    customerQueue = queue;
    customerBill = bill;
    customerSyncError = "";
    state.booking = reservations.find(row => row.id === visit?.booking_id) ??
      reservations.find(row => row.id === focusedBookingId && activeReservation(row)) ??
      reservations.find(row => row.phase === "waiting_to_seat") ?? reservations.find(activeReservation) ?? null;
    state.bookingHistory = reservations;
    state.orderHistory = orders;
    customerLoaded = true;
    if (background) {
      if (route() === "Book a table") bookingView();
      else visitView(openDetails);
      return;
    }
  } catch (error) {
    if (background) {
      if (version !== customerRefreshVersion || !visitUpdatesAllowed()) return;
      customerSyncError = "Updates are delayed. " + error.message;
      const status = app.querySelector("[data-visit-sync]");
      if (status) status.textContent = customerSyncError;
      return;
    }
    if (version === customerRefreshVersion) {
      if (route() === "Your table") customerSyncError = "Could not refresh your visit. " + error.message;
      else customerFeedback = error.message;
    }
  }
  if (version === customerRefreshVersion && customerPage() && !editingBooking) {
    if (route() === "Book a table" && app.querySelector("#reservation") &&
        !state.booking && !customerQueue && !customerVisit) syncDraft();
    else if (route() === "My account" && app.querySelector("[data-account-reservation]")) renderAccountReservation();
    else show(false);
  }
  return version === customerRefreshVersion && !customerSyncError;
}

async function runCustomer(control, message, work) {
  if (customerPending) return;
  customerPending = true;
  control.disabled = true;
  customerFeedback = "";
  const finishWaiting = beginCustomerWait(message);
  try {
    await work();
  } catch (error) {
    customerFeedback = error.message;
    if (["PRICE_CHANGED", "DISH_UNAVAILABLE"].includes(error.code)) {
      try {
        const { items } = await restaurantRequest("/menu");
        const current = new Map(items.map(item => [item.dish_id, item]));
        for (const dish of dishes) {
          const latest = current.get(dish.id);
          dish.sold = !latest;
          if (latest) dish.price = Number(latest.price);
        }
        // Keep the next menu visit in sync as well as any rows already on screen.
        syncMenuPrices(document.getElementById("view-menu").content);
        syncMenuPrices(app);
        state.bag = restoreMealBag(state.bag, menu);
        persist();
      } catch {
        customerFeedback += " Use Refresh to load the current menu.";
      }
    }
    if (["TABLE_UNAVAILABLE", "CAPACITY_INSUFFICIENT"].includes(error.code) && app.querySelector("#reservation")) {
      syncAvailability(true);
    }
    if (["ORDER_CHANGED", "BOOKING_CHANGED", "ACTIVE_RESERVATION_EXISTS", "STALE_VERSION", "VERSION_CONFLICT", "BILL_CHANGED", "BILL_NOT_READY"].includes(error.code)) {
      await refreshCustomer();
    }
  } finally {
    finishWaiting();
    customerPending = false;
    if (control.isConnected) control.disabled = false;
    if (customerPage()) show(false);
  }
}

function reservationFields(draft) {
  return { booking_date: draft.date, [reservationFlow ? "arrival_time" : "time_slot_id"]: draft.time,
    party_size: draft.guests, table_id: tableIds[draft.table] };
}

function bookingDetailsPath(id) {
  return reservationBase + "/" + id + (reservationFlow ? "" : "/edit");
}

async function loadCustomerEditConflict() {
  const message = "This reservation changed. Your entries have been kept.";
  editConflict = { message };
  try {
    const { booking } = await restaurantRequest(bookingDetailsPath(editingBooking.id));
    const latest = bookingRecord(booking);
    editConflict.latest = latest;
    if (latest.status !== "booked" || (reservationFlow && !latest.canEdit)) {
      editConflict.message += " The reservation is now " + (bookingLabels[latest.status] ?? latest.status) + ".";
      return;
    }
    editConflict.message += " Latest: " + latest.date + " · " + (slots[latest.time] ?? latest.time) +
      " · " + latest.guests + " guests · " + (latest.table ? "Table " + latest.table : "Unassigned") + ".";
  } catch {
    editConflict.message += " The latest reservation could not load.";
  }
}

async function resolveReservationCreation() {
  const request = pendingCreation;
  let booking;
  try {
    ({ booking } = await restaurantRequest(reservationBase, request));
  } catch (error) {
    if ([400, 403, 404, 409, 422].includes(error.status) || ["TABLE_UNAVAILABLE", "CAPACITY_INSUFFICIENT", "BOOKING_DATE_IN_PAST", "ARRIVAL_TOO_SOON",
      "OUTSIDE_SERVICE", "RESERVATION_REFRESH"].includes(error.code)) {
      pendingCreation = null;
      persist();
      throw error;
    }
    throw new Error("We could not confirm your reservation. Use Recover reservation to check the original request.");
  }
  try {
    const { booking: latest } = await restaurantRequest(bookingDetailsPath(booking.booking_id));
    const recovered = bookingRecord(latest);
    const desired = reservationFields(state.draft);
    const changed = request.booking_date !== desired.booking_date || request.party_size !== desired.party_size ||
      request.table_id !== desired.table_id || (request.arrival_time ?? request.time_slot_id) !== state.draft.time;
    ++customerRefreshVersion;
    pendingCreation = null;
    focusedBookingId = recovered.id;
    state.booking = recovered.status === "booked" || recovered.status === "arrived" ? recovered : null;
    customerLoaded = true;
    if (changed && recovered.status === "booked" && (!reservationFlow || recovered.canEdit)) {
      editingBooking = recovered;
      customerFeedback = "Reservation recovered. Review and save any changes you still want.";
    } else {
      state.draft = { ...recovered };
      customerFeedback = recovered.status === "booked" && ["reserved", "ready", "waiting_to_seat", undefined].includes(recovered.phase)
        ? "Reservation confirmed." : "Reservation recovered. Current status: " +
          (phaseLabels[recovered.phase] ?? bookingLabels[recovered.status] ?? recovered.status) + ".";
    }
    persist();
    if (app.querySelector("#reservation")) syncAvailability(true);
  } catch {
    throw new Error("Your reservation was saved. Use Recover reservation to load its details.");
  }
}

function guestStatus(status, label) {
  return '<span class="history-status guest-status" data-status="' + esc(status) + '">' + esc(label) + '</span>';
}

function reservationStatus(booking) {
  if (!reservationFlow) return guestStatus(booking.status, bookingLabels[booking.status] ?? booking.status);
  const phase = booking.phase ?? booking.status;
  const tone = { ready: "called", waiting_to_seat: "awaiting", seated: "arrived", closed: "arrived",
    no_show: "cancelled", reserved: "booked" }[phase] ?? phase;
  return guestStatus(tone, phaseLabels[phase] ?? bookingLabels[phase] ?? phase);
}

function visitEstimate(estimate) {
  if (!estimate) return "No reliable seating estimate yet.";
  const start = new Date(estimate.earliest_at);
  const end = new Date(estimate.latest_at);
  const range = (a, b) => a === b ? a : a + "–" + b;
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" });
  const minutes = value => Math.max(0, Math.ceil((value - Date.now()) / 60000));
  return "Estimated seating around " + range(local.format(start), local.format(end)) +
    " · " + range(minutes(start), minutes(end)) + " min remaining.";
}

function guestFacts(facts) {
  return '<dl class="guest-facts">' + facts.map(([label, value]) =>
    '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>'
  ).join("") + '</dl>';
}

function guestCount(guests) {
  return guests + (Number(guests) === 1 ? " guest" : " guests");
}

function reservationFacts(booking) {
  const facts = [["Date", prettyDate(booking.date, { year: "numeric" })],
    [reservationFlow ? "Arrival time" : "Dining time", slots[booking.time] ?? (booking.time || "Choose a time")]];
  if (reservationFlow && booking.deadline) facts.push(["Check in by", booking.deadline]);
  facts.push(["Table", booking.table || "Unassigned"], ["Guests", guestCount(booking.guests)]);
  return guestFacts(facts);
}

function renderAccountReservation() {
  const panel = app.querySelector("[data-account-reservation]");
  const message = customerFeedback || (customerLoaded ? "" : "Checking your reservation…");
  const booking = state.booking;
  const checkedIn = booking && customerVisit?.booking_id === booking.id;
  const title = checkedIn ? "Current reservation" : "Upcoming reservation";
  const facts = booking && reservationFacts(checkedIn ? { ...booking, table: tableLabel(customerVisit.table_id) } : booking);
  const action = checkedIn ? btn("View your visit", "Your table", "primary account-visit-link") :
    btn("View reservation", "Book a table", "primary account-visit-link");
  panel.innerHTML = (message ? '<p class="history-caption" role="status">' + esc(message) + '</p>' : '') +
    (customerLoaded && booking ? '<section class="account-visit" aria-labelledby="account-reservation-title">' +
      '<div class="account-visit-heading"><h3 id="account-reservation-title">' + title + '</h3>' +
      reservationStatus(booking) + '</div>' + facts +
      '<div class="account-visit-actions">' + action + '</div></section>' : '');
}

function historyGroup(title, records, empty, past = false) {
  if (!records && !empty) return "";
  return '<section class="history-group' + (past ? ' history-group--past' : '') + '"><h3>' + title + '</h3>' +
    (records || '<p class="history-empty">' + empty + '</p>') + '</section>';
}

function renderVisitHistory(openOrders, openDetails) {
  const section = app.querySelector("[data-visit-history]");
  if (!section || !customerLoaded) return;
  const currentBookingId = state.booking?.id;
  const upcoming = state.bookingHistory.filter(activeReservation);
  const upcomingIds = new Set(upcoming.map(booking => booking.id));
  const currentOrders = [];
  const pastOrders = [];
  for (const order of state.orderHistory) {
    const belongsToVisit = customerVisit && order.visit_id === customerVisit.visit_id;
    const upcomingPreorder = order.order_type === "preorder" && !order.visit_id && upcomingIds.has(order.booking_id);
    const heldForQueue = customerQueue && !order.visit_id && order.queue_id === customerQueue.queue_id;
    const group = order.status !== "cancelled" && (belongsToVisit || upcomingPreorder || heldForQueue) ? currentOrders : pastOrders;
    group.push(orderRecord(order));
  }
  function bookingRecordMarkup(booking) {
    return '<article class="reservation-history-record">' + reservationFacts(booking) +
      '<div class="reservation-record-actions">' + reservationStatus(booking) +
      '</div></article>';
  }
  function orderRecord(order) {
    const timestamp = order.created_at?.replace(" ", "T");
    const placed = new Date(timestamp && (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + "Z"));
    const validDate = Number.isFinite(placed.getTime());
    const timeZone = "Asia/Shanghai";
    const date = validDate ? placed.toLocaleDateString("en-GB", { timeZone, dateStyle: "medium" }) : "";
    const time = validDate ? placed.toLocaleTimeString("en-GB", { timeZone, timeStyle: "short" }) : "";
    const awaitingCheckIn = order.order_type === "preorder" && !order.visit_id && order.status === "active";
    const status = awaitingCheckIn ? (order.queue_id ? "Held for waitlist seating" : "Awaiting check-in") : orderLabels[order.status] ?? order.status;
    const number = (order.order_type === "preorder" ? "Preorder #" : "Order #") + order.order_id;
    const paymentLabels = { paid: "Paid", refunded: "Refunded", partially_refunded: "Partially refunded" };
    const payment = order.payment_status === "unpaid" && order.status !== "cancelled"
      ? (customerBill?.later && !customerBill.orderIds.includes(order.order_id) && order.visit_id === customerVisit?.visit_id ? "Next bill" :
        order.visit_id && order.unfinished_item_count === 0 ? "Payment due" : "Pay after all dishes are served")
      : paymentLabels[order.payment_status];
    const amount = Number(order.total_amount);
    const table = tableLabel(order.table_id);
    return '<details class="history-record" data-order-record="' + order.order_id + '"><summary>' +
      '<span class="order-record-main"><strong>' + esc(number) + '</strong><span class="order-record-total">' +
      (order.total_amount != null && Number.isFinite(amount) ? '¥' + amount : '—') + '</span></span>' +
      '<span class="order-record-meta">' + [date, time, table && "Table " + table].filter(Boolean).map(value =>
        '<span>' + esc(value) + '</span>').join("") + '</span>' +
      '<span class="order-record-footer"><span class="order-record-statuses">' +
      guestStatus(awaitingCheckIn ? "awaiting" : order.status, status) +
      (payment ? guestStatus(order.payment_status, payment) : '') +
      '</span><span class="order-disclosure-action"><span>View order</span><span>Hide details</span></span></span>' +
      '</summary><div data-order-lines></div></details>';
  }
  const otherUpcoming = upcoming.filter(booking => booking.id !== currentBookingId).map(bookingRecordMarkup);
  const pastReservations = state.bookingHistory.filter(booking => booking.id !== currentBookingId && !upcomingIds.has(booking.id))
    .reverse().map(bookingRecordMarkup);
  section.innerHTML = historyGroup("Current orders", currentOrders.join("")) +
    historyGroup("Other upcoming reservations", otherUpcoming.join("")) +
    historyGroup("Order history", pastOrders.join(""), "No past orders yet.", true) +
    historyGroup("Reservation history", pastReservations.join(""), "No past reservations yet.", true);
  for (const record of section.querySelectorAll("[data-order-record]")) {
    const body = record.querySelector("[data-order-lines]");
    async function loadOrder() {
      if (!record.open || record.dataset.loaded || body.getAttribute("aria-busy") === "true") return;
      body.setAttribute("aria-busy", "true");
      body.innerHTML = '<p class="order-loading" role="status">Loading order…</p>';
      try {
        const { order } = await restaurantRequest("/orders/" + record.dataset.orderRecord);
        renderSubmittedOrder(body, order);
        record.dataset.loaded = "true";
      } catch (error) {
        body.innerHTML = '<p class="order-load-error" role="alert">' + esc(error.message) + '</p>' +
          '<button type="button" class="secondary">Retry loading order</button>';
        body.querySelector("button").addEventListener("click", loadOrder);
      } finally {
        body.removeAttribute("aria-busy");
      }
    }
    record.addEventListener("toggle", loadOrder);
    const orderId = record.dataset.orderRecord;
    if (openOrders.has(orderId) || orderId === String(resumeOrderHistory)) record.open = true;
    if (record.open && openDetails.has(orderId)) {
      renderSubmittedOrder(body, openDetails.get(orderId));
      record.dataset.loaded = "true";
    }
  }
  resumeOrderHistory = null;
}

function renderSubmittedOrder(body, order) {
  body.renderedOrder = order;
  const base = "/orders/" + order.order_id;
  const items = order.items.filter(item => item.status !== "cancelled");
  body.innerHTML = orderLines({ ...order, items }).map((line, index) => {
    const item = items[index];
    const cancelItemId = item.status === "waiting" && order.payment_status === "unpaid" ? item.order_item_id : null;
    return mealLineMarkup(line, false, cancelItemId);
  }).join("") + pair("Total", "¥" + Number(order.total_amount)) + restaurantCancelledItems(order.items) +
    (restaurantCanEditOrder(order)
      ? btn("Edit order", "edit-submitted-order") + btn("Cancel order", "cancel-submitted-order", "secondary order-destructive") : "") +
    (order.payment_status === "unpaid" && order.visit_id
      ? (customerBill?.canPay && customerBill.orderIds.includes(order.order_id)
          ? btn("Pay table bill · ¥" + customerBill.totalCents / 100, "pay-visit", "primary")
          : "<p>Check the table bill for this order. Dishes added after checkout starts are billed separately.</p>") : "");
  body.onclick = async event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "pay-visit") return; // Handled by the shared visit action.
    if (action === "edit-submitted-order") {
      const available = dishes.filter(dish => !dish.sold)
        .map(dish => ({ dish_id: dish.id, dish_name: dish.name, price: dish.price }));
      return restaurantOrderEditor(order, base + "/edit", available, async () => {
        customerFeedback = "Order updated.";
        resumeOrderHistory = order.order_id;
        await refreshCustomer();
      });
    }
    if (action !== "cancel-submitted-order" && !action.startsWith("cancel-item:")) return;
    const wholeOrder = action === "cancel-submitted-order";
    const name = wholeOrder ? "order #" + order.order_id : items.find(item =>
      String(item.order_item_id) === action.split(":")[1])?.dish_name || "this item";
    if (!await confirmGuestOrder("Cancel " + name + "?",
      wholeOrder ? "All remaining items in this order will be cancelled." : "This item will be removed from your order.",
      wholeOrder ? "Keep order" : "Keep item", wholeOrder ? "Cancel order" : "Cancel item", true)) return;
    const suffix = action === "cancel-submitted-order" ? "/cancel" : "/items/" + action.split(":")[1] + "/cancel";
    runCustomer(button, action === "cancel-submitted-order" ? "Cancelling your order…" : "Cancelling this item…", async () => {
      await restaurantRequest(base + suffix, { expected_version: order.version });
      customerFeedback = action === "cancel-submitted-order" ? "Order cancelled." : "Item cancelled.";
      resumeOrderHistory = order.order_id;
      await refreshCustomer();
    });
  };
}

function waitlistMarkup() {
  if (!customerQueue) return state.booking ? "" :
    '<section class="visit-access visit-summary"><h3>Visiting without a reservation?</h3>' +
    '<p>Ask the front desk for a table or a waitlist ticket when you arrive.</p></section>';
  const called = customerQueue.status === "called";
  const table = tableLabel(customerQueue.called_table_id);
  const ahead = customerQueue.parties_ahead == null ? NaN : Number(customerQueue.parties_ahead);
  const status = called ? "Table ready" : "Waiting for a table";
  const instruction = called ? "Show this ticket at the front desk so staff can seat you." :
    "Stay nearby. When a table is ready, you’ll see it here and can show your ticket at the front desk.";
  const facts = [["Guests", guestCount(customerQueue.party_size)]];
  if (called && table) facts.unshift(["Table", table]);
  else if (!called && Number.isFinite(ahead)) facts.push(["Groups ahead", String(ahead)]);
  return '<section class="visit-access visit-summary" aria-labelledby="visit-ticket-title">' +
    '<div class="visit-summary-heading"><h3 id="visit-ticket-title">Waitlist ticket #' + esc(customerQueue.queue_id) + '</h3>' +
    guestStatus(called ? "called" : "waiting", status) + '</div>' + guestFacts(facts) +
    '<p>' + esc(instruction) + '</p>' +
    (reservationFlow ? '<p>This ticket is valid for this meal period. Ask the front desk to leave the queue; any held preorder is cancelled together.</p>' :
      '<p>Ask the front desk if you need to leave the queue.</p>') + '</section>';
}

function visitSummary() {
  const booked = state.booking;
  if (!customerVisit && !booked) return "";
  const seated = Boolean(customerVisit);
  const actualTable = seated ? tableLabel(customerVisit.table_id) : "";
  const heading = seated ? "Your table" : "Your reservation";
  const status = seated ? guestStatus("arrived", reservationFlow ? "Seated" : "Checked in") :
    reservationFlow ? reservationStatus(booked) : guestStatus("awaiting", "Awaiting check-in");
  const hasSeatedReservation = seated && booked && booked.id === customerVisit.booking_id;
  const facts = seated && !hasSeatedReservation ? guestFacts([["Table", actualTable]]) :
    reservationFacts(seated ? { ...booked, table: actualTable } : booked);
  const instructions = reservationFlow ? {
    waiting_to_seat: ["You’re checked in", visitEstimate(booked?.estimate)],
    ready: ["Your table is ready", "See the front desk when you’re ready to be seated."],
    reserved: ["Check in at the front desk", "Give staff the name on your reservation. You can order once seated."],
  }[booked?.phase] : ["Check in at the front desk",
    "When you arrive, give staff the name on your reservation. Once they check you in, you can place a dine-in order."];
  return '<section class="visit-access visit-summary" aria-labelledby="visit-summary-title">' +
    '<div class="visit-summary-heading"><h3 id="visit-summary-title">' + heading + '</h3>' + status + '</div>' + facts +
    (seated || !instructions ? '' : '<div class="visit-check-in"><h4>' + esc(instructions[0]) + '</h4>' +
      '<p>' + esc(instructions[1]) + '</p>' +
      '<p class="visit-update-note" data-visit-sync>' + esc(customerSyncError || "This page updates automatically while you’re here.") + '</p></div>') + '</section>';
}

function preorderMarkup(blocked) {
  const bookings = state.bookingHistory.filter(row => activeReservation(row) && (reservationFlow || slots[row.time]));
  if (!bookings.length || !state.bag.length) return "";
  return '<form class="restaurant-inline-form" data-create-preorder><label>Reservation<select name="booking_id" required>' +
    bookings.map(row => '<option value="' + row.id + '">' + esc(bookingSummary(row)) + '</option>').join("") +
    '</select></label><button type="submit" class="primary"' + (blocked ? ' disabled' : '') +
    '>Preorder from your bag</button></form>';
}
function currentVisitBill(quote, orders) {
  if (!quote) return null;
  return {
    hasOrders: quote.order_ids.length > 0 || orders.some(o => o.visit_id === quote.visit_id && o.status !== "cancelled"),
    later: quote.later_orders, orderIds: quote.order_ids, totalCents: quote.total_cents,
    canPay: quote.can_pay, blockedReason: quote.blocked_reason,
  };
}

function visitBillMarkup(bill) {
  if (!bill?.hasOrders) return "";
  const amount = "¥" + bill.totalCents / 100;
  const count = bill.orderIds.length;
  return '<section class="visit-access visit-summary visit-bill" aria-labelledby="visit-bill-title">' +
    '<div class="visit-summary-heading"><h3 id="visit-bill-title">Table bill</h3><strong>' + amount + '</strong></div>' +
    (count ? '<p>' + count + (count === 1 ? ' unpaid order' : ' unpaid orders') + ' for this visit</p>' +
      (bill.canPay ? (bill.later ? "<p>New dishes will be billed separately.</p>" : "") + btn("Pay " + amount, "pay-visit", "primary") : '<p>' + esc(bill.blockedReason || "Waiting for all dishes to be served or cancelled.") + '</p>') : '<p>No balance due for this visit.</p>') + '</section>';
}

function visitView(openDetails = new Map()) {
  if (!customer) {
    mount("table");
    return;
  }
  const previousTotal = app.querySelector("[data-bag-total]");
  const lines = state.bag;
  const value = mealTotal(lines);
  const blocked = lines.some((line) => mealLineUnavailable(line, menu));
  const overview = visitSummary() + visitBillMarkup(customerBill) + '<div data-saved-receipts></div>';
  const bagFirst = history.state?.visitBag && lines.length > 0;
  let body = bagFirst ? "" : overview;
  if (lines.length) {
    body += '<section class="visit-bag" aria-labelledby="visit-bag-heading">' +
      '<div class="visit-summary-heading"><h3 id="visit-bag-heading" tabindex="-1">Your bag</h3>' +
      '<span class="visit-bag-value">Bag total <strong class="rolling-price" data-bag-total aria-live="polite" aria-atomic="true"></strong></span></div>';
    body += '<div id="lines">' + lines.map((line) => mealLineMarkup(line, true)).join("") + "</div>";
    body += "</section>";
  }
  if (!customerLoaded) {
    if (!customerFeedback && !customerSyncError) body += '<p role="status">Checking your visit…</p>';
  } else if (!customerVisit) {
    if (!state.booking && !customerQueue) {
      body += '<section class="visit-access visit-summary"><h3>Reserve a table in advance</h3>' +
        '<p>Choose a date, time and table before you arrive.</p>' + btn("Book a table", "Book a table", "primary") + '</section>';
    }
    body += preorderMarkup(blocked) + waitlistMarkup() + '<div class="visit-shortcuts">' + btn("Explore the menu", "Menu") + '</div>';
  } else {
    body += lines.length
      ? (blocked ? '<p class="order-unavailable">Remove sold-out items before placing an order.</p>' : '') +
        btn("Place order", "order", "primary", blocked ? "disabled" : "") + btn("Add another dish", "Menu")
      : "<p>Your bag is empty.</p>" +
        btn("Explore the menu", "Menu", "primary");
  }
  if (bagFirst) body += overview;
  if (state.booking || customerVisit || customerQueue || customerFeedback || customerSyncError) {
    body += '<div class="visit-shortcuts">' + btn("Check for updates", "refresh-visit") + '</div>';
  }
  body += '<p class="statusline" data-visit-sync role="status">' + esc(customerFeedback || customerSyncError) + '</p>';
  const openOrders = new Set([...app.querySelectorAll("[data-order-record][open]")].map(record => record.dataset.orderRecord));
  const focused = document.activeElement;
  const focusedOrder = focused?.closest("[data-order-record]")?.dataset.orderRecord;
  const focusedAction = app.contains(focused) ? focused.dataset.action : null;
  const cancelledLists = [...app.querySelectorAll(".restaurant-cancelled-items[open]")].map(list => list.closest("[data-order-record]").dataset.orderRecord);
  mount("table");
  app.querySelector(".panel h2").textContent = "Your visit";
  app.querySelector("[data-details]").innerHTML = body;
  const total = app.querySelector("[data-bag-total]");
  if (total) {
    if (previousTotal) total.replaceWith(previousTotal);
    updateRollingPrice(previousTotal ?? total, value);
  }
  renderVisitHistory(openOrders, openDetails);
  tableCheckout.render();
  for (const id of cancelledLists) {
    const list = app.querySelector('[data-order-record="' + id + '"] .restaurant-cancelled-items');
    if (list) list.open = true;
  }
  const focusRoot = focusedOrder ? app.querySelector('[data-order-record="' + focusedOrder + '"]') : app;
  const nextFocus = focusedAction ? focusRoot?.querySelector('[data-action="' + CSS.escape(focusedAction) + '"]') : null;
  (nextFocus ?? (focusedOrder && focusRoot ? focusRoot.querySelector("summary") : null))?.focus({ preventScroll: true });
}

let previousGuestRoute = "";
let previousPage = "",
  menuScroll = 0;
function show(transition = true) {
  if (isStaff) {
    showWorkspace(transition);
    return;
  }
  const requested = route();
  const changedRoute = previousGuestRoute !== requested;
  const betweenMainPages = changedRoute && names.includes(previousGuestRoute) && names.includes(requested);
  previousGuestRoute = requested;
  if (changedRoute && menuPourLayer) stopMenuPour();
  if (betweenMainPages) startMenuPour();
  // Never blend an outgoing section over a newly mounted destination.
  if (guestPageTransition) {
    guestPageTransition.run(() => renderGuestPage(transition), { animate: false });
  } else {
    renderGuestPage(transition);
  }
}

function prepareGuestHeading(heading) {
  if (!heading || heading.dataset.motionHeading !== undefined) return;
  heading.dataset.motionHeading = "";
  heading.setAttribute("aria-label", heading.innerText.replace(/\s+/g, " ").trim());
  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const characterCount = Array.from(heading.textContent.replace(/\s/g, "")).length;
  heading.style.setProperty("--letter-step", Math.min(60, 400 / Math.max(1, characterCount - 1)) + "ms");
  let index = 0;
  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    for (const word of node.textContent.split(/(\s+)/)) {
      if (!word || /^\s+$/.test(word)) {
        fragment.append(document.createTextNode(word));
        continue;
      }
      const group = document.createElement("span");
      group.className = "motion-word";
      group.setAttribute("aria-hidden", "true");
      for (const character of word) {
        const letter = document.createElement("span");
        letter.className = "motion-letter";
        letter.style.setProperty("--letter-index", index++);
        letter.textContent = character;
        group.append(letter);
      }
      fragment.append(group);
    }
    node.replaceWith(fragment);
  }
}

document.addEventListener("click", event => {
  const entry = event.target.closest(".journal-feed a[href='#Journal/archive']");
  if (entry && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    history.replaceState({ ...history.state, journalEntry: entry.closest("footer") ? "footer" : "top" }, "");
  }
});

function restoreMenuPosition() {
  const position = history.state?.menuPosition;
  if (!Number.isFinite(position?.y)) return false;
  window.scrollTo({ top: position.y, behavior: "instant" });
  app.querySelector('[data-action="' + CSS.escape(position.action) + '"]')?.focus({ preventScroll: true });
  syncMenuCategory();
  return true;
}
function renderGuestPage(transition = true) {
  const raw = route();
  const page = raw.startsWith("Menu/") ? "Menu" : raw;
  const category = raw.startsWith("Menu/category/") ? raw.slice(14) : "";
  const dish = page === "Menu" && !category ? raw.slice(5) : "";
  const wasDishOpen = dishSheet.open;
  if (dishExit && (!dish || detailKey !== dish)) {
    dishExit.cancel();
    dishExit = null;
  }
  if (wasDishOpen && !dish && !(page === "Your table" && detailLineId !== null)) {
    dishSheet.close();
    detailKey = "";
    detailLineId = null;
  }
  if (page === "Menu" && previousPage === "Menu") {
    if (dish) {
      app.querySelector("[data-bag-receipt]").textContent = "";
      showDetail(dish);
    } else {
      document.querySelector("#bag-entry").innerHTML = bagButton();
      if (!restoreMenuPosition() && !wasDishOpen) {
        if (category) scrollToMenuCategory(category);
        else if (Number.isFinite(history.state?.menuY)) window.scrollTo(0, history.state.menuY);
        syncMenuCategory();
      }
    }
    return;
  }
  if (previousPage === "Menu") menuScroll = scrollY;
  if (previousPage === "Book a table" && page !== "Book a table") {
    roomView3d = false;
    disposeRoom3D();
  }
  const changed = previousPage !== page,
    focusAction = document.activeElement?.dataset.action;
  previousPage = page;
  app.className = {
    Home: "home",
    "Book a table": "booking",
    "Your table": "visit",
    Menu: "menu-page",
    "My account": "account-page",
    Delivery: "delivery-page",
    Journal: "journal-page",
    "Journal/archive": "journal-archive-page",
  }[page] ?? "";
  if (page === "Book a table") bookingView();
  else if (page === "Menu") menuView();
  else if (page === "Your table") visitView();
  else if (page === "My account") {
    mount("account");
    if (!customer && (history.state?.fromDish || history.state?.fromVisit || history.state?.fromBooking)) {
      const label = history.state.fromBooking ? "Back to booking" : history.state.fromVisit ? "Back to your visit" : "Back to dish";
      app.querySelector(".account-modes")?.insertAdjacentHTML("beforebegin", btn(label, "cancel-dish-login"));
    }
    if (customer) renderAccountReservation();
    if (!account && history.state?.expired) {
      setAccountMode("login", "Your session expired. Sign in again to continue.");
    } else if (!account && history.state?.signedOut) {
      history.replaceState(null, "");
      setAccountMode("login", "You have signed out.");
    }
  } else {
    mount({ Home: "home", Delivery: "delivery", Journal: "journal", "Journal/archive": "journal-archive" }[page]);
  }
  if (customer && (page === "Home" || page === "Your table")) tableCheckout.refresh();
  app.toggleAttribute("data-guest-enter", changed && !reduce.matches);
  prepareGuestHeading(app.querySelector("h1"));
  for (const link of document.querySelectorAll(".guest-navigation [data-action], .guest-directory .nav-link")) {
    const section = page === "Journal/archive" ? "Journal" : page;
    if (link.dataset.action === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (page === "Journal/archive") {
    for (const post of app.querySelectorAll(".archive-post")) {
      const details = post.querySelector("details");
      const button = app.querySelector('[aria-controls="' + post.id + '"]');
      details.open = (history.state?.journalOpen || []).includes(post.id);
      button.setAttribute("aria-expanded", String(details.open));
      details.addEventListener("toggle", () => {
        if (!post.isConnected || route() !== "Journal/archive") return;
        button.setAttribute("aria-expanded", String(details.open));
        const journalOpen = [...app.querySelectorAll(".archive-post details[open]")].map(item => item.closest("article").id);
        history.replaceState({ ...history.state, journalOpen }, "");
      });
    }
  }
  const heading = app.querySelector(page.startsWith("Journal") ? "h1" : "h2");
  if (page === "Journal") heading.tabIndex = -1;
  const pageTitle = { "Journal/archive": "Journal archive", "Your table": "Your visit" }[page] ?? page;
  document.title = pageTitle + " · Double Portion";
  if (changed && page === "Your table" && history.state?.visitBag && app.querySelector("#visit-bag-heading")) {
    const bagHeading = app.querySelector("#visit-bag-heading");
    bagHeading.scrollIntoView({ block: "start", behavior: "instant" });
    bagHeading.focus({ preventScroll: true });
  } else if (changed && page === "Journal" && history.state?.journalEntry) {
    const entry = app.querySelector(history.state.journalEntry === "footer" ? ".journal-feed-footer a" : ".journal-archive-entry");
    entry.scrollIntoView({block:"center",behavior:"instant"});
    entry.focus({preventScroll:true});
  } else if (changed) {
    window.scrollTo(0, page === "Menu" ? menuScroll : 0);
    if (transition) {
      heading?.focus({ preventScroll: true });
    }
  } else if (focusAction) {
    [...app.querySelectorAll("[data-action]")]
      .find((b) => b.dataset.action === focusAction && !b.disabled)
      ?.focus({ preventScroll: true });
  }
  if (dish) {
    restoreMenuPosition();
    showDetail(dish);
  } else if (page === "Menu" && restoreMenuPosition()) return;
  else if (category) scrollToMenuCategory(category);
  else if (page === "Menu") syncMenuCategory();
}

let accountSwapTimer = 0;

function setAccountMode(mode, message = "") {
  const panel = app.querySelector(".panel");
  const apply = () => {
    app.querySelector(".panel h2").textContent = mode === "login" ? "Sign in" : "Create an account";
    for (const button of app.querySelectorAll("[data-account-mode]")) {
      button.setAttribute("aria-pressed", button.dataset.accountMode === mode);
    }
    for (const form of app.querySelectorAll("[data-account-form]")) {
      form.hidden = form.dataset.accountForm !== mode;
    }
    const notice = app.querySelector("[data-account-notice]");
    notice.textContent = message;
    notice.hidden = !message;
  };
  clearTimeout(accountSwapTimer);
  const active = app.querySelector("[data-account-mode][aria-pressed='true']");
  // The two states differ in height, so the panel cross fades between them
  // instead of snapping the centred content to a new position.
  if (!panel || reduce.matches || !active || active.dataset.accountMode === mode) {
    panel?.classList.remove("is-swapping");
    apply();
    return;
  }
  panel.classList.add("is-swapping");
  accountSwapTimer = setTimeout(() => {
    try {
      apply();
    } finally {
      panel.classList.remove("is-swapping");
    }
  }, 130);
}

function showAccountFeedback(form, errors = {}, message = "") {
  let firstInvalid;
  for (const feedback of form.querySelectorAll("[data-field-error]")) {
    const name = feedback.dataset.fieldError;
    const field = form.elements.namedItem(name);
    const messages = errors[name] ?? [];
    feedback.textContent = messages.join(" ");
    feedback.hidden = !messages.length;
    if (messages.length) {
      field.setAttribute("aria-invalid", "true");
      firstInvalid ??= field;
    } else {
      field.removeAttribute("aria-invalid");
    }
  }
  const summary = form.querySelector("[data-form-feedback]");
  summary.textContent = message;
  summary.hidden = !message;
  if (firstInvalid) firstInvalid.focus();
  else if (message) summary.focus();
}

async function showAuthResponseError(form, response) {
  if (form.dataset.accountForm === "login" && response.status === 422) {
    const { errors } = await response.json();
    if (form.isConnected) showAccountFeedback(form, errors, errors.csrf_token ? "Your form has expired. Refresh the page and try again." : "");
    return;
  }
  const document = new DOMParser().parseFromString(await response.text(), "text/html");
  if (!form.isConnected) return;
  const errors = {};
  for (const error of document.querySelectorAll("[data-form-error]")) {
    const field = error.dataset.formError;
    (errors[field] ??= []).push(error.textContent.trim());
  }
  const expired = errors.csrf_token || (form.dataset.accountForm === "logout" && response.status === 400);
  const message = expired
    ? "Your form has expired. Refresh the page and try again."
    : Object.keys(errors).length ? "" : "We couldn't complete your request. Please try again.";
  showAccountFeedback(form, errors, message);
}

let accountRequestPending = false;
async function submitAccountForm(form) {
  if (accountRequestPending) return;
  accountRequestPending = true;
  const mode = form.dataset.accountForm;
  const fields = new URLSearchParams(new FormData(form));
  const submit = form.querySelector('[type="submit"]');
  const originalLabel = submit.textContent;
  const modeButtons = app.querySelectorAll("[data-account-mode]");
  showAccountFeedback(form);
  const notice = app.querySelector("[data-account-notice]");
  if (notice) notice.hidden = true;
  form.setAttribute("aria-busy", "true");
  const finishWaiting = window.beginCustomerWait?.(submit.dataset.pendingLabel, submit);
  submit.disabled = true;
  if (!finishWaiting) submit.textContent = submit.dataset.pendingLabel;
  modeButtons.forEach((button) => { button.disabled = true; });

  try {
    const response = await fetch(form.action, {
      method: "POST",
      body: fields,
      headers: { "X-Requested-With": "XMLHttpRequest" },
      mode: "same-origin",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok || !response.redirected) {
      await showAuthResponseError(form, response);
      return;
    }
    if (mode !== "register") {
      // Refresh the server-rendered identity and start using its sessionStorage key.
      if (mode === "logout") {
        history.replaceState({ signedOut: true }, "", "#My%20account");
      }
      location.reload();
      return;
    }
    if (form.isConnected) {
      form.reset();
      setAccountMode("login", "Your account is ready. Sign in with your phone number.");
      const login = app.querySelector("#guest-login");
      login.reset();
      showAccountFeedback(login);
      login.elements.account.value = fields.get("phone_number").trim();
      login.elements.password.focus();
    }
  } catch {
    if (form.isConnected) showAccountFeedback(form, {}, "Could not connect. Check your connection and try again.");
  } finally {
    finishWaiting?.();
    accountRequestPending = false;
    form.removeAttribute("aria-busy");
    submit.disabled = false;
    submit.textContent = originalLabel;
    modeButtons.forEach((button) => { button.disabled = false; });
  }
}

const directoryLogo = nav.querySelector(".directory-logo");
let logoSource;

// Measure both ends again on close in case the viewport changed while open.
function logoOrigin() {
  if (!logoSource?.isConnected || !directoryLogo) return "none";
  const source = logoSource.getBoundingClientRect();
  const target = directoryLogo.getBoundingClientRect();
  if (!source.width || !target.width) return "none";
  const dx = source.left + source.width / 2 - target.left - target.width / 2;
  const dy = source.top + source.height / 2 - target.top - target.height / 2;
  return `translate(${dx}px, ${dy}px) scale(${source.width / target.width})`;
}

function openDirectoryLogo(button) {
  nav.scrollTop = 0;
  logoSource = button.querySelector(".nav-menu-icon");
  if (!directoryLogo || reduce.matches) return;
  directoryLogo.animate([
    { transform: logoOrigin() },
    { transform: "scale(1.12) rotate(-6deg)", offset: .62 },
    { transform: "none" },
  ], { duration: 410, easing: "cubic-bezier(.22,.72,.24,1)" });
}

let directoryDestination = null;
async function closeDirectory(selected) {
  if (!nav.open || nav.hasAttribute("data-closing")) return;
  if (selected) {
    const destination = selected.dataset.action;
    if (directoryDestination !== null) return;
    if (route() === destination) { nav.close(); return; }
    // Keep the directory covering the current page until the native hashchange.
    directoryDestination = destination;
    location.hash = encodeURIComponent(destination);
    return;
  }
  if (directoryLogo && !reduce.matches) {
    const current = getComputedStyle(directoryLogo).transform;
    directoryLogo.getAnimations().forEach(animation => animation.cancel());
    nav.setAttribute("data-closing", "");
    const flight = directoryLogo.animate([
      { transform: current },
      { transform: logoOrigin() },
    ], { duration: 270, easing: "cubic-bezier(.42,0,.2,1)", fill: "both" });
    await flight.finished.catch(() => {});
    flight.cancel();
    nav.removeAttribute("data-closing");
  }
  nav.close();
}

document.querySelector("#close").onclick = () => closeDirectory();
if (nav.classList.contains("guest-directory")) {
  nav.addEventListener("cancel", event => {
    event.preventDefault();
    closeDirectory();
  });
  // A native dialog retargets backdrop events to the dialog itself.
  const outside = event => {
    const box = nav.getBoundingClientRect();
    return event.target === nav && (event.clientX < box.left || event.clientX >= box.right ||
      event.clientY < box.top || event.clientY >= box.bottom);
  };
  let backdropPress = false;
  nav.addEventListener("pointerdown", event => {
    backdropPress = event.isPrimary && event.button === 0 && outside(event);
  });
  nav.addEventListener("pointercancel", () => { backdropPress = false; });
  nav.addEventListener("click", event => {
    if (backdropPress && outside(event)) closeDirectory();
    backdropPress = false;
  });
}
// Some phone keyboards shrink only the visual viewport, leaving vh-based dialogs behind them.
if (dishSheet && window.visualViewport) {
  const viewport = window.visualViewport;
  const note = dishSheet.querySelector(".dish-note textarea");
  function fitDishEditor() {
    const editing = dishSheet.open && document.activeElement === note &&
      matchMedia("(pointer: coarse)").matches && viewport.scale === 1 &&
      window.innerHeight - viewport.height > 80;
    dishSheet.toggleAttribute("data-keyboard", editing);
    if (editing) {
      dishSheet.style.setProperty("--dish-visible-height", viewport.height + "px");
      dishSheet.style.setProperty("--dish-visible-top", viewport.offsetTop + "px");
      dishSheet.scrollTop = dishSheet.scrollHeight;
    }
  }
  viewport.addEventListener("resize", fitDishEditor);
  viewport.addEventListener("scroll", fitDishEditor);
  note.addEventListener("focus", fitDishEditor);
  note.addEventListener("blur", () => requestAnimationFrame(fitDishEditor));
  dishSheet.addEventListener("close", fitDishEditor);
}
dishSheet?.addEventListener("cancel", (e) => {
  e.preventDefault();
  dismissDish();
});
dishSheet?.addEventListener("click", (e) => {
  if (e.target === dishSheet) {
    const r = dishSheet.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      dismissDish();
  }
});
document.addEventListener("change", (e) => {
  if (!customer) return;
  if (e.target.id === "date" || e.target.id === "guests") {
    state.draft[e.target.id] =
      e.target.id === "guests" ? +e.target.value : e.target.value;
    syncDraft();
  }
});
document.addEventListener("submit", (e) => {
  if (e.target.matches("[data-account-form]")) {
    e.preventDefault();
    submitAccountForm(e.target);
    return;
  }
  if (customer && e.target.matches("[data-create-preorder]")) {
    e.preventDefault();
    const form = e.target;
    const fields = new FormData(form);
    const control = form.querySelector("[type=submit]");
    runCustomer(control, "Placing your pre-order…", async () => {
      const booking = state.bookingHistory.find(row => row.id === Number(fields.get("booking_id")));
      if (!booking || !state.bag.length || state.bag.some(line => mealLineUnavailable(line, menu))) return;
      const { order, recoveredPrevious } = await restaurantSubmitOnce("/bookings/" + booking.id + "/preorders", {
        ...restaurantOrderFields(state.bag),
        ...(!reservationFlow ? { estimated_ready_at: booking.date + "T" + slots[booking.time].slice(0, 5) + ":00+08:00" } : {}),
      });
      if (!recoveredPrevious) state.bag = [];
      persist();
      customerFeedback = "Preorder #" + order.order_id + (recoveredPrevious ? " recovered. Review your current bag before ordering again." :
        " saved. It reaches the kitchen once you are seated and it is time to prepare it.");
      await refreshCustomer();
    });
    return;
  }
  if (e.target.id !== "reservation") return;
  e.preventDefault();
  if (!customer) return;
  const d = state.draft,
    err = e.target.querySelector("[data-booking-feedback]"),
    f = e.target;
  if (pendingCreation || editConflict || f.querySelector("[type=submit]").disabled) return;
  d.date = f.querySelector("#date").value;
  if (!availabilityReady()) return;
  if (!d.table || !tables.some((t) => t[0] === d.table && available(t, d))) {
    err.textContent = "Select an available table on the floor plan.";
    document.querySelector(".seat:enabled")?.focus();
    return;
  }
  let saved = false;
  runCustomer(f.querySelector("[type=submit]"), "Saving your reservation…", async () => {
    const fields = reservationFields(d);
    if (!editingBooking) {
      pendingCreation = { ...fields, idempotency_key: crypto.randomUUID() };
      persist();
      await resolveReservationCreation();
      saved = !editingBooking;
      return;
    }
    let booking;
    try {
      ({ booking } = await restaurantRequest(reservationBase + "/" + editingBooking.id + "/edit", {
        ...fields, expected_version: editingBooking.version,
      }));
    } catch (error) {
      if (error.code !== "BOOKING_CHANGED") throw error;
      await loadCustomerEditConflict();
      return;
    }
    focusedBookingId = booking.booking_id;
    ++customerRefreshVersion;
    state.booking = reservationFlow ? bookingRecord(booking) : { ...editingBooking, ...d, id: booking.booking_id, table: tableLabel(booking.table_id),
      status: booking.status, version: booking.version };
    editingBooking = null;
    saved = true;
    await refreshCustomer();
  }).then(() => {
    if (saved && route() === "Book a table") app.querySelector(".panel h2")?.focus();
    if (editConflict && route() === "Book a table") app.querySelector("[data-booking-conflict] h3")?.focus();
  });
});
document.addEventListener("click", (e) => {
  const modeButton = e.target.closest("[data-account-mode]");
  if (modeButton && !modeButton.disabled) {
    if (modeButton.getAttribute("aria-pressed") !== "true") {
      setAccountMode(modeButton.dataset.accountMode);
    }
    return;
  }
  const b = e.target.closest("button[data-action]");
  if (!b || b.disabled) return;
  const a = b.dataset.action;
  if (a === "navigation") {
    nav.showModal();
    if (directoryLogo) openDirectoryLogo(b);
    else if (isStaff) animate(nav, 200);
    return;
  }
  if (isStaff) {
    if (a.startsWith("workspace:")) goWorkspace(a.slice(10));
    return;
  }
  if (a === "view-bag") {
    history.pushState({ visitBag: true }, "", "#Your%20table");
    show(false);
    refreshCustomer();
    return;
  }
  if (names.includes(a)) {
    if (nav.contains(b)) return closeDirectory(b);
    go(a);
    return;
  }
  if (a === "customer-sign-in") {
    if (dishSheet.open || ["Your table", "Book a table"].includes(route())) openCustomerLogin();
    else promptCustomerSignIn();
    return;
  }
  if (a === "cancel-dish-login") {
    if (!accountRequestPending && (history.state?.fromDish || history.state?.fromVisit || history.state?.fromBooking)) history.back();
    return;
  }
  if (a === "open-customer-login") {
    openCustomerLogin();
    return;
  }
  if (a.startsWith("section:")) {
    const categoryRoute = "Menu/category/" + a.slice(8);
    if (route() !== categoryRoute) {
      history.replaceState({ ...history.state, menuY: scrollY }, "");
      history.pushState(null, "", "#" + categoryRoute);
    }
    scrollToMenuCategory(a.slice(8), reduce.matches ? "instant" : "smooth");
    return;
  }
  if (a.startsWith("archive-post:")) {
    const post = document.getElementById(b.getAttribute("aria-controls"));
    if (!post) return;
    post.querySelector("details").open = true;
    post.querySelector("summary").focus({ preventScroll: true });
    post?.scrollIntoView({ behavior: reduce.matches ? "instant" : "smooth" });
    return;
  }
  if (a.startsWith("dish:")) {
    const menuPosition = { y: scrollY, action: a };
    history.replaceState({ ...history.state, menuPosition }, "");
    history.pushState({ dishFromMenu: true, menuPosition }, "", "#Menu/" + a.slice(5));
    show(false);
    return;
  }
  if (a === "close-dish") {
    dismissDish();
    return;
  }
  if (!customer) return;
  if (a === "toggle-room") {
    roomView3d = !roomView3d;
    syncRoom(state.booking && !editingBooking && !pendingCreation ? state.booking : state.draft);
    return;
  }
  if (a === "focus-floor") {
    const behavior = reduce.matches ? "instant" : "smooth";
    const seat = app.querySelector('.seat[aria-pressed="true"]:enabled') ?? app.querySelector(".seat:enabled");
    if (roomView3d || !seat) {
      app.querySelector(".room")?.scrollIntoView({ block: "center", behavior });
      return;
    }
    seat.focus({ preventScroll: true });
    seat.scrollIntoView({ block: "center", behavior });
    return;
  }
  if (a === "review-reservation") {
    const review = app.querySelector("#booking-review-title");
    review?.focus({ preventScroll: true });
    review?.scrollIntoView({ block: "center", behavior: reduce.matches ? "instant" : "smooth" });
    return;
  }
  if (a === "retry-availability") {
    if (availabilityLoading) return;
    syncAvailability(true);
    syncDraft();
    return;
  }
  if (a === "recover-reservation" && pendingCreation) {
    runCustomer(b, "Checking your reservation…", resolveReservationCreation).then(() => {
      if (!pendingCreation && route() === "Book a table") app.querySelector(".panel h2")?.focus();
    });
    return;
  }
  if (a === "review-booking-conflict" && editConflict) {
    if (!editConflict.latest) return runCustomer(b, "Checking your reservation…", loadCustomerEditConflict)
      .then(() => app.querySelector("[data-booking-conflict] h3")?.focus());
    editingBooking = editConflict.latest;
    editConflict = null;
    customerFeedback = "Review your entries before saving again.";
    show(false);
    app.querySelector("#booking-review-title")?.focus();
    return;
  }
  if (a.startsWith("seat:") || a.startsWith("time:")) {
    if (state.booking && !editingBooking && !pendingCreation) return;
    if (a.startsWith("seat:")) {
      if (!availabilityReady()) return;
      state.draft.table = a.slice(5);
    } else {
      state.draft.time = a.slice(5);
    }
    syncDraft();
    return;
  }
  if (a === "edit") {
    editingBooking = state.booking;
    editConflict = null;
    state.draft = { ...state.booking };
    show(false);
    return;
  }
  if (a === "discard") {
    const latest = editConflict?.latest ?? editingBooking;
    state.booking = latest?.status === "booked" || latest?.status === "arrived" ? latest : null;
    editingBooking = editConflict = null;
    state.draft = state.booking ? { ...state.booking } : blank().draft;
    customerFeedback = "";
    persist();
    show(false);
    refreshCustomer();
    return;
  }
  if (a === "ask-cancel") {
    const confirmation = app.querySelector("#inline-confirm");
    confirmation.innerHTML = '<h3 id="booking-cancel-title">Cancel this reservation?</h3>' +
      '<p>Your table will be released.</p><div class="booking-actions">' +
      btn("Keep reservation", "keep") + btn("Yes, cancel", "cancel", "secondary booking-cancel") + '</div>';
    confirmation.hidden = false;
    b.setAttribute("aria-expanded", "true");
    confirmation.querySelector('[data-action="keep"]').focus();
    return;
  }
  if (a === "keep") {
    app.querySelector("#inline-confirm").hidden = true;
    const cancel = app.querySelector('[data-action="ask-cancel"]');
    cancel.setAttribute("aria-expanded", "false");
    cancel.focus();
    return;
  }
  if (a === "cancel") {
    if (!state.booking || customerVisit?.booking_id === state.booking.id) return;
    runCustomer(b, "Cancelling your reservation…", async () => {
      await restaurantRequest(reservationBase + "/" + state.booking.id + "/cancel", { expected_version: state.booking.version });
      state.booking = null;
      focusedBookingId = null;
      state.draft.table = "";
      availabilityKey = "";
      customerFeedback = "Reservation cancelled.";
      persist();
      await refreshCustomer();
    });
    return;
  }
  if (a === "refresh-visit") {
    runCustomer(b, "Refreshing your visit…", async () => {
      if (!await refreshCustomer() || route() !== "Your table") return;
      const message = "Your visit is up to date.";
      customerFeedback = message;
      clearTimeout(visitRefreshNoticeTimer);
      visitRefreshNoticeTimer = setTimeout(() => {
        if (customerFeedback !== message) return;
        customerFeedback = "";
        const status = app.querySelector("[data-visit-sync]");
        if (status?.textContent === message) status.textContent = customerSyncError;
      }, 3500);
    });
    return;
  }
  if (a.startsWith("edit-line:") || a.startsWith("remove-line:")) {
    const [command, id] = a.split(":");
    const line = state.bag.find((item) => item.id === Number(id));
    if (!line) return;
    if (command === "edit-line") {
      if (!mealLineUnavailable(line, menu)) showDetail(line.key, line.id);
    } else {
      state.bag = state.bag.filter((item) => item.id !== line.id);
      persist();
      show(false);
      app.querySelector("#lines button:enabled")?.focus({ preventScroll: true });
      if (!state.bag.length) app.querySelector(".panel h2").focus({ preventScroll: true });
    }
    return;
  }
  if (a.startsWith("plus:") || a.startsWith("minus:")) {
    const [dir, k] = a.split(":"),
      delta = dir === "plus" ? 1 : -1;
    if (k === "detail") {
      detailQty = Math.min(99, Math.max(1, detailQty + delta));
      updateDetail();
      dishSheet
        .querySelector('[data-action="' + a + '"]:enabled')
        ?.focus({ preventScroll: true });
    } else {
      const line = state.bag.find((item) => item.id === Number(k));
      if (!line) return;
      line.quantity = Math.min(99, Math.max(1, line.quantity + delta));
      persist();
      show(false);
    }
    return;
  }
  if (a === "add" && detailKey && !menu.get(detailKey).sold) {
    checkAndSaveDetail(b);
    return;
  }
  if (a === "order" && customerVisit && state.bag.length) {
    if (state.bag.some((line) => mealLineUnavailable(line, menu))) return;
    runCustomer(b, "Placing your order…", async () => {
      const { order, recoveredPrevious } = await restaurantSubmitOnce("/visits/" + customerVisit.visit_id + "/orders",
        restaurantOrderFields(state.bag));
      if (!recoveredPrevious) state.bag = [];
      persist();
      customerFeedback = "Order #" + order.order_id + (recoveredPrevious ? " recovered. Review your current bag before ordering again." :
        " sent to the kitchen.");
      await refreshCustomer();
    });
    return;
  }
  if (a === "pay-visit" && customerVisit) {
    const bill = customerBill;
    if (!bill?.canPay || !bill.orderIds.length) return;
    const visitId = customerVisit.visit_id;
    runCustomer(b, "Opening your bill…", () => tableCheckout.start(visitId, bill));
    return;
  }
});
if (!isStaff) {
  window.addEventListener("pagehide", stopMenuPour);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopMenuPour(); });
}
window.addEventListener("hashchange", () => {
  const fromDirectory = directoryDestination !== null;
  directoryDestination = null;
  if (fromDirectory && nav.open) nav.close();
  show(!fromDirectory);
  if (fromDirectory) {
    app.removeAttribute("data-guest-enter");
    const heading = app.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
    }
  }
  if (customer && customerPage()) refreshCustomer();
});
window.addEventListener("scroll", syncMenuCategory, { passive: true });
window.addEventListener("resize", syncMenuCategory);
window.addEventListener("scroll", positionBagNotice, { passive: true });
window.addEventListener("resize", positionBagNotice);
if (customer) {
  // One reload for all concurrent 401s. The server renders fresh identity and CSRF
  // data. Preserve the destination only, never replay an interrupted write.
  document.addEventListener("restaurant:session-expired", () => {
    ++customerRefreshVersion;
    if (dishSheet.open && detailKey && !menu.get(detailKey)?.sold) {
      try { sessionStorage.setItem(key + ".interrupted", JSON.stringify(detailLine())); } catch {}
    }
    history.replaceState({ expired: true, returnTo: location.hash || "#Home" }, "", "#My%20account");
    location.reload();
  }, { once: true });
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });
}
let restoreInterrupted = false;
if (customer && history.state?.returnTo?.startsWith("#")) {
  restoreInterrupted = Boolean(history.state.expired);
  if (history.state.fromDish || history.state.fromVisit || history.state.fromBooking) {
    // Return to the entry that opened sign-in.
    history.back();
  } else history.replaceState(null, "", history.state.returnTo);
}
show(false);
if (restoreInterrupted) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key + ".interrupted"));
    sessionStorage.removeItem(key + ".interrupted");
    if (draft && menu.get(draft.key)?.id === draft.dishId && !menu.get(draft.key).sold &&
        (route() === "Menu/" + draft.key || (route() === "Your table" && state.bag.some(line => line.id === draft.id)))) {
      showDetail(draft.key, draft.id);
      detailQty = draft.quantity;
      dishSheet.querySelector(".dish-note textarea").value = draft.note;
      updateDetail(false);
      dishFeedback("Your changes were restored. Review them before saving.");
    }
  } catch {}
}
if (customer && customerPage()) refreshCustomer();
if (customer) {
  tableCheckout.listen();
  const checkVisit = async () => {
    if (route() === "Book a table" && !document.hidden && !checkingVisit && !customerPending &&
        !pendingCreation && !editConflict && !document.querySelector("dialog[open]") &&
        app.querySelector("#reservation") && !availabilityLoading) {
      checkingVisit = true;
      try {
        await syncAvailability(true, true);
      } finally {
        checkingVisit = false;
      }
      return;
    }
    if (checkingVisit || !visitUpdatesAllowed()) return;
    checkingVisit = true;
    try {
      await refreshCustomer({ background: true });
    } finally {
      checkingVisit = false;
    }
  };
  setInterval(checkVisit, 4000);
  document.addEventListener("visibilitychange", checkVisit);
}
