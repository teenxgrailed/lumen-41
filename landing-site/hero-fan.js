/* hero-fan.js — the home hero's motion and the section rail. No libraries, no requests.
   One rAF loop (only while the hero is on screen) writes CSS variables; the CSS animates transform/opacity.
   Reduced motion: no loop at all, the static fan stays. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const hero = $(".hf");
  if (!hero) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const phoneMQ = matchMedia("(max-width: 700px)");
  const fineMQ = matchMedia("(hover: hover) and (pointer: fine)");
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const ease = (q) => q * q * q * (q * (q * 6 - 15) + 10);

  /* ── Rail: one tick per section, the active one shows its label ─────────── */
  (() => {
    const items = [["top", "Top"], ["one-place", "One place"], ["more-needt", "Plugin and Budget"], ["features", "Features"], ["tour", "Tour"], ["details", "Details"],
      ["integrations", "Integrations"], ["devices", "Devices"], ["agents-flow", "Agents"], ["agents-map", "Agent map"], ["start", "Start free"]]
      .map(([id, label]) => ({ id, label, el: document.getElementById(id) })).filter((x) => x.el);
    if (items.length < 3 || !("IntersectionObserver" in window)) return;
    const nav = document.createElement("nav");
    nav.className = "hf-rail"; nav.setAttribute("aria-label", "Page sections");
    items.forEach((x) => {
      const a = document.createElement("a"); a.href = "#" + x.id; a.dataset.id = x.id; a.setAttribute("aria-label", x.label);
      const s = document.createElement("span"); s.textContent = x.label; a.appendChild(s); nav.appendChild(a); x.a = a;
    });
    document.body.appendChild(nav);
    nav.addEventListener("click", (e) => {
      const a = e.target.closest("a"); if (!a) return;
      e.preventDefault(); const t = document.getElementById(a.dataset.id); if (!t) return;
      scrollTo({ top: a.dataset.id === "top" ? 0 : t.getBoundingClientRect().top + scrollY - (a.dataset.id === "tour" ? 0 : 90), behavior: calm ? "auto" : "smooth" });
    });
    const ratio = new Map();
    const pick = () => { let best = null; items.forEach((x) => { if (ratio.get(x.el)) best = x; }); items.forEach((x) => x.a.classList.toggle("on", x === best)); };
    const band = new IntersectionObserver((es) => { es.forEach((e) => ratio.set(e.target, e.isIntersecting)); pick(); }, { rootMargin: "-46% 0px -53% 0px" });
    items.forEach((x) => band.observe(x.el));
    new IntersectionObserver((es) => nav.classList.toggle("on", es[0].intersectionRatio < .3), { threshold: [0, .15, .3, .6] }).observe(hero);
  })();

  /* ── Depth: stack copies of each toy's silhouette behind its face ───────── */
  const toys = $$(".toy", hero);
  if (!calm) toys.forEach((t) => {
    const body = $(".body", t); if (!body) return;
    for (let k = 1; k <= 10; k++) { const c = body.cloneNode(true); c.className = "ly ex"; c.style.setProperty("--k", k); c.setAttribute("aria-hidden", "true"); body.parentNode.insertBefore(c, body); }
  });

  /* ── Squish: a click presses the toy ───────────────────────────────────── */
  const squish = (toy) => { if (!toy) return; toy.classList.remove("squish"); void toy.offsetWidth; toy.classList.add("squish"); };
  toys.forEach((t) => t.addEventListener("animationend", (e) => { if (e.animationName === "hfSquish") t.classList.remove("squish"); }));
  $$(".card", hero).forEach((c) => c.addEventListener("click", () => { if (!calm) squish($(".toy", c)); }));

  if (calm) return;

  /* ── The loop ──────────────────────────────────────────────────────────── */
  const stage = $("#hf-stage"), curBox = $("#hf-cursors");
  const cards = $$(".card", hero).map((el, i) => {
    const slot = el.parentNode, toy = $(".toy", el);
    return { el, slot, toy, i, ang: parseFloat(getComputedStyle(slot).getPropertyValue("--r")) || 0, hover: false,
      rx: 0, ry: 0, lift: 0, rz: 0, px: 0, py: 0, gx: 0, gy: 0, nudge: -1, nudgeDir: 1, wx: 0, wy: 0, wt: 0, w: { rx: 0, ry: 0, lift: 0, rz: 0, px: 0, py: 0, gx: 0, gy: 0 } };
  });
  let mx = innerWidth / 2, my = innerHeight / 2, lastMove = -1e9, seen = false;
  addEventListener("pointermove", (e) => { mx = e.clientX; my = e.clientY; lastMove = performance.now(); seen = true; }, { passive: true });
  cards.forEach((c) => {
    c.el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") c.hover = true; });
    c.el.addEventListener("pointerleave", () => { c.hover = false; });
  });

  /* the cursors: Claude, Codex, Grok wander over the fan and now and then nudge or poke a card */
  const curs = $$(".cur", curBox).map((el, i) => ({ el, i, x: 0, y: 0, sx: 0, sy: 0, tx: 0, ty: 0, cx: 0, cy: 0, t0: 0, dur: 1, state: "wait", until: 0, card: -1, act: "", acted: false, press: 0 }));
  let stageRect = null;
  const measure = () => { stageRect = stage.getBoundingClientRect(); };
  addEventListener("resize", measure);
  const taken = () => new Set(curs.filter((c) => c.card >= 0 && c.state !== "wait").map((c) => c.card));
  const aim = (c, now) => {
    const free = cards.filter((k) => !taken().has(k.i) && k.i !== c.last);
    const k = free[Math.floor(Math.random() * free.length)] || cards[Math.floor(Math.random() * cards.length)];
    const r = k.el.getBoundingClientRect(), sr = stageRect;
    const top = Math.max(r.top, sr.top + 8), bottom = Math.min(r.bottom, sr.bottom - 26);
    c.card = k.i; c.last = k.i;
    c.sx = c.x; c.sy = c.y;
    c.tx = clamp(r.left + r.width * rnd(.3, .7) - sr.left, 20, sr.width - 90);
    c.ty = clamp(top + (bottom - top) * rnd(.25, .7) - sr.top, 14, sr.height - 40);
    const len = Math.hypot(c.tx - c.sx, c.ty - c.sy) || 1, bow = Math.min(len * .22, 90) * (Math.random() < .5 ? -1 : 1);
    c.cx = (c.sx + c.tx) / 2 - (c.ty - c.sy) / len * bow; c.cy = (c.sy + c.ty) / 2 + (c.tx - c.sx) / len * bow;
    c.t0 = now; c.dur = 900 + len * 1.1 + rnd(0, 500); c.state = "move"; c.acted = false; c.act = Math.random() < .58 ? "nudge" : "poke";
  };
  let dealt = 0;
  const startCursors = (now) => {
    if (!stageRect) measure();
    curs.forEach((c, i) => {
      c.x = stageRect.width * (i === 1 ? .5 : i === 0 ? .16 : .84); c.y = stageRect.height + 30;
      c.state = "wait"; c.until = now + 300 + i * 650; c.el.classList.add("on");
    });
  };

  let rafId = 0, last = 0, onScreen = true;
  const gaze = (c, now, cxp, cyp, out) => {
    /* the toy looks at the pointer; with no pointer it follows the nearest cursor, or wanders */
    let ax, ay;
    if (seen && now - lastMove < 3500 && fineMQ.matches) { ax = mx; ay = my; }
    else if (curs.length && stageRect && !phoneMQ.matches) {
      let best = 1e9; ax = cxp; ay = cyp;
      curs.forEach((q) => { if (!q.el.classList.contains("on")) return; const qx = stageRect.left + q.x, qy = stageRect.top + q.y, d = Math.hypot(qx - cxp, qy - cyp); if (d < best) { best = d; ax = qx; ay = qy; } });
    } else {
      if (now > c.wt) { c.wt = now + rnd(1400, 3400); const a = rnd(0, 6.28), m = Math.random() < .3 ? 0 : rnd(120, 320); c.wx = Math.cos(a) * m; c.wy = Math.sin(a) * m; }
      ax = cxp + c.wx; ay = cyp + c.wy;
    }
    const a = -c.ang * Math.PI / 180, dx = ax - cxp, dy = ay - cyp;
    out.x = dx * Math.cos(a) - dy * Math.sin(a); out.y = dx * Math.sin(a) + dy * Math.cos(a);
  };
  const v = { x: 0, y: 0 };
  const set = (c, key, val, unit, el) => { const p = c.w; if (Math.abs(p[key] - val) > .004) { p[key] = val; el.style.setProperty("--" + key, unit ? val.toFixed(3) + unit : val.toFixed(3)); } };

  const frame = (now) => {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    const k = 1 - Math.exp(-dt * 11), kEye = 1 - Math.exp(-dt * 16);
    const phone = phoneMQ.matches, fine = fineMQ.matches && !phone;
    measure();
    /* reads */
    const rects = cards.map((c) => c.el.getBoundingClientRect());
    const trects = cards.map((c) => c.toy.getBoundingClientRect());
    const active = fine && seen && now - lastMove < 4000;
    const gx = active ? clamp((mx / innerWidth - .5) * 2, -1, 1) : 0, gy = active ? clamp((my / innerHeight - .5) * 2, -1, 1) : 0;
    /* compute + writes */
    cards.forEach((c, n) => {
      const r = rects[n]; let trx, tr, tl = 0, tpx = 0, tpy = 0;
      if (phone) { trx = 0; tr = 0; }
      else if (c.hover) {
        tpx = clamp((mx - (r.left + r.width / 2)) / (r.width / 2), -1, 1); tpy = clamp((my - (r.top + r.height / 2)) / (r.height / 2), -1, 1);
        trx = -tpy * 11; tr = tpx * 13; tl = 1;
      } else { trx = -gy * 3.2; tr = gx * 4.2; }
      let rz = 0;
      if (c.nudge >= 0) { const q = (now - c.nudge) / 950; if (q >= 1) c.nudge = -1; else { const s = Math.sin(Math.PI * q); tl = Math.max(tl, .85 * s); rz = c.nudgeDir * 2.4 * s; } }
      c.rx += (trx - c.rx) * k; c.ry += (tr - c.ry) * k; c.lift += (tl - c.lift) * k; c.rz += (rz - c.rz) * k; c.px += (tpx - c.px) * k; c.py += (tpy - c.py) * k;
      set(c, "rx", c.rx, "deg", c.el); set(c, "ry", c.ry, "deg", c.el); set(c, "lift", c.lift, "", c.el); set(c, "rz", c.rz, "deg", c.el);
      set(c, "px", c.px, "", c.el); set(c, "py", c.py, "", c.el);
      c.slot.classList.toggle("is-up", c.lift > .06);
      const t = trects[n], tw = c.toy.offsetWidth || 160, travel = tw * .036;
      gaze(c, now, t.left + t.width / 2, t.top + t.height / 2, v);
      const d = Math.hypot(v.x, v.y) || 1, s = Math.min(1, d / 230);
      c.gx += (v.x / d * s * travel - c.gx) * kEye; c.gy += (v.y / d * s * travel - c.gy) * kEye;
      set(c, "gx", c.gx, "", c.toy); set(c, "gy", c.gy, "", c.toy);
    });
    /* cursors */
    if (!phone && curs.length && stageRect) {
      if (!dealt) dealt = now;
      if (now - dealt > 1700 && curs[0].state === "wait" && !curs[0].started) { curs.forEach((c) => (c.started = true)); startCursors(now); }
      curs.forEach((c) => {
        if (!c.started) return;
        if (c.state === "wait") { if (now >= c.until) aim(c, now); }
        else if (c.state === "move") {
          const q = clamp((now - c.t0) / c.dur, 0, 1), e = ease(q), u = 1 - e;
          c.x = u * u * c.sx + 2 * u * e * c.cx + e * e * c.tx; c.y = u * u * c.sy + 2 * u * e * c.cy + e * e * c.ty;
          if (q >= 1) { c.state = "act"; c.until = now + 520; c.el.classList.add("press"); }
        } else if (c.state === "act") {
          if (!c.acted && now > c.until - 380) {
            c.acted = true; const k2 = cards[c.card];
            if (c.act === "nudge") { k2.nudge = now; k2.nudgeDir = Math.random() < .5 ? -1 : 1; } else squish(k2.toy);
          }
          if (now >= c.until) { c.el.classList.remove("press"); c.state = "wait"; c.until = now + rnd(500, 1700); }
        }
        const wob = now / 1000 + c.i * 2;
        c.el.style.transform = `translate3d(${(c.x + Math.sin(wob * 1.7) * 1.6).toFixed(1)}px, ${(c.y + Math.cos(wob * 1.3) * 1.6).toFixed(1)}px, 0)`;
      });
    }
  };
  const run = () => { if (!rafId && onScreen && !document.hidden) { last = performance.now(); rafId = requestAnimationFrame(frame); } };
  const stop = () => { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } };
  new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; onScreen ? run() : stop(); }).observe(hero);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : run()));
  run();
})();
