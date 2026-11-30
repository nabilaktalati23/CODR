/* CODR landing — page transitions (index ⇄ login): "Grid Wave". Classic script, loaded after i18n.js (both deferred).
   Leave: a plain same-origin link to ANOTHER page is intercepted. The click point (or, for keyboard use, the centre of the focused link)
   is stored as viewport percentages (one-shot sessionStorage "x,y"). A <canvas> paints a wave of Petrol squares on the 32px page grid
   starting at that point (leading squares glow Orange); html.is-leaving makes the old page recede; when everything is covered
   html.is-covered assembles the logo mark, and after a short beat the browser navigates.
   Enter: the inline <head> script turns the flag into html.pt-hold (+ --pt-x/--pt-y), so the new page is born covered (CSS). Once strings and
   fonts are ready (2s cap) a full-cover frame is painted, html.pt-in swaps the CSS cover for the canvas, the mark falls apart and the squares
   shrink away from the SAME point. Then pt-in is dropped.
   Never intercepts: modifier/middle clicks, target/download links, hash-only links, same-page links. Does nothing without html.motion
   (reduced motion → instant navigation). If <canvas> is unavailable the cover simply appears/disappears. Timers guard every step so a hidden
   tab (paused requestAnimationFrame) can never trap the visitor. Returning through the back/forward cache clears the leaving state. */
