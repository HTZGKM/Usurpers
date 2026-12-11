(() => {
  const notice = document.querySelector('#desk-request');
  if (!notice || !customer) return;
  const actions = notice.querySelector('[data-request-actions]');
  const title = notice.querySelector('[data-request-title]');
  const detail = notice.querySelector('[data-request-detail]');
  const feedback = notice.querySelector('[data-request-feedback]');
  let current, reading = false, writing = false, revision = 0, clearFeedback, frame;

  function position() {
    frame = 0;
    if (notice.hidden) return;
    const nav = app.querySelector('.guest-navigation')?.getBoundingClientRect();
    const left = Math.max(12, Math.min(nav?.left || 12, innerWidth - notice.offsetWidth - 12));
    let top = nav && nav.bottom < innerHeight - 110 ? Math.max(2, nav.bottom) : 2;
    for (const slot of app.querySelectorAll('.bill-inbox:not([hidden]),[data-bag-receipt]:not(:empty)')) {
      const box = slot.getBoundingClientRect();
      if (box.height && box.left < left + notice.offsetWidth && box.right > left && box.bottom > top) top = box.bottom;
    }
    notice.style.left = left + 'px';
    notice.style.top = (top + 10) + 'px';
  }
  function queuePosition() {
    if (!notice.hidden && !frame) frame = requestAnimationFrame(position);
  }
  function display(request) {
    if (current?.link_id !== request?.link_id) feedback.textContent = '';
    current = request;
    notice.hidden = !request && !feedback.textContent;
    actions.hidden = !request;
    detail.hidden = !request;
    if (request) {
      const type = {queue:'waitlist ticket',booking:'reservation',visit:'visit'}[request.target_type] || 'record';
      const heading = 'Is this your ' + type + '?';
      if (title.textContent !== heading) title.textContent = heading;
      const date = new Date(request.arrival_at || NaN);
      const time = Number.isFinite(date.getTime()) ? date.toLocaleTimeString('en-GB', {timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'}) : '';
      detail.textContent = ['From the front desk', request.booking_date, time,
        request.party_size + (request.party_size === 1 ? ' guest' : ' guests')].filter(Boolean).join(' · ');
    }
    position();
  }
  async function refresh() {
    if (document.hidden || reading || writing) return;
    const version = revision;
    reading = true;
    try {
      const data = await restaurantRequest('/auth/link-requests');
      if (version !== revision) return;
      if (!data.owner) return;
      if (data.owner !== customer.username) return location.reload();
      display(data.requests[0]);
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        feedback.textContent = '';
        display(null);
      }
    } finally {
      reading = false;
      if (version !== revision && !writing) refresh();
    }
  }
  actions.addEventListener('click', async event => {
    const button = event.target.closest('[data-link-action]');
    if (!current || !button || writing) return;
    writing = true;
    revision++;
    const request = current;
    clearTimeout(clearFeedback);
    for (const control of actions.children) control.disabled = true;
    try {
      const action = button.dataset.linkAction;
      await restaurantRequest('/auth/link-requests/' + request.link_id + '/' + action,
        request.version == null ? {} : {expected_version:request.version});
      current = undefined;
      title.textContent = 'Front desk';
      feedback.textContent = action === 'confirm' ? 'Linked to your account.' : 'Request declined.';
      display(undefined);
      if (action === 'confirm' && ['Your table','My account'].includes(route())) refreshCustomer();
      clearFeedback = setTimeout(() => {
        if (!current) { feedback.textContent = ''; display(undefined); }
      }, 4500);
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      writing = false;
      for (const control of actions.children) control.disabled = false;
      refresh();
    }
  });
  new MutationObserver(queuePosition).observe(app,{subtree:true,childList:true});
  window.addEventListener('scroll',queuePosition,{passive:true});
  window.addEventListener('resize',queuePosition);
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,10000);
  refresh();
})();
