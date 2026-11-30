/* CODR landing — Hero reveal gate (L7). Classic script (deferred, after i18n.js).
   Adds html.hero-ready once the i18n strings are applied and the fonts are loaded (or after a 2.5s cap),
   which releases the hero (see css/hero-motion.css). Runs once; later language switches never replay it. */
(() => {
  'use strict';
  const root = document.documentElement;
  const reveal = () => root.classList.add('hero-ready');

  const i18n = window.CODRi18n;
  if (!i18n || !i18n.ready) { reveal(); return; }

  const settled = i18n.ready.then(() => (document.fonts ? document.fonts.ready : null));
  const cap = new Promise((resolve) => setTimeout(resolve, 2500));
  Promise.race([settled, cap]).then(reveal, reveal);
})();