(() => {
  'use strict';

  const root = document.documentElement;
  const KEY = 'codr.pt';
  const CELL = 32;            // = --grid-size in tokens.css: squares line up with the grid-paper backdrop
  const SPREAD = 420;         // ms between the first and the last square starting (farthest corner)
  const DUR = 300;            // ms one square takes to grow / shrink
  const TOTAL = SPREAD + DUR; // wave length: 720ms
  const MARK_BEAT = 460;      // ms the assembled logo mark is shown before navigating (its pop-in takes 440ms)
  const REVEAL_DELAY = 160;   // ms after release before the squares start to shrink (the mark falls apart first)
  const PETROL = [14, 59, 63];
  const ORANGE = [255, 106, 19];
  let leaving = false;

  const now = () => performance.now();
  const clearFlag = () => { try { sessionStorage.removeItem(KEY); } catch { /* storage blocked: transitions simply do not hand over */ } };
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);     // in-out cubic, same feel as --pt-ease
  const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',') + ')';
  const STEPS = 24;
  const palette = (from, to, a, b) => Array.from({ length: STEPS + 1 }, (_, i) => mix(from, to, smooth(a, b, i / STEPS)));
  const COVER = palette(ORANGE, PETROL, 0.2, 0.85);    // growing squares: Orange at the front, Petrol behind
  const REVEAL = palette(PETROL, ORANGE, 0.1, 0.6);    // shrinking squares: Petrol, turning Orange as they vanish

  /* ---- Canvas wave ---- */
  const makeCanvas = () => {
    const curtain = document.querySelector('.pt-curtain');
    if (!curtain) return null;
    const canvas = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    curtain.insertBefore(canvas, curtain.firstChild);
    return { canvas, ctx, w, h };
  };

  const paint = (c, dir, t, ox, oy) => {
    const { ctx, w, h } = c;
    const dmax = Math.max(Math.hypot(ox, oy), Math.hypot(w - ox, oy), Math.hypot(ox, h - oy), Math.hypot(w - ox, h - oy)) || 1;
    ctx.clearRect(0, 0, w, h);
    const cols = Math.ceil(w / CELL);
    const rows = Math.ceil(h / CELL);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const cx = gx * CELL + CELL / 2;
        const cy = gy * CELL + CELL / 2;
        const prog = clamp01((t - (Math.hypot(cx - ox, cy - oy) / dmax) * SPREAD) / DUR);
        const e = ease(prog);
        const p = dir === 'cover' ? e : 1 - e;
        if (p <= 0.002) continue;
        const size = p >= 0.999 ? CELL + 1 : CELL * p;          // +1px at full size: no hairline seams between squares
        ctx.fillStyle = (dir === 'cover' ? COVER : REVEAL)[Math.round(prog * STEPS)];
        ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
      }
    }
  };

  const wave = (c, dir, ox, oy) => new Promise((resolve) => {
    const start = now();
    const frame = () => {
      const t = now() - start;
      paint(c, dir, Math.min(t, TOTAL), ox, oy);
      if (t >= TOTAL) resolve(); else requestAnimationFrame(frame);
    };
    frame();
  });

  const originPx = () => {
    const pct = (name, fallback) => { const v = parseFloat(root.style.getPropertyValue(name)); return Number.isFinite(v) ? v : fallback; };
    return [(pct('--pt-x', 50) / 100) * window.innerWidth, (pct('--pt-y', 50) / 100) * window.innerHeight];
  };

  /* ---- Enter ---- */
  if (root.classList.contains('pt-hold')) {
    const i18n = window.CODRi18n;
    const ready = Promise.all([i18n ? i18n.ready : null, document.fonts ? document.fonts.ready : null]);
    const cap = new Promise((resolve) => setTimeout(resolve, 2000));
    Promise.race([ready, cap]).catch(() => {}).then(() => {
      const [ox, oy] = originPx();
      const c = makeCanvas();
      if (c) paint(c, 'cover', TOTAL, ox, oy);          // full cover on the canvas BEFORE the CSS cover is removed: no flash
      root.classList.remove('pt-hold');
      root.classList.add('pt-in');
      let finished = false;
      /* Drop pt-in once the entrance has played: its fill-mode would otherwise beat the transition of the NEXT leave
         (animations outrank transitions), so the round trip index → login → index would show no wave. */
      const settle = () => {
        if (finished) return;
        finished = true;
        if (c) c.canvas.remove();
        root.classList.remove('pt-in');
      };
      setTimeout(settle, 4500);
      if (!c) { setTimeout(settle, 1400); return; }
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      wait(REVEAL_DELAY).then(() => wave(c, 'reveal', ox, oy)).then(() => wait(1300 - REVEAL_DELAY - TOTAL > 0 ? 1300 - REVEAL_DELAY - TOTAL : 0)).then(settle);
    });
  }

  /* ---- Leave ---- */
  const origin = (e, a) => {
    let x = e.clientX;
    let y = e.clientY;
    if (e.detail === 0 || (!x && !y)) {            // keyboard activation: start from the centre of the link
      const r = a.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    }
    const pct = (v, size) => Math.min(100, Math.max(0, Math.round((v / size) * 1000) / 10));
    return [pct(x, window.innerWidth), pct(y, window.innerHeight)];
  };

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (leaving || !root.classList.contains('motion')) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search) return;   // same page: hash jump etc.
    e.preventDefault();
    leaving = true;
    const [x, y] = origin(e, a);
    root.style.setProperty('--pt-x', x + '%');
    root.style.setProperty('--pt-y', y + '%');
    try { sessionStorage.setItem(KEY, x + ',' + y); } catch { /* see clearFlag */ }
    root.classList.add('is-leaving');

    let navigated = false;
    const go = () => { if (navigated) return; navigated = true; location.assign(url.href); };
    setTimeout(go, TOTAL + MARK_BEAT + 2500);          // guard: a hidden tab pauses requestAnimationFrame
    const c = makeCanvas();
    if (!c) { setTimeout(go, 400); return; }
    const [ox, oy] = originPx();
    wave(c, 'cover', ox, oy).then(() => {
      root.classList.add('is-covered');
      setTimeout(go, MARK_BEAT);
    }).catch(go);
  });

  /* Back/forward cache restores the page exactly as it was left: undo the leaving state */
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    leaving = false;
    root.classList.remove('is-leaving', 'is-covered');
    document.querySelectorAll('.pt-curtain canvas').forEach((c) => c.remove());
    clearFlag();
  });
})();
