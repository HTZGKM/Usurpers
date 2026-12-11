/* Fades only the previous cover photo; navigation and controls stay live. */
function createGuestPageTransition({ document, reducedMotion }) {
  const photoSelector = '#app > :is(.cover, .ember-home) > img:not([data-guest-outgoing])';
  let active = null;
  let destroyed = false;

  function cancel() {
    active?.remove();
  }

  function run(commit, { animate = true } = {}) {
    cancel();
    const previous = animate && !destroyed && !reducedMotion?.matches
      ? document.querySelector(photoSelector) : null;
    const outgoing = previous?.cloneNode(false);
    if (outgoing) {
      // A dim booking photograph must retain its appearance on a brighter page.
      const visual = document.defaultView?.getComputedStyle(previous);
      if (visual) {
        for (const property of ['objectPosition', 'objectFit', 'opacity', 'transform']) {
          outgoing.style[property] = visual[property];
        }
      }
      outgoing.removeAttribute('id');
      outgoing.removeAttribute('class');
      outgoing.setAttribute('data-guest-outgoing', '');
      outgoing.setAttribute('aria-hidden', 'true');
      outgoing.setAttribute('alt', '');
    }

    // Every route and business update exposes its new DOM before returning.
    commit();
    if (!outgoing || destroyed || reducedMotion?.matches) return null;
    const current = document.querySelector(photoSelector);
    if (!current || current.src === previous.src) return null;

    const record = {
      remove() {
        clearTimeout(record.timer);
        outgoing.removeEventListener('animationend', finish);
        outgoing.removeEventListener('animationcancel', finish);
        outgoing.remove();
        if (active === record) active = null;
      },
      timer: null,
    };
    function finish(event) {
      if (event.target === outgoing) record.remove();
    }
    active = record;
    outgoing.addEventListener('animationend', finish);
    outgoing.addEventListener('animationcancel', finish);
    // Keep the copy below the existing header, captions and floor controls.
    current.after(outgoing);
    record.timer = setTimeout(record.remove, 360);
    return outgoing;
  }

  function onMotionPreferenceChange() {
    if (reducedMotion.matches) cancel();
  }

  const modernListener = typeof reducedMotion?.addEventListener === 'function';
  if (modernListener) reducedMotion.addEventListener('change', onMotionPreferenceChange);
  else reducedMotion?.addListener?.(onMotionPreferenceChange);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancel();
    if (modernListener) reducedMotion.removeEventListener('change', onMotionPreferenceChange);
    else reducedMotion?.removeListener?.(onMotionPreferenceChange);
  }

  return { run, cancel, destroy };
}

/* The destination is mounted immediately. The decorative layer never owns routing or focus. */
let menuPourFrame = 0;
let menuPourLayer = null;

function stopMenuPour() {
  cancelAnimationFrame(menuPourFrame);
  menuPourLayer?.remove();
  menuPourLayer = null;
}

function startMenuPour() {
  if (reduce.matches || document.hidden) return false;

  const food = Math.random() < .5 ? 'burger' : 'pizza';
  const drawing = document.getElementById('view-home').content.querySelector('.' + food + '-sketch')?.cloneNode(true);
  if (!drawing) return false;
  drawing.removeAttribute('class');
  const layer = document.createElement('div');
  layer.className = 'menu-pour';
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = `<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" class="menu-pour-liquid">
        <defs><linearGradient id="butter-gold" x2="23%" y2="100%">
          <stop stop-color="#f8d997"/><stop offset=".48" stop-color="#f2c36c"/><stop offset="1" stop-color="#dca746"/>
        </linearGradient></defs>
        <path fill="url(#butter-gold)"/><path fill="none" stroke="#fff0b2" stroke-width="4" opacity=".7"/>
      </svg>
      <div class="menu-pour-sketch"></div>`;
  const sketch = layer.querySelector('.menu-pour-sketch');
  sketch.append(drawing);
  const [liquid, rim] = layer.querySelectorAll('.menu-pour-liquid > path');
  menuPourLayer = layer;
  document.body.append(layer);
  const duration = 1450;
  layer.style.setProperty("--pour-duration", duration + "ms");
  const started = performance.now();
  const clamp = x => Math.max(0, Math.min(1, x));
  function draw(now) {
    const t = clamp((now - started) / duration);
    if (t >= 1 || reduce.matches || document.hidden) { stopMenuPour(); return; }
    const draining = t >= .75;
    const phase = clamp(draining ? (t - .75) / .25 : t / .32);
    const eased = phase * phase * (3 - 2 * phase);
    const y = draining ? -220 + 1260 * eased : -200 + 1250 * eased;
    const wave = Math.sin(Math.PI * phase);
    const h = depth => (y + depth * wave).toFixed(1);
    const edge = [
      'M-10 ' + h(0), 'C35 ' + h(0) + ' 30 ' + h(112) + ' 84 ' + h(112),
      'S128 ' + h(-18) + ' 175 ' + h(-18), 'C216 ' + h(-18) + ' 200 ' + h(195) + ' 253 ' + h(195),
      'S286 ' + h(26) + ' 355 ' + h(26), 'S425 ' + h(113) + ' 477 ' + h(113),
      'S514 ' + h(-8) + ' 593 ' + h(-8), 'C644 ' + h(-8) + ' 639 ' + h(164) + ' 692 ' + h(164),
      'S731 ' + h(5) + ' 802 ' + h(5), 'S872 ' + h(99) + ' 923 ' + h(99), 'S963 ' + h(0) + ' 1010 ' + h(0),
    ].join(' ');
    liquid.setAttribute('d', edge + (draining ? ' V1020 H-10 Z' : ' V-220 H-10 Z'));
    rim.setAttribute('d', edge);
    layer.classList.toggle('revealing', t >= .32);
    menuPourFrame = requestAnimationFrame(draw);
  }
  draw(started);
  return true;
}
