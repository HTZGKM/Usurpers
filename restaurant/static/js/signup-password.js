(() => {
  function update(group, value, review) {
    // WTForms measures code points. Python strip() also treats U+001C–001F as whitespace.
    const length = Array.from(value).length;
    const lengthOK = length >= Number(group.dataset.minLength) && length <= Number(group.dataset.maxLength);
    const contentOK = /[^\p{White_Space}\u001c-\u001f]/u.test(value);
    const valid = lengthOK && contentOK;
    const heading = group.querySelector('[data-password-heading]');
    const title = valid ? 'Password meets requirements' : review ? 'Check your password' : 'Password requirements';
    if (heading.textContent !== title) heading.textContent = title;
    group.toggleAttribute('data-review', review && !valid);
    for (const [name, met] of [['length', lengthOK], ['content', contentOK]]) {
      group.querySelector('[data-password-rule="' + name + '"]').dataset.state = met ? 'met' : 'missing';
    }
    const input = group.querySelector('input');
    if (review && !valid) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function clearFieldError(group) {
    const error = group.querySelector('[data-field-error]');
    error.hidden = true;
    error.textContent = '';
  }

  // The account view is re-created on navigation, so listen at the document.
  document.addEventListener('input', ({ target }) => {
    const group = target.closest('[data-signup-password]');
    if (!group) return;
    clearFieldError(group);
    update(group, target.value, group.hasAttribute('data-review'));
  });
  document.addEventListener('focusout', ({ target }) => {
    const group = target.closest('[data-signup-password]');
    if (group && target.value) update(group, target.value, true);
  });
  document.addEventListener('invalid', ({ target }) => {
    const group = target.closest('[data-signup-password]');
    if (group) update(group, target.value, true);
  }, true);
  document.addEventListener('submit', ({ target }) => {
    const group = target.querySelector('[data-signup-password]');
    if (group) update(group, group.querySelector('input').value, true);
  }, true);
  document.addEventListener('reset', ({ target }) => {
    const group = target.querySelector('[data-signup-password]');
    if (group) {
      clearFieldError(group);
      update(group, '', false);
    }
  });
})();
