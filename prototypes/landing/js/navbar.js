/* CODR landing — Navbar behaviour (L4). Classic script; needs i18n.js loaded first (both deferred, in that order).
   Mobile menu: aria-expanded/aria-controls, Esc closes + returns focus, Tab is trapped while open,
   closes on link click / outside click / growing past the desktop breakpoint.
   Language switcher: calls CODRi18n.setLocale; aria-pressed mirrors the active locale. */
(() => {
  'use strict';

  const i18n = window.CODRi18n;
  const header = document.getElementById('site-header');
  const nav = document.getElementById('site-nav');
  const toggle = document.getElementById('nav-toggle');
  if (!i18n || !header || !nav || !toggle) return;

  const langButtons = [...header.querySelectorAll('[data-lang]')];
  const desktop = window.matchMedia('(min-width: 960px)');

  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  const syncToggleLabel = () => toggle.setAttribute('aria-label', i18n.t(isOpen() ? 'nav.menuClose' : 'nav.menuOpen'));
  const syncLang = () => langButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === i18n.getLocale())));

  const setOpen = (open, { restoreFocus = false } = {}) => {
    toggle.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
    syncToggleLabel();
    if (open) {
      const first = nav.querySelector('a[href]');
      if (first) first.focus();
    } else if (restoreFocus) {
      toggle.focus();
    }
  };

  /* ---- Menu ---- */
  toggle.addEventListener('click', () => setOpen(!isOpen()));
  nav.addEventListener('click', (e) => { if (e.target.closest('a[href]')) setOpen(false); });
  document.addEventListener('click', (e) => { if (isOpen() && !header.contains(e.target)) setOpen(false); });
  desktop.addEventListener('change', (e) => { if (e.matches && isOpen()) setOpen(false); });

  document.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    if (e.key === 'Escape') { setOpen(false, { restoreFocus: true }); return; }
    if (e.key !== 'Tab') return;
    const items = [...header.querySelectorAll('a[href], button:not([disabled])')].filter((el) => el.getClientRects().length);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ---- Language switcher ---- */
  langButtons.forEach((b) => b.addEventListener('click', () => i18n.setLocale(b.dataset.lang)));
  document.addEventListener('codr:localechange', () => { syncLang(); syncToggleLabel(); });
  i18n.ready.then(() => { syncLang(); syncToggleLabel(); });

  /* ---- Scrolled state ---- */
  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---- Active section link (aria-current) ---- */
  const links = [...nav.querySelectorAll('.site-nav__links a[href^="#"]')];
  const byTarget = new Map();
  links.forEach((a) => {
    const target = document.getElementById(a.getAttribute('href').slice(1));
    if (target) byTarget.set(target, a);
  });
  const setCurrent = (link) => {
    links.forEach((a) => (a === link ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')));
  };
  if ('IntersectionObserver' in window && byTarget.size) {
    let current = null;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        const link = byTarget.get(en.target);
        if (en.isIntersecting) { current = link; setCurrent(link); }
        else if (current === link) { current = null; setCurrent(null); }
      });
    }, { rootMargin: '-35% 0px -60% 0px' });
    byTarget.forEach((_, section) => io.observe(section));
  }
})();
