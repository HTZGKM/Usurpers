(() => {
  let launch;
  const panel = document.querySelector("#dining-assistant");
  const bridge = window.DiningAssistantBridge;
  const planner = window.DiningPlanner;
  if (!panel || !bridge || !planner) return;

  const log = panel.querySelector(".da-log");
  const actions = panel.querySelector(".da-actions");
  const input = panel.querySelector("#dining-message");
  const scroll = panel.querySelector(".da-scroll");
  const money = value => "¥" + Number(value).toLocaleString("en", { maximumFractionDigits: 2 });
  let draft = {};
  let version = 0;
  let visitReady = null;
  function prepareVisit() {
    if (visitReady) return visitReady;
    const pending = Promise.resolve().then(() => bridge.prepare());
    visitReady = pending;
    pending.catch(() => { if (visitReady === pending) visitReady = null; });
    return pending;
  }
  function sizeToViewport() {
    const viewport = window.visualViewport;
    if (!viewport || !panel.open) return;
    panel.style.setProperty("--da-height", viewport.height + "px");
    panel.style.setProperty("--da-keyboard", Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + "px");
  }
  window.visualViewport?.addEventListener("resize", sizeToViewport);

  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function say(text, user = false) {
    const node = element("p", text);
    if (user) node.className = "da-user";
    log.append(node);
    scroll.scrollTop = scroll.scrollHeight;
  }
  function clearActions() {
    actions.replaceChildren();
    panel.removeAttribute("aria-busy");
  }
  function action(label, run) {
    const button = element("button", label);
    button.type = "button";
    button.onclick = () => {
      if (!button.isConnected || button.disabled) return;
      run();
    };
    actions.append(button);
    scroll.scrollTop = scroll.scrollHeight;
  }
  function navigate(fn) {
    panel.close();
    fn();
  }
  function access(text) {
    say(text);
    action("Sign in", () => navigate(() => bridge.signIn()));
  }
  function session() {
    const id = ++version;
    clearActions();
    return () => id === version && panel.open;
  }
  async function begin(intent) {
    const current = session();
    panel.setAttribute("aria-busy", "true");
    try {
      await prepareVisit();
    } catch (error) {
      if (current()) {
        say(error.message || "Your visit couldn’t be checked.");
        action("Try again", () => begin(intent));
      }
      return;
    } finally {
      if (current()) panel.removeAttribute("aria-busy");
    }
    if (!current()) return;
    const ctx = bridge.context();
    draft = { intent, guests: ctx.guests || null, waiting: intent === "meal" ? "budget" : "guests" };
    if (intent === "booking") {
      if (!ctx.signedIn) return access("Sign in to check live tables and review a reservation.");
      if (ctx.hasBooking || ctx.seated) {
        say(ctx.seated ? "You’re already seated. Open your visit to see your table or plan a meal." : "You already have a reservation. Open your visit to review it or plan a meal for your party.");
        action("Your visit", () => navigate(() => bridge.openVisit()));
        action("Plan a meal", () => begin("meal"));
        return;
      }
      say("When are you arriving, and how many people are coming?");
      input.placeholder = "Tomorrow at 18:30 for two";
    } else {
      say(ctx.guests ? "What’s your total food budget for your party of " + ctx.guests + "?" : "What’s your total food budget, and how many people are sharing?");
      input.placeholder = "¥100 for two, preferably pizza";
    }
    input.focus({ preventScroll: true });
  }
  function drawMeal(plan) {
    const card = document.createElement("article");
    card.append(element("strong", "Your meal for " + plan.guests));
    const list = document.createElement("ul");
    for (const line of plan.lines) {
      const item = document.createElement("li");
      item.append(element("span", line.quantity + " × " + line.name + " · " + money(line.price) + " each"), element("span", money(line.quantity * line.price)));
      list.append(item);
    }
    card.append(list, element("strong", money(plan.total) + " of " + money(plan.budget) + " for these additions"));
    const existing = bridge.context().bagTotal;
    if (existing) card.append(element("p", "Current bag " + money(existing) + " · After adding " + money(existing + plan.total)));
    log.append(card);
    scroll.scrollTop = scroll.scrollHeight;
  }
  async function meal() {
    const current = session();
    try {
      const plan = await bridge.planMeal({ budget: draft.budget, guests: draft.guests, preference: draft.preference });
      if (!current()) return;
      if (!plan?.lines?.length) return say("There’s no match for that budget and preference on the current menu. Try changing either one.");
      drawMeal(plan);
      const ctx = bridge.context();
      if (!ctx.signedIn) return access("Sign in to add this meal to your bag.");
      if (!ctx.seated && !ctx.hasBooking) {
        say("Reserve a table first to add dishes for your visit.");
        action("Find a table", () => begin("booking"));
        return;
      }
      action("Add to bag · " + money(plan.total), async () => {
        const alive = session();
        panel.setAttribute("aria-busy", "true");
        try {
          await bridge.addMeal(plan, alive);
          if (!alive()) return;
          say("Added to your bag. Review your dishes and quantities in Your visit.");
          action("View bag", () => navigate(() => bridge.openVisit()));
        } catch (error) {
          if (!alive()) return;
          say(error.message || "The menu or your bag has changed. Check the current recommendation.");
          action("Get a new recommendation", meal);
        } finally {
          if (alive()) panel.removeAttribute("aria-busy");
        }
      });
    } catch (error) {
      if (current()) say(error.message || "Try another budget or preference.");
    }
  }
  async function tables() {
    const current = session();
    const request = { date: draft.date, time: draft.time, guests: draft.guests };
    if (!bridge.context().signedIn) return access("Sign in to see live table availability.");
    panel.setAttribute("aria-busy", "true");
    try {
      const result = await bridge.tables(request);
      if (!current()) return;
      if (!result.options.length) return say("No tables match that request. Try another arrival time or date.");
      say("Available on " + result.date + " for " + result.guests + ". Choose a table to review your reservation.");
      for (const option of result.options) {
        action((option.slotLabel || option.time) + " · Table " + option.table + " · " + option.seats + " seats", async () => {
          const alive = session();
          panel.setAttribute("aria-busy", "true");
          try {
            await bridge.reviewBooking({ ...request, time: option.time, table: option.table }, alive);
            if (alive()) panel.close();
          } catch (error) {
            if (!alive()) return;
            say(error.message || "That table may have changed. Check the available tables again.");
            action("Check tables again", tables);
          } finally {
            if (alive()) panel.removeAttribute("aria-busy");
          }
        });
      }
    } catch (error) {
      if (!current()) return;
      say(error.message || "Tables couldn’t be checked. Try again in a moment.");
      action("Retry availability", tables);
    } finally {
      if (current()) panel.removeAttribute("aria-busy");
    }
  }

  document.addEventListener("click", event => {
    const trigger = event.target.closest("#dining-launch");
    if (!trigger || panel.open) return;
    launch = trigger;
    panel.showModal();
    sizeToViewport();
    prepareVisit().catch(() => {});
    launch.setAttribute("aria-expanded", "true");
    panel.querySelector("[data-da=booking]").focus({ preventScroll: true });
  });
  panel.querySelector(".da-close").onclick = () => panel.close();
  panel.querySelector("[data-da=booking]").onclick = () => begin("booking");
  panel.querySelector("[data-da=meal]").onclick = () => begin("meal");
  panel.addEventListener("click", event => {
    if (event.target !== panel) return;
    const bounds = panel.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) panel.close();
  });
  panel.addEventListener("close", () => {
    ++version;
    clearActions();
    draft = {};
    visitReady = null;
    log.replaceChildren();
    input.value = "";
    input.placeholder = "Ask about a table or a meal…";
    launch?.setAttribute("aria-expanded", "false");
  });
  window.addEventListener("hashchange", () => { if (panel.open) panel.close(); });
  window.addEventListener("pagehide", () => { if (panel.open) panel.close(); });
  panel.querySelector(".da-compose").addEventListener("submit", async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const current = session();
    say(text, true);
    input.value = "";
    let message = text;
    if (/^\d+(?:\.\d{1,2})?$/.test(text)) {
      if (draft.waiting === "budget") message = "Food budget ¥" + text;
      if (draft.waiting === "guests") message = text + " guests";
    }
    panel.setAttribute("aria-busy", "true");
    try {
      let visitError;
      try { await prepareVisit(); } catch (error) { visitError = error; }
      if (!current()) return;
      const ctx = bridge.context();
      const parsed = await planner.parse(message, {
        today: ctx.date, intent: draft.intent, guests: draft.guests || ctx.guests, signedIn: ctx.signedIn,
        locale: /[\u3400-\u9fff]/.test(text) ? "zh" : "en"
      });
      if (!current()) return;
      if (!["booking", "meal"].includes(parsed.intent)) {
        say(parsed.answer || "I can check tables by arrival time or suggest dishes within a food budget.");
        return;
      }
      if (visitError) throw visitError;
      if (draft.intent !== parsed.intent) draft = { intent: parsed.intent, guests: ctx.guests || null };
      for (const field of ["date", "time", "guests", "budget", "preference"]) {
        if (parsed[field] != null) draft[field] = parsed[field];
      }
      if (parsed.answer) {
        say(parsed.answer);
        return;
      }
      if (draft.intent === "booking" && (ctx.hasBooking || ctx.seated || !ctx.signedIn)) return begin("booking");
      if (draft.intent === "meal" && draft.preference === "restricted") {
        say(parsed.answer || "The menu doesn’t provide complete ingredient or allergen details. Please check with the restaurant before choosing dishes.");
        draft.preference = null;
        return;
      }
      const missing = draft.intent === "booking"
        ? ["date", "time", "guests"].find(key => !draft[key])
        : ["budget", "guests"].find(key => !draft[key]);
      draft.waiting = missing;
      if (missing) {
        const prompts = {
          date: "Which day would you like to visit?",
          time: "What time would you like to arrive?",
          guests: "How many people are coming?",
          budget: "What is your total food budget in yuan?"
        };
        say(prompts[missing]);
        input.placeholder = { date: "Today or tomorrow…", time: "18:30", guests: "Number of guests", budget: "Total budget in ¥" }[missing];
        return;
      }
      input.placeholder = "Change your request…";
      if (draft.intent === "booking") await tables();
      else await meal();
    } catch (error) {
      if (current()) {
        say(error.message || "I couldn’t finish that request. Please try again.");
        action("Try again", () => {
          input.value = text;
          panel.querySelector(".da-compose").requestSubmit();
        });
      }
    } finally {
      if (current()) panel.removeAttribute("aria-busy");
    }
  });
})();
