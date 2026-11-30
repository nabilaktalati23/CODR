/* CODR landing — İletişim page behaviour. Classic script; needs i18n.js (and navbar.js for the header) loaded first, all deferred.
   1) Page title from <body data-title-key> (i18n.js would otherwise keep the landing title).
   2) Contact channels: reads config/contact.json (the owner types the real details there; nothing is invented). Each non-empty,
      valid field fills its pre-built <li> as plain text (textContent, never HTML); email → mailto:, phone → tel: only when they look valid.
      Nothing valid → the "not published yet" line is shown.
   3) The form: client-side validation, a short busy state, then an honest "sending is not active yet" message. Nothing is sent or stored. */
(() => {
  'use strict';

  const i18n = window.CODRi18n;
  const form = document.getElementById('contact-form');
  if (!i18n || !form) return;

  /* ---- 1. title ---- */
  const titleKey = document.body.dataset.titleKey;
  const syncTitle = () => { if (titleKey) document.title = i18n.t(titleKey); };
  document.addEventListener('codr:localechange', syncTitle);
  i18n.ready.then(syncTitle);

  /* ---- 2. channels ---- */
  const SAFE = '[^\\s@<>"\',;?&]';
  const RULES = {
    email: (v) => new RegExp('^' + SAFE + '+@' + SAFE + '+\\.' + SAFE + '+$').test(v) && v.length <= 120,
    phone: (v) => /^\+?[\d\s().-]{6,24}$/.test(v) && (v.match(/\d/g) || []).length >= 6,
    address: (v) => v.length <= 200,
    hours: (v) => v.length <= 120,
  };
  const render = (cfg) => {
    let shown = 0;
    Object.keys(RULES).forEach((key) => {
      const li = document.querySelector(`#contact-channels [data-channel="${key}"]`);
      const raw = cfg && typeof cfg[key] === 'string' ? cfg[key].trim() : '';
      if (!li || !raw || /[\u0000-\u001f]/.test(raw) || !RULES[key](raw)) return;
      const slot = li.querySelector('.contact__value');
      slot.textContent = '';
      if (key === 'email' || key === 'phone') {
        const a = document.createElement('a');
        a.href = (key === 'email' ? 'mailto:' : 'tel:') + (key === 'email' ? raw : raw.replace(/[^\d+]/g, ''));
        a.textContent = raw;
        slot.appendChild(a);
      } else {
        slot.textContent = raw;
      }
      li.hidden = false;
      shown++;
    });
    document.getElementById('contact-empty').hidden = shown > 0;
  };
  fetch('config/contact.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then(render);

  /* ---- 3. form ---- */
  const name = document.getElementById('c-name');
  const email = document.getElementById('c-email');
  const message = document.getElementById('c-message');
  const submit = document.getElementById('contact-submit');
  const label = submit.querySelector('[data-i18n]');
  const alertBox = document.getElementById('contact-alert');
  const BUSY_MS = 800;
  let busy = false;

  /* Message key lives on the <span>, so a language switch re-translates a visible error */
  const setError = (input, key) => {
    const box = document.getElementById(input.id + '-err');
    const text = box.querySelector('span');
    if (key) { text.setAttribute('data-i18n', key); text.textContent = i18n.t(key); }
    else { text.removeAttribute('data-i18n'); text.textContent = ''; }
    box.hidden = !key;
    input.setAttribute('aria-invalid', key ? 'true' : 'false');
  };
  [name, email, message].forEach((el) => el.addEventListener('input', () => { if (el.getAttribute('aria-invalid') === 'true') setError(el, null); }));

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const validate = () => {
    const eName = name.value.trim() ? null : 'contact.err.name';
    const ev = email.value.trim();
    const eMail = !ev ? 'contact.err.emailEmpty' : !EMAIL_RE.test(ev) ? 'contact.err.emailInvalid' : null;
    const eMsg = message.value.trim().length >= 10 ? null : 'contact.err.message';
    setError(name, eName); setError(email, eMail); setError(message, eMsg);
    return eName ? name : eMail ? email : eMsg ? message : null;
  };
  const setBusy = (on) => {
    busy = on;
    submit.setAttribute('aria-busy', String(on));
    if (on) submit.setAttribute('aria-disabled', 'true'); else submit.removeAttribute('aria-disabled');
    label.setAttribute('data-i18n', on ? 'contact.form.sending' : 'contact.form.submit');
    label.textContent = i18n.t(on ? 'contact.form.sending' : 'contact.form.submit');
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    alertBox.hidden = true;
    const bad = validate();
    if (bad) { bad.focus(); return; }
    setBusy(true);
    setTimeout(() => { setBusy(false); alertBox.hidden = false; }, BUSY_MS);
  });
})();
