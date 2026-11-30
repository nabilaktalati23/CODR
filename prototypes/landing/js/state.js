/* CODR landing — behaviour of the state pages (404 · Yakında). Classic script; needs i18n.js loaded first (both deferred, in that order).
   Language switcher: calls CODRi18n.setLocale; aria-pressed mirrors the active locale. The page title comes from the key named in
   <body data-title-key> (i18n.js would otherwise reset it to the landing title on every language change). */
(() => {
  'use strict';

  const i18n = window.CODRi18n;
  const header = document.getElementById('site-header');
  if (!i18n || !header) return;

  const langButtons = [...header.querySelectorAll('[data-lang]')];
  const titleKey = document.body.dataset.titleKey;
  const sync = () => {
    langButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === i18n.getLocale())));
    if (titleKey) document.title = i18n.t(titleKey);
  };
  langButtons.forEach((b) => b.addEventListener('click', () => i18n.setLocale(b.dataset.lang)));
  document.addEventListener('codr:localechange', sync);
  i18n.ready.then(sync);
})();
