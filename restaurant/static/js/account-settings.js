(() => {
  function showName(root, name) {
    const value = root.closest('.account-content')?.querySelector('.account-profile .guest-facts dd');
    if (value) value.textContent = name;
    document.dispatchEvent(new CustomEvent('restaurant-profile-updated', {detail:{name}}));
  }
  function showFeedback(element, message, failed = false) {
    element.setAttribute('role', failed ? 'alert' : 'status');
    element.textContent = message;
  }

  async function load(root) {
    if (root.dataset.loading) return;
    root.dataset.loading = 'true';
    const summary = root.querySelector('[data-settings-summary]');
    const retry = root.querySelector('[data-settings-retry]');
    const retrying = !retry.hidden;
    const save = root.querySelector('[data-profile-settings] [type=submit]');
    save.disabled = true;
    retry.setAttribute('aria-disabled', 'true');
    if (retrying) summary.textContent = 'Loading account settings…';
    try {
      const {profile} = await restaurantRequest('/auth/settings');
      if (!root.isConnected) return;
      const field = root.querySelector('[name=name]');
      if (field.value === field.defaultValue) field.value = profile.name;
      field.defaultValue = profile.name;
      showName(root, profile.name);
      summary.dataset.verified = String(Boolean(profile.email));
      summary.textContent = profile.email
        ? 'Verified recovery email: ' + profile.email : 'No verified recovery email. Bind one before you need to recover your password.';
      if (retrying && document.activeElement === retry) root.querySelector('summary').focus();
      retry.hidden = true;
    } catch (error) {
      delete summary.dataset.verified;
      summary.textContent = 'Account settings could not be loaded. ' + error.message;
      retry.hidden = false;
    } finally {
      retry.removeAttribute('aria-disabled');
      save.disabled = false;
      delete root.dataset.loading;
    }
  }
  document.addEventListener('submit', async event => {
    const form = event.target.closest('[data-profile-settings],[data-email-settings]');
    if (!form) return;
    event.preventDefault();
    const root = form.closest('[data-account-settings]');
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    button.disabled = true;
    const feedback = root.querySelector('[data-settings-feedback]');
    const nameForm = form.matches('[data-profile-settings]');
    const finishWaiting = beginCustomerWait(nameForm ? 'Saving your name…' : 'Sending verification email…');
    try {
      const result = await restaurantRequest(nameForm ? '/auth/profile' : '/auth/recovery-email', Object.fromEntries(new FormData(form)));
      showFeedback(feedback, result.message || 'Name saved. It applies to future reservations; existing contact records are preserved.');
      if (!root.isConnected) return;
      if (nameForm) {
        form.elements.name.defaultValue = result.name;
        showName(root, result.name);
      }
      if (!nameForm) form.elements.current_password.value = '';
    } catch (error) { showFeedback(feedback, error.message, true); }
    finally { finishWaiting(); button.disabled = false; feedback.focus(); }
  });
  document.addEventListener('click', async event => {
    const retry = event.target.closest('[data-settings-retry]');
    if (retry) {
      await load(retry.closest('[data-account-settings]'));
      return;
    }

  });
  function mount() {
    for (const root of document.querySelectorAll('[data-account-settings]:not([data-mounted])')) {
      root.dataset.mounted = 'true'; load(root);
    }
  }
  new MutationObserver(mount).observe(document.querySelector('#app') || document.body, {childList:true,subtree:true});
  mount();
})();
