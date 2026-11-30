/* CODR landing — i18n engine (L2). Classic script, no dependencies. Exposes window.CODRi18n.
   Direction is always LTR (design-decisions §3): switching changes text, lang and font only.
   Markup: data-i18n="key" sets textContent · data-i18n-attr="aria-label:key;title:key" sets attributes.
   Pages must be served over http(s): fetch() of the JSON files does not work from file://. */
(() => {
  'use strict';

  const SUPPORTED = ['tr', 'en', 'ar'];
  const DEFAULT = 'tr';
  const STORE_KEY = 'codr.lang';
  const BASE = new URL('../i18n/', document.currentScript.src);

  const dict = {};      // locale -> flat { 'nav.login': 'Giriş Yap' }
  const draft = {};     // locale -> true while the file carries "_draft": true
  const warned = new Set();
  let current = DEFAULT;
  let seq = 0;          // guards against out-of-order loads when the user switches quickly

  const flatten = (obj, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(obj)) {
      if (!prefix && k.startsWith('_')) continue;   // top-level meta flags such as _draft
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object') flatten(v, key, out);
      else out[key] = v;
    }
    return out;
  };

  const load = async (locale) => {
    if (dict[locale]) return;
    const res = await fetch(new URL(`${locale}.json`, BASE));
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${locale}.json`);
    const data = await res.json();
    dict[locale] = flatten(data);
    draft[locale] = data._draft === true;
  };

  const readStored = () => {
    try { return localStorage.getItem(STORE_KEY); } catch { return null; }
  };
  const writeStored = (locale) => {
    try { localStorage.setItem(STORE_KEY, locale); } catch { /* storage blocked: still works, just not remembered */ }
  };

  const lookup = (key) => {
    for (const loc of [current, DEFAULT]) {
      const v = dict[loc] && dict[loc][key];
      if (typeof v === 'string' && v !== '') return v;
    }
    return null;
  };
  const has = (key) => lookup(key) !== null;

  const t = (key) => {
    const v = lookup(key);
    if (v !== null) return v;
    if (!warned.has(key)) { warned.add(key); console.warn(`[i18n] missing key: ${key}`); }
    return key;
  };

  const apply = (root = document) => {
    root.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
      el.getAttribute('data-i18n-attr').split(';').forEach((pair) => {
        const i = pair.indexOf(':');
        if (i > 0) el.setAttribute(pair.slice(0, i).trim(), t(pair.slice(i + 1).trim()));
      });
    });
    if (root === document && has('meta.title')) document.title = t('meta.title');
    if (root === document) {                                   // pages that carry a description tag keep it in the chosen language
      const md = document.querySelector('meta[name="description"]');
      const key = md && (md.getAttribute('data-i18n-content') || 'meta.description');   // a page may name its own key
      if (md && has(key)) md.setAttribute('content', t(key));
    }
  };

  const setLocale = async (requested, { persist = true } = {}) => {
    const locale = SUPPORTED.includes(requested) ? requested : DEFAULT;
    const mine = ++seq;
    try {
      await load(DEFAULT);
      if (locale !== DEFAULT) await load(locale);
    } catch (err) {
      console.warn(`[i18n] could not load "${locale}": ${err.message}`);
      if (!dict[locale]) return current;            // keep what is on screen
    }
    if (mine !== seq) return current;               // a newer switch won
    current = locale;
    const html = document.documentElement;
    html.lang = locale;
    html.dir = 'ltr';                               // strict LTR, including Arabic
    if (persist) writeStored(locale);
    apply();
    document.dispatchEvent(new CustomEvent('codr:localechange', { detail: { locale } }));
    return current;
  };

  const init = () => {
    const stored = readStored();
    return setLocale(SUPPORTED.includes(stored) ? stored : DEFAULT, { persist: false });
  };

  window.CODRi18n = {
    locales: SUPPORTED.slice(),
    defaultLocale: DEFAULT,
    getLocale: () => current,
    isDraft: (locale = current) => draft[locale] === true,
    t,
    has,
    apply,
    setLocale,
    ready: new Promise((resolve) => {
      const go = () => init().then(resolve);
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true });
      else go();
    }),
  };
})();
