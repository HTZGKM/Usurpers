function mountShiftCloseout(panel, reviewItem) {
  const find = selector => panel.querySelector(selector);
  const summary = find("[data-closeout-summary]");
  const feedback = find("[data-closeout-feedback]");
  const refresh = find("[data-closeout-refresh]");
  const todayButton = find("[data-closeout-today]");
  const complete = find("[data-closeout-complete]");
  const handoff = find("[data-closeout-handoff]");
  const endpoint = "/operations/closeout";
  const labels = {
    open_visit: "Open visit", unpaid_bill: "Unpaid visit", unfinished_order: "Unfinished order",
    uncleared_table: "Table awaiting clearing · Visit", waiting_reservation: "Waiting reservation",
  };
  let selectedDate = "";
  let snapshot;
  let busy = false;
  let loading = false;
  let signError = "";
  let requestNumber = 0;
  let lastReminder = "";
  let visible = false;

  function listEntry(key, text, action, run) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = text;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.closeoutKey = key;
    button.textContent = action;
    button.addEventListener("click", run);
    li.append(label, button);
    return li;
  }

  function groupHeading(kind, count) {
    const li = document.createElement("li");
    li.className = "closeout-group";
    const label = document.createElement("span");
    label.textContent = labels[kind];
    const badge = document.createElement("span");
    badge.className = "closeout-group-count";
    badge.textContent = String(count);
    li.append(label, badge);
    return li;
  }

  function chooseDate(date) {
    if (busy) return;
    if (handoff?.elements.reason.value.trim() &&
        !window.confirm("Discard your unsaved handoff reason and switch shifts?")) return;
    if (handoff) handoff.reset();
    selectedDate = date;
    find("[data-closeout-items]").replaceChildren();
    find("[data-closeout-record]").hidden = true;
    find("[data-closeout-guidance]").textContent = "";
    complete.hidden = true;
    if (handoff) handoff.hidden = true;
    find("[data-closeout-title]").textContent = date ? "Shift checklist · " + date : "Today's shift checklist";
    load();
  }

  function render(data) {
    const focused = document.activeElement?.dataset.closeoutKey;
    const count = data.items.length;
    const previous = data.carryovers.filter(row => row.business_date !== data.business_date);
    const status = {complete: "Complete", handed_over: "Handed over", open: "Open"}[data.state];
    summary.textContent = [data.business_date, status, count + (count === 1 ? " open item" : " open items"),
      previous.length ? previous.length + (previous.length === 1 ? " earlier shift" : " earlier shifts") : ""]
      .filter(Boolean).join(" · ");
    const attention = data.show_reminder && (data.state !== "complete" || previous.length > 0);
    panel.toggleAttribute("data-attention", attention);
    if (attention && lastReminder !== data.business_date) {
      panel.open = true;
      lastReminder = data.business_date;
    }
    find("[data-closeout-title]").textContent = "Shift checklist · " + data.business_date;
    todayButton.hidden = !selectedDate;
    find("[data-closeout-prior]").hidden = !previous.length;
    find("[data-closeout-carryovers]").replaceChildren(...previous.map(row => {
      const note = row.reason ? row.reason + (row.actor ? " — " + row.actor : "") : "Outstanding work";
      return listEntry(row.business_date, row.business_date + " · " + note, "Review shift", () => chooseDate(row.business_date));
    }));
    const record = find("[data-closeout-record]");
    record.hidden = !data.record;
    if (data.record) {
      record.textContent = [data.record.reason ? "Last handoff" : "Last sign-off", data.record.actor,
        data.record.recorded_at, data.record.reason].filter(Boolean).join(" · ");
    }
    // Group the outstanding work by kind so each section reads as one block.
    const groups = new Map();
    for (const item of data.items) {
      if (!groups.has(item.kind)) groups.set(item.kind, []);
      groups.get(item.kind).push(item);
    }
    find("[data-closeout-items]").replaceChildren(...[...groups].flatMap(([kind, group]) => [
      groupHeading(kind, group.length),
      ...group.map(item => {
        const text = ["#" + item.id, item.table_id ? "Table " + tableLabel(item.table_id) : "",
          item.business_date !== data.business_date ? item.business_date : ""].filter(Boolean).join(" · ");
        return listEntry(item.kind + "-" + item.id, text, "Review", () => reviewItem(item));
      }),
    ]));
    complete.hidden = data.state === "complete" || !data.can_sign || count !== 0;
    if (handoff) handoff.hidden = data.state !== "open" || !data.can_sign || !count;
    const guidance = find("[data-closeout-guidance]");
    if (data.state === "complete") guidance.textContent = "Shift signed off.";
    else if (!data.can_sign) guidance.textContent = "Sign-off opens at the end of evening service.";
    else if (!count) guidance.textContent = "All items are clear. Confirm once the shift has been checked.";
    else if (data.state === "handed_over") guidance.textContent = "Resolve the remaining items, then sign off this shift.";
    else guidance.textContent = "Resolve each item in its usual workflow. A supervisor can record an overnight handoff.";
    if (focused) (find('[data-closeout-key="' + focused + '"]') || find("summary")).focus({preventScroll: true});
  }

  function controls() {
    refresh.disabled = busy;
    todayButton.disabled = busy;
    complete.disabled = busy || !snapshot || Boolean(signError);
    if (handoff) handoff.querySelector("button").disabled = complete.disabled;
  }

  async function load(automatic = false) {
    if (busy || (automatic && loading)) return;
    const sequence = ++requestNumber;
    loading = true;
    if (!automatic) {
      snapshot = null;
      controls();
    }
    try {
      const url = selectedDate ? restaurantQuery(endpoint, {business_date: selectedDate}) : endpoint;
      const { closeout } = await restaurantRequest(url);
      if (sequence !== requestNumber) return;
      snapshot = closeout;
      if (!automatic) signError = "";
      feedback.textContent = signError;
      render(closeout);
    } catch (error) {
      if (sequence !== requestNumber) return;
      snapshot = null;
      summary.textContent = "Checklist unavailable · Refresh to retry";
      feedback.textContent = [signError, error.message].filter(Boolean).join(" ");
      todayButton.hidden = !selectedDate;
    } finally {
      if (sequence === requestNumber) {
        loading = false;
        controls();
      }
    }
  }

  async function sign(action) {
    if (busy || !snapshot || signError) return;
    const fields = {business_date: snapshot.business_date, revision: snapshot.revision};
    if (action === "handoff") {
      fields.reason = handoff.elements.reason.value.trim();
      if (!fields.reason) {
        feedback.textContent = "Enter a handoff reason.";
        handoff.elements.reason.focus();
        return;
      }
    }
    busy = true;
    ++requestNumber; // A read started before this write cannot replace its result.
    loading = false;
    controls();
    feedback.textContent = "";
    try {
      const { closeout } = await restaurantRequest(endpoint + "/" + action, fields);
      snapshot = closeout;
      if (handoff) handoff.reset();
      render(closeout);
      feedback.textContent = action === "complete" ? "Shift signed off." : "Overnight handoff recorded.";
    } catch (error) {
      snapshot = null;
      signError = error.message + " Refresh the checklist before trying again.";
      feedback.textContent = signError;
    } finally {
      busy = false;
      controls();
    }
  }

  todayButton.addEventListener("click", () => chooseDate(""));
  refresh.addEventListener("click", () => load());
  complete.addEventListener("click", () => sign("complete"));
  handoff?.addEventListener("submit", event => {
    event.preventDefault();
    event.stopPropagation();
    sign("handoff");
  });
  const poll = setInterval(() => {
    if (!panel.isConnected) clearInterval(poll);
    else if (!document.hidden && visible && !(handoff && !handoff.hidden && handoff.elements.reason.value.trim())) load(true);
  }, 60000);
  return nextVisible => {
    panel.hidden = !nextVisible;
    if (nextVisible && !visible) load();
    visible = nextVisible;
  };
}
