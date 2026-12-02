(() => {
  const status = document.createElement('div');
  status.dataset.customerPending = '';
  status.setAttribute('role', 'status');
  document.body.append(status);

  window.beginCustomerWait = function (message, button) {
    const chip = document.createElement('span');
    chip.dataset.pendingIndicator = '';
    let announcement;
    // Fast requests finish without a flash. A slow request never delays the response.
    const timer = setTimeout(() => {
      const dots = document.createElement('span');
      dots.className = 'wait-dots';
      dots.setAttribute('aria-hidden', 'true');
      dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
      chip.append(dots, message);
      if (button) {
        if (!button.isConnected) return;
        chip.setAttribute('aria-hidden', 'true');
        button.setAttribute('data-waiting-inline', '');
        button.append(chip);
        // The form is busy and the button disabled; announce outside both.
        announcement = document.createElement('span');
        announcement.className = 'wait-announcement';
        announcement.textContent = message;
        status.append(announcement);
      } else {
        status.append(chip);
      }
    }, 220);
    function finish() {
      clearTimeout(timer);
      chip.remove();
      announcement?.remove();
      button?.removeAttribute('data-waiting-inline');
      window.removeEventListener('pagehide', finish);
      window.removeEventListener('hashchange', finish);
    }
    window.addEventListener('pagehide', finish);
    window.addEventListener('hashchange', finish);
    return finish;
  };

  // Standalone registration and recovery submit by ordinary page navigation.
  // The browser's navigation signal also covers a user cancelling the request.
  const nativeForm = document.querySelector('form[data-wait-message]');
  if (nativeForm && window.navigation) {
    window.navigation.addEventListener('navigate', event => {
      if (!event.formData) return;
      const finish = window.beginCustomerWait(nativeForm.dataset.waitMessage);
      event.signal.addEventListener('abort', finish, {once: true});
    });
  }
})();
