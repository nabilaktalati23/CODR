/* CODR landing — Story scroll linkage (L8). Classic script (deferred, after i18n.js).
   Marks the scene nearest the middle of the viewport (aria-current="step" on its rail link, .is-active on the scene,
   .is-past on earlier rail links), keeps the mobile rail centred on it, and publishes the scroll progress through
   the scenes as --story-progress (0..1) for the rail's fill line.
   It only READS scroll position: it never calls preventDefault, scroll-snaps or hijacks wheel/touch input. */
(() => {
  'use strict';

  const story = document.getElementById('hikaye');
  if (!story) return;
  const rail = story.querySelector('.story-rail');
  const links = [...story.querySelectorAll('.story-rail__item')];
  const scenes = links.map((a) => document.getElementById(a.getAttribute('href').slice(1)));
  if (!rail || !links.length || scenes.some((s) => !s)) return;

  /* Reading band: the scene crossing 35%–40% of the viewport height is the current one (kept in sync with the
     IntersectionObserver rootMargin below). A scene whose top is below the band's lower edge is not reached yet. */
  const BAND_TOP = 0.35;
  const BAND_BOTTOM = 0.40;
  const desktop = window.matchMedia('(min-width: 960px)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let active = -1;

  const centreInRail = (link) => {
    const left = link.offsetLeft - (rail.clientWidth - link.offsetWidth) / 2;
    rail.scrollTo({ left: Math.max(0, left), behavior: reduced.matches ? 'auto' : 'smooth' });
  };

  const setActive = (i) => {
    if (i === active) return;
    active = i;
    links.forEach((a, k) => {
      if (k === i) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current');
      a.classList.toggle('is-past', i >= 0 && k < i);
    });
    scenes.forEach((s, k) => s.classList.toggle('is-active', k === i));
    if (i >= 0 && !desktop.matches) centreInRail(links[i]);
  };

  /* Which scene is in the middle band of the viewport */
  const inBand = new Set();
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        const k = scenes.indexOf(en.target);
        if (en.isIntersecting) inBand.add(k); else inBand.delete(k);
      });
      if (inBand.size) setActive(Math.min(...inBand));
      else if (scenes[0].getBoundingClientRect().top > window.innerHeight * BAND_BOTTOM) setActive(-1);   /* above the story: nothing current; below it: keep the last */
    }, { rootMargin: `-${BAND_TOP * 100}% 0px -${(1 - BAND_BOTTOM) * 100}% 0px` });   /* a short scene you just landed on stays current */
    scenes.forEach((s) => io.observe(s));
  }

  /* Scroll progress through the scenes → rail fill line */
  let queued = false;
  const update = () => {
    queued = false;
    const first = scenes[0].getBoundingClientRect();
    const last = scenes[scenes.length - 1].getBoundingClientRect();
    const total = last.bottom - first.top;
    const p = total > 0 ? Math.min(1, Math.max(0, (window.innerHeight * BAND_TOP - first.top) / total)) : 0;
    story.style.setProperty('--story-progress', p.toFixed(4));
    /* A jump straight to the top fires no IntersectionObserver event (nothing enters the band), so reset here too */
    if (first.top > window.innerHeight * BAND_BOTTOM) setActive(-1);
  };
  window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  window.addEventListener('resize', update);
  update();
})();
