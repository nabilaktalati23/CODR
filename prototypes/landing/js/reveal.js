/* CODR landing — scroll-triggered reveals (classic script, deferred, after story.js). See css/reveal.css.
   When html.motion is set, marks the story's head, group labels and every scene (copy, stage frame, cards/rows/windows,
   check marks) with .rv, and adds .is-in the first time the owning block enters the viewport, with a staggered
   transition-delay (--rv-d). Reveals run once. It only READS scroll position through IntersectionObserver: it never
   calls preventDefault, never moves the scroll and never changes layout. Any failure removes every .rv again. */
(() => {
  'use strict';

  const root = document.documentElement;
  const story = document.getElementById('hikaye');
  if (!story || !root.classList.contains('motion') || !('IntersectionObserver' in window)) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const marked = [];
  let io = null;

  const mark = (el, delay, kind) => {
    el.classList.add('rv');
    if (kind) el.classList.add(kind);
    el.style.setProperty('--rv-d', Math.round(delay) + 'ms');
    marked.push(el);
    return el;
  };

  /* every block = { el, targets: [elements to flip to .is-in] } */
  const units = [];

  const head = story.querySelector('.story__head');
  if (head) {
    const t = [...head.querySelectorAll('.section-head__eyebrow, .section-head__title, .section-head__lead')];
    units.push({ el: head, targets: t.map((e, i) => mark(e, i * 90)) });
  }

  story.querySelectorAll('.story-group__label').forEach((label) => units.push({ el: label, targets: [mark(label, 0)] }));

  const STAGE_ITEMS = '.plan__path, .plan__or, .plan__result, .copyflow__win, .copyflow__link, .kcol, .kcard, .win:not(.plan__path):not(.copyflow__win), .plan__tpl, .plan__mod, .mrow, .assign__row, .rstep, .rflow__note, .review__task, .review__block, .crow, .review__actions, .review__hint, .map__head, .map__row, .gate__meter, .why__row, .gate__note, .cust__rel, .cust__link, .copt, .est__row, .arow';

  story.querySelectorAll('.scene').forEach((scene) => {
    const targets = [];
    scene.querySelectorAll('.scene__num, .scene__title, .scene__lead').forEach((e, i) => targets.push(mark(e, i * 90)));

    const stage = scene.querySelector('.scene__stage');
    if (stage) {
      targets.push(mark(stage, 120, 'rv--fade'));
      const items = [...stage.querySelectorAll(STAGE_ITEMS)];
      const step = Math.min(60, 700 / Math.max(items.length, 1));
      items.forEach((e, i) => {
        const nested = !!(e.parentElement && e.parentElement.closest('.rv:not(.scene__stage)'));
        targets.push(mark(e, 260 + i * step, nested ? 'rv--sm' : ''));
      });
      const ticks = [...stage.querySelectorAll('.plan__box svg')];
      ticks.forEach((svg, j) => {
        svg.classList.add('rv-check');
        svg.style.setProperty('--rv-d', Math.round(260 + 700 + 120 + j * 70) + 'ms');
        marked.push(svg);
        targets.push(svg);
      });
    }
    units.push({ el: scene, targets });
  });

  /* L10 roles section: header lines, the four cards, then the matrix title/rows (each block reveals once when it scrolls in) */
  const roles = document.getElementById('roller');
  if (roles) {
    const rh = roles.querySelector('.roles__head');
    if (rh) units.push({ el: rh, targets: [...rh.querySelectorAll('.section-head__eyebrow, .section-head__title, .section-head__lead')].map((e, i) => mark(e, i * 90)) });
    const grid = roles.querySelector('.roles__grid');
    if (grid) units.push({ el: grid, targets: [...grid.querySelectorAll('.role')].map((e, i) => mark(e, i * 90)) });
    const mx = roles.querySelector('.rmx');
    if (mx) {
      const parts = [...mx.querySelectorAll('.rmx__title, .rmx__head, .rmx__row, .rmx__note')];
      const step = Math.min(60, 600 / Math.max(parts.length, 1));
      units.push({ el: mx, targets: parts.map((e, i) => mark(e, i * step)) });
    }
  }

  /* L11 FAQ: header lines, then the questions one after another */
  const faq = document.getElementById('sss');
  if (faq) {
    const fh = faq.querySelector('.faq__head');
    if (fh) units.push({ el: fh, targets: [...fh.querySelectorAll('.section-head__eyebrow, .section-head__title, .section-head__lead')].map((e, i) => mark(e, i * 90)) });
    const fl = faq.querySelector('.faq__list');
    if (fl) { const qs = [...fl.querySelectorAll('.qa')]; units.push({ el: fl, targets: qs.map((e, i) => mark(e, i * 50)) }); }
  }

  const teardown = () => {
    if (io) io.disconnect();
    marked.forEach((e) => { e.classList.remove('rv', 'rv--sm', 'rv--fade', 'rv-check', 'is-in'); e.style.removeProperty('--rv-d'); });
    marked.length = 0;
  };

  try {
    io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const u = units.find((x) => x.el === en.target);
        if (u) u.targets.forEach((t) => t.classList.add('is-in'));
        io.unobserve(en.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0 });
    units.forEach((u) => io.observe(u.el));
  } catch (err) {
    teardown();
    return;
  }

  /* If the user turns reduced motion on while the page is open, show everything at once and stop */
  reduced.addEventListener('change', (e) => { if (e.matches && !root.classList.contains('motion-forced')) teardown(); });
})();
