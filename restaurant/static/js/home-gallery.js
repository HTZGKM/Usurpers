// The router replaces Home with a fresh template on each visit.
customElements.define("home-gallery", class extends HTMLElement {
  connectedCallback() {
    const hero = this.parentElement;
    const photos = [hero.querySelector(".ember-scene"), hero.querySelector(".home-friends")];
    const [first, second, toggle] = this.querySelectorAll("button");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const events = new AbortController();
    const on = (el, type, fn) => el.addEventListener(type, fn, {signal: events.signal});
    let hovering = false, index = 0, paused = motion.matches, timer, touch;
    const schedule = () => {
      clearTimeout(timer);
      toggle.setAttribute("aria-label", paused ? "Play slideshow" : "Pause slideshow");
      toggle.classList.toggle("paused", paused);
      if (paused || hovering || document.hidden || !this.isConnected) return;
      timer = setTimeout(() => {
        if (document.querySelector("dialog[open]")) schedule();
        else select(1 - index);
      }, 3000);
    };
    function select(next) {
      if (photos[next].naturalWidth) {
        index = next;
        hero.classList.toggle("show-friends", index === 1);
        photos.forEach((img, i) => img.setAttribute("aria-hidden", String(i !== index)));
        [first, second].forEach((btn, i) => btn.setAttribute("aria-pressed", String(i === index)));
      }
      schedule();
    }
    on(this, "pointerenter", e => { hovering = e.pointerType === "mouse"; schedule(); });
    on(this, "pointerleave", () => { hovering = false; schedule(); });
    on(first, "click", () => select(0));
    on(second, "click", () => select(1));
    on(toggle, "click", () => { paused = !paused; schedule(); });
    on(motion, "change", () => { paused = motion.matches; schedule(); });
    on(document, "visibilitychange", schedule);
    on(hero, "touchstart", e => {
      touch = e.touches.length === 1 && !e.target.closest("button,header") ? e.touches[0] : null;
    });
    on(hero, "touchend", e => {
      if (!touch) return;
      const end = e.changedTouches[0];
      const dx = Math.abs(end.clientX - touch.clientX);
      if (dx > 48 && dx > 1.5 * Math.abs(end.clientY - touch.clientY)) select(1 - index);
      touch = null;
    });
    this.stop = () => { clearTimeout(timer); events.abort(); };
    schedule();
  }
  disconnectedCallback() { this.stop?.(); }
});

// Keep in-page navigation separate from the hash-based page router.
document.addEventListener("click", event => {
  const control = event.target.closest("[data-home-scroll]");
  if (!control) return;
  const home = control.closest("main.home");
  if (!home) return;
  const about = control.dataset.homeScroll === "about";
  const target = home.querySelector(about ? ".home-about" : ".guest-navigation .toggle");
  target.focus({ preventScroll: true });
  const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  if (about) target.scrollIntoView({ behavior, block: "start" });
  else window.scrollTo({ top: 0, behavior });
});
