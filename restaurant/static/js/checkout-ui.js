// Receipt state belongs to the signed-in account. Never persist bills in browser storage.
const tableCheckout = (() => {
  let printer, opening = null, navigation = 0, version = 0, inbox = [], polling = false;
  const quote = bill => ({order_ids: bill.order_ids.join(","), total_cents: bill.total_cents});
  const path = id => "/visits/" + id;

  async function open(bill) {
    const origin = route();
    const currentNavigation = navigation;
    if (printer || opening === currentNavigation) return;
    opening = currentNavigation;
    try {
      const {openPrinter} = await import("./printer/main.js");
      const current = await restaurantRequest("/checkout/inbox");
      if (currentNavigation !== navigation || origin !== route()) return;
      if (current.owner !== customer.username) return location.reload();
      const latest = current.bills.find(row => row.bill_id === bill.bill_id);
      if (!latest) throw new Error("This receipt has already been taken.");
      printer = openPrinter({...latest, stub: current.stub, table: tableLabel(latest.table_id)}, {
        async pay() {
          ++version;
          try {
            const result = await restaurantRequest(path(latest.visit_id) + "/pay", {
              ...quote(latest), bill_id: latest.bill_id, idempotency_key: latest.bill_id,
            });
            return result.payment;
          } finally { refresh(); }
        },
        async take() {
          ++version;
          await restaurantRequest("/checkout/" + latest.bill_id + "/take", {});
          refresh();
        },
        close() {
          printer = null;
          refresh();
          if (route() === "Your table") refreshCustomer();
        },
      });
    } finally { if (opening === currentNavigation) opening = null; }
  }

  async function start(id, bill) {
    const origin = route();
    const currentNavigation = navigation;
    const result = await restaurantRequest(path(id) + "/checkout", {
      order_ids: bill.orderIds.join(","), total_cents: bill.totalCents, idempotency_key: crypto.randomUUID(),
    });
    if (currentNavigation === navigation && origin === route()) await open(result.bill);
  }

  function render() {
    const home = app.querySelector(".ember-home");
    let slot = app.querySelector("[data-saved-receipts]");
    if (home) {
      slot = home.querySelector(".bill-inbox");
      if (!slot) {
        slot = document.createElement("div");
        slot.className = "bill-inbox";
        slot.setAttribute("aria-live", "polite");
        home.querySelector(".guest-navigation").after(slot);
      }
    }
    if (!slot) return;
    const visible = inbox.filter(b => home ? b.requested || b.channel === "website" : b.paid_at);
    const key = visible.map(b => b.bill_id + b.channel).join();
    if (slot.dataset.key === key) return;
    slot.dataset.key = key;
    slot.hidden = !visible.length;
    slot.replaceChildren();
    for (const bill of visible) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "receipt-notice";
      button.innerHTML = '<i aria-hidden="true"></i><span><strong></strong><small></small></span><b aria-hidden="true">↗</b>';
      button.querySelector("strong").textContent = bill.paid_at ? "View paid receipt" : "Your bill is ready";
      button.querySelector("small").textContent = "Table " + tableLabel(bill.table_id) + " · ¥" +
        bill.total_cents/100 + " · " + bill.order_ids.map(id => "#" + id).join(", ");
      button.onclick = async () => {
        button.disabled = true;
        try { await open(bill); }
        catch (err) { button.querySelector("strong").textContent = err.message; refresh(); }
        finally { button.disabled = false; }
      };
      slot.append(button);
    }
  }

  async function refresh() {
    if (document.hidden || (!printer && !["Home", "Your table"].includes(route()))) return;
    const check = ++version;
    try {
      const next = await restaurantRequest("/checkout/inbox");
      if (check !== version) return;
      if (next.owner !== customer.username) return location.reload();
      inbox = next.bills;
      printer?.sync(inbox.find(b => b.bill_id === printer.id));
      render();
    } catch (err) {
      if (check !== version) return;
      if ([401,403].includes(err.status)) {
        inbox = [];
        printer?.dismiss();
        render();
      }
    }
  }

  function listen() {
    window.addEventListener("hashchange", () => { navigation++; });
    setInterval(async () => {
      if (polling) return;
      polling = true;
      try { await refresh(); } finally { polling = false; }
    }, 5000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
  }
  return {listen, refresh, start, render};
})();
