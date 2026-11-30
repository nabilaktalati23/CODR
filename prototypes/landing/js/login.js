/* CODR landing — Giriş Yap page behaviour (L13). Classic script; needs i18n.js loaded first (both deferred, in that order).
   No authentication exists yet: nothing is sent anywhere. A valid-looking submit shows the busy state briefly and then an honest
   "sign-in is not active yet" message. Language switcher: calls CODRi18n.setLocale; aria-pressed mirrors the active locale. */
(() => {
  'use strict';

  const i18n = window.CODRi18n;
  const form = document.getElementById('login-form');
  if (!i18n || !form) return;

  const header = document.getElementById('site-header');
  const email = document.getElementById('login-email');
  const password = document.getElementById('login-password');
  const toggle = document.getElementById('login-toggle');
  const submit = document.getElementById('login-submit');
  const label = submit.querySelector('[data-i18n]');
  const alertBox = document.getElementById('login-alert');
  const langButtons = [...header.querySelectorAll('[data-lang]')];
  const BUSY_MS = 800;
  let busy = false;

  /* ---- Language switcher + page title ---- */
  const syncLang = () => langButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === i18n.getLocale())));
  const syncTitle = () => { document.title = i18n.t('login.meta'); };
  const syncToggle = () => {
    const shown = toggle.getAttribute('aria-pressed') === 'true';
    toggle.setAttribute('aria-label', i18n.t(shown ? 'login.hide' : 'login.show'));
  };
  langButtons.forEach((b) => b.addEventListener('click', () => i18n.setLocale(b.dataset.lang)));
  const syncAll = () => { syncLang(); syncTitle(); syncToggle(); };
  document.addEventListener('codr:localechange', syncAll);
  i18n.ready.then(syncAll);

  /* ---- Show / hide password ---- */
  toggle.addEventListener('click', () => {
    const show = toggle.getAttribute('aria-pressed') !== 'true';
    toggle.setAttribute('aria-pressed', String(show));
    password.type = show ? 'text' : 'password';
    syncToggle();
  });

  /* ---- Field errors: message key lives on the <span>, so a language switch re-translates it ---- */
  const setError = (input, key) => {
    const box = document.getElementById(input.id + '-err');
    const text = box.querySelector('span');
    if (key) {
      text.setAttribute('data-i18n', key);
      text.textContent = i18n.t(key);
    } else {
      text.removeAttribute('data-i18n');
      text.textContent = '';
    }
    box.hidden = !key;
    input.setAttribute('aria-invalid', key ? 'true' : 'false');
  };
  const clearOnInput = (input) => input.addEventListener('input', () => { if (input.getAttribute('aria-invalid') === 'true') setError(input, null); });
  clearOnInput(email);
  clearOnInput(password);

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const validate = () => {
    const value = email.value.trim();
    const eKey = !value ? 'login.err.emailEmpty' : !EMAIL_RE.test(value) ? 'login.err.emailInvalid' : null;
    const pKey = !password.value ? 'login.err.passwordEmpty' : null;
    setError(email, eKey);
    setError(password, pKey);
    return eKey ? email : pKey ? password : null;
  };

  /* ---- The real app: «Şifremi unuttum» opens it at config/app.json → appUrl (never a dead link: with no address the link stays hidden).
     Only an http(s) address is accepted; «/» means the app lives on this page's own origin (production on Cloudflare Pages), resolved against this page. ---- */
  const forgot = document.getElementById('login-forgot');
  const door = (base, path) => { try { const u = new URL(path, new URL(base.replace(/\/?$/, '/'), location.href)); return /^https?:$/.test(u.protocol) ? u.href : null; } catch (e) { return null; } };
  fetch('config/app.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
    .then((cfg) => {
      const base = typeof cfg.appUrl === 'string' ? cfg.appUrl.trim() : '';
      const reset = base && door(base, 'reset-password');
      if (reset) { forgot.href = reset; forgot.rel = 'noopener'; forgot.hidden = false; }
    });

  /* ---- Submit ---- */
  const setBusy = (on) => {
    busy = on;
    submit.setAttribute('aria-busy', String(on));
    if (on) submit.setAttribute('aria-disabled', 'true'); else submit.removeAttribute('aria-disabled');
    label.setAttribute('data-i18n', on ? 'login.loading' : 'login.submit');
    label.textContent = i18n.t(on ? 'login.loading' : 'login.submit');
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    alertBox.hidden = true;
    const firstInvalid = validate();
    if (firstInvalid) { firstInvalid.focus(); return; }
    setBusy(true);
    setTimeout(() => {
      setBusy(false);
      alertBox.hidden = false;
      password.value = '';
      password.focus();
    }, BUSY_MS);
  });
})();
