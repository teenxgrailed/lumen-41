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

  /* ── Rail: a fast section switcher. Every section's name is always visible, the current one is filled and bold ── */
  (() => {
    const items = [["top", "Top"], ["one-place", "One place"], ["more-needt", "More tools"], ["features", "Features"], ["tour", "Tour"], ["details", "Details"],
      ["integrations", "Integrations"], ["devices", "Devices"], ["agents-flow", "Agents"], ["agents-map", "Agent map"], ["start", "Start"]]
      .map(([id, label]) => ({ id, label, el: document.getElementById(id) })).filter((x) => x.el);
    if (items.length < 3 || !("IntersectionObserver" in window)) return;
    const nav = document.createElement("nav");
    nav.className = "hf-rail"; nav.setAttribute("aria-label", "Page sections");
    items.forEach((x) => {
      const a = document.createElement("a"); a.href = "#" + x.id; a.dataset.id = x.id;
      const s = document.createElement("span"); s.textContent = x.label; s.dataset.t = x.label;
      const m = document.createElement("i"); m.setAttribute("aria-hidden", "true");
      a.append(s, m); nav.appendChild(a); x.a = a;
    });
    document.body.appendChild(nav); document.body.classList.add("has-rail");
    /* a short, eased scroll (about 350 ms) instead of the browser's long smooth scroll; instant under reduced motion */
    let sid = 0;
    const glide = (to) => {
      cancelAnimationFrame(sid);
      const from = scrollY, d = to - from;
      if (calm || Math.abs(d) < 4) { scrollTo(0, to); return; }
      const t0 = performance.now(), T = clamp(Math.abs(d) / 12, 220, 380), stop = () => cancelAnimationFrame(sid);
      addEventListener("wheel", stop, { once: true, passive: true }); addEventListener("touchstart", stop, { once: true, passive: true });
      const step = (now) => { const q = clamp((now - t0) / T, 0, 1); scrollTo(0, from + d * (1 - Math.pow(1 - q, 3))); if (q < 1) sid = requestAnimationFrame(step); };
      sid = requestAnimationFrame(step);
    };
    const mark = (cur) => items.forEach((x) => { const on = x === cur; x.a.classList.toggle("on", on); if (on) x.a.setAttribute("aria-current", "location"); else x.a.removeAttribute("aria-current"); });
    nav.addEventListener("click", (e) => {
      const a = e.target.closest("a"); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      e.preventDefault(); const t = document.getElementById(a.dataset.id); if (!t) return;
      mark(items.find((x) => x.a === a));
      glide(a.dataset.id === "top" ? 0 : t.getBoundingClientRect().top + scrollY - (a.dataset.id === "tour" ? 0 : 90));
    });
    const live = new Map();
    const pick = () => { let best = null; items.forEach((x) => { if (live.get(x.el)) best = x; }); if (best) mark(best); };
    const band = new IntersectionObserver((es) => { es.forEach((e) => live.set(e.target, e.isIntersecting)); pick(); }, { rootMargin: "-46% 0px -53% 0px" });
    items.forEach((x) => band.observe(x.el));
    new IntersectionObserver((es) => nav.classList.toggle("on", es[0].intersectionRatio < .3), { threshold: [0, .15, .3, .6] }).observe(hero);
  })();

  /* ── Squish: a click presses the character ─────────────────────────────── */
  const toys = $$(".asset", hero);
  const squish = (toy) => { if (!toy) return; toy.classList.remove("squish"); void toy.offsetWidth; toy.classList.add("squish"); };
  toys.forEach((t) => t.addEventListener("animationend", (e) => { if (e.animationName === "hfSquish") t.classList.remove("squish"); }));
  $$(".hcard", hero).forEach((c) => c.addEventListener("click", () => { if (!calm) squish($(".asset", c)); }));

  if (calm) return;

  /* ── The loop ──────────────────────────────────────────────────────────── */
  const stage = $("#hf-stage"), curBox = $("#hf-cursors");
  const cards = $$(".hcard", hero).map((el, i) => {
    const slot = el.parentNode, toy = $(".asset", el), eyes = $$(".eye", toy);
    /* where the two pupils are, as a fraction of the image box (read from the markup), and where they rest */
    const em = eyes.length ? { x: eyes.reduce((a, e) => a + parseFloat(e.style.getPropertyValue("--ex")), 0) / eyes.length / 100, y: eyes.reduce((a, e) => a + parseFloat(e.style.getPropertyValue("--ey")), 0) / eyes.length / 100 } : null;
    const rest = { x: parseFloat(getComputedStyle(toy).getPropertyValue("--gx")) || 0, y: parseFloat(getComputedStyle(toy).getPropertyValue("--gy")) || 0 };
    return { el, slot, toy, i, em, rest, gx: rest.x, gy: rest.y, nb: 0, bt: -1, ang: parseFloat(getComputedStyle(slot).getPropertyValue("--r")) || 0, hover: false, hw: 1,
      rx: 0, ry: 0, lift: 0, rz: 0, px: 0, py: 0, nudge: -1, nudgeDir: 1, wx: 0, wy: 0, wt: 0, wa: 0, wv: 0, sa: 0, sv: 0, w: { rx: 0, ry: 0, lift: 0, rz: 0, px: 0, py: 0, wz: 0, wy: 0, wx: 0, wl: 0, sw: 0, gx: rest.x, gy: rest.y, bl: 1 } };
  });
  const floats = $$(".fl", hero).map((el) => ({ el, plane: el.classList.contains("fl-plane"), wa: 0, wv: 0, fly: null, back: 0, w: { wx: 0, wz: 0, fx: 0, fy: 0, fr: 0, fo: 1, fs: 1 } }));
  const plane = floats.find((f) => f.plane); let lastFlight = -1e9;
  let mx = innerWidth / 2, my = innerHeight / 2, lastMove = -1e9, seen = false;
  let pgX = 0, pgT = 0, pgCool = 0;
  addEventListener("pointermove", (e) => {
    const t = performance.now(), dtp = t - pgT, vx = dtp > 0 && dtp < 220 ? (e.clientX - pgX) / dtp * 1000 : 0;
    pgX = e.clientX; pgT = t; mx = e.clientX; my = e.clientY; lastMove = t; seen = true;
    /* a fast sweep of the pointer across the fan blows a small gust of its own */
    if (Math.abs(vx) > 1800 && t > pgCool && fineMQ.matches && stageRect && my > stageRect.top && my < stageRect.bottom) {
      pgCool = t + 1500; launch(t, vx > 0 ? 1 : -1, mx - Math.sign(vx) * 50, .5, 760, false);
    }
  }, { passive: true });
  cards.forEach((c) => {
    c.el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") c.hover = true; });
    c.el.addEventListener("pointerleave", () => { c.hover = false; });
  });

  /* the cursors: Claude, Codex, Grok wander over the fan and now and then nudge or poke a card */
  const curs = $$(".cur", curBox).map((el, i) => ({ el, i, x: 0, y: 0, sx: 0, sy: 0, tx: 0, ty: 0, cx: 0, cy: 0, t0: 0, dur: 1, state: "wait", until: 0, card: -1, act: "", acted: false, press: 0, wa: 0, wv: 0 }));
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

  /* ── Wind ────────────────────────────────────────────────────────────────
     A gust is a front that travels across the stage. Each card, toy and cursor feels it when the front
     reaches its x: a short push (a sin-squared pulse) into a damped spring, so it leans, overshoots a little
     and settles. Flutter rides on the pulse. Paper bits and swish marks are blown along with the front. */
  const GUST = 1.0;
  let gusts = [];
  const wnd = { f: 0, env: 0, fl: 0 };
  const windAt = (x, now) => {
    let f = 0, env = 0, fl = 0;
    for (const g of gusts) {
      const tau = (now - g.t0) / 1000 - Math.abs(x - g.x0) / g.speed;
      if (tau < 0 || tau > GUST) continue;
      const p = Math.sin(Math.PI * tau / GUST) ** 2 * g.str;
      f += g.dir * p; env += p; fl += p * Math.sin(tau * 26);
    }
    wnd.f = f; wnd.env = Math.min(1, env); wnd.fl = fl; return wnd;
  };
  const fxBox = document.createElement("div"); fxBox.className = "hf-bits"; fxBox.setAttribute("aria-hidden", "true");
  const BITS = ["note", "page", "receipt", "note2", "page", "receipt"];
  const bits = [], streaks = [];
  if (!phoneMQ.matches) {
    BITS.forEach((k, i) => { const el = document.createElement("i"); el.className = "bit b-" + k; if (k === "page") el.dataset.n = [14, 9][i % 2]; fxBox.appendChild(el); bits.push({ el, on: false }); });
    for (let i = 0; i < 4; i++) {
      const el = document.createElement("i"); el.className = "swish";
      el.innerHTML = '<svg width="240" height="34" viewBox="0 0 240 34" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M2 20 H' + (150 + i * 16) + ' q26 0 26 -9 q0 -8 -9 -7 q-7 1 -6 7"/></svg>';
      fxBox.appendChild(el); streaks.push({ el, on: false });
    }
    hero.insertBefore(fxBox, $(".hf-stage"));
  }
  const spawnFx = (now, g) => {
    const W = hero.clientWidth, H = hero.clientHeight;
    let n = 0;
    bits.forEach((b) => { if (b.on || n >= 3) return; n++;
      Object.assign(b, { on: true, g, dir: g.dir, t0: now + rnd(80, 1000), speed: g.speed * rnd(.8, 1.05), x0: g.dir > 0 ? -90 : W + 90, y0: H * rnd(.3, .62), amp: rnd(14, 34), rate: rnd(2.2, 3.6), ph: rnd(0, 6.28),
        rot0: rnd(-30, 30), spin: rnd(90, 230), fr: rnd(2.5, 4.5), sc: rnd(1.25, 1.65), W });
    });
    streaks.forEach((s, i) => { if (s.on) return;
      Object.assign(s, { on: true, g, dir: g.dir, y: H * (.14 + i * .14 + rnd(0, .06)), lead: rnd(-40, 90), len: 240, sc: rnd(.75, 1.15), t0: now + rnd(0, 260), W });
    });
  };
  const updateFx = (now) => {
    bits.forEach((b) => { if (!b.on) return;
      const q = (now - b.t0) / 1000; if (q < 0) return;
      const x = b.x0 + b.dir * b.speed * q, life = (b.W + 180) / b.speed;
      if (q > life) { b.on = false; b.el.style.opacity = 0; return; }
      const y = b.y0 + Math.sin(q * b.rate + b.ph) * b.amp + q * 10, op = Math.min(1, q / .3, (life - q) / .5);
      b.el.style.opacity = op.toFixed(2);
      b.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${(b.rot0 + b.dir * q * b.spin).toFixed(1)}deg) perspective(500px) rotateY(${(Math.sin(q * b.fr + b.ph) * 68).toFixed(1)}deg) scale(${b.sc})`;
    });
    streaks.forEach((s) => { if (!s.on) return;
      const q = (now - s.t0) / 1000; if (q < 0) return;
      const front = s.g.dir > 0 ? s.g.x0 + s.g.speed * q * 1.08 : s.g.x0 - s.g.speed * q * 1.08, W = s.W, edge = s.g.dir > 0 ? front : W - front;
      if (front < -400 || front > W + 400 || q > 6) { s.on = false; s.el.style.opacity = 0; return; }
      const x = (s.g.dir > 0 ? front - s.len * s.sc : front) + s.lead * s.g.dir;
      const mid = Math.abs((s.g.dir > 0 ? front - s.len * s.sc / 2 : front + s.len * s.sc / 2) - W / 2), col = clamp((mid - 300) / 220, .1, 1);
      s.el.style.opacity = (clamp(Math.min(edge + 120, W + 120 - edge) / 260, 0, 1) * .55 * col).toFixed(2);
      s.el.style.transform = `translate3d(${x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) scale(${s.g.dir * s.sc}, ${s.sc})`;
    });
  };
  /* sx0: where the front starts in viewport px. Natural gusts start off the stage on one side. */
  function launch(now, dir, x0, str, speed, fx) {
    const g = { t0: now, dir, x0, str: str * (phoneMQ.matches ? .6 : 1), speed, life: ((stageRect ? stageRect.width : 1200) + 600) / speed * 1000 + GUST * 1000 + 600 };
    gusts.push(g); if (gusts.length > 4) gusts.shift();
    if (fx && !phoneMQ.matches && bits.length) spawnFx(now, g);
    if (dir > 0 && plane && !plane.fly && !plane.back && !phoneMQ.matches && stageRect && now - lastFlight > 9000 && (fx ? (gustN <= 1 || Math.random() < .4) : Math.random() < .3)) {
      const r = plane.el.getBoundingClientRect(), D = stageRect.right - r.left + 160, T = clamp(D / (speed * 1.25), 1.5, 2.8);
      plane.fly = { t0: now + Math.max(0, (r.left - x0) / speed * 1000 - 120), T, D }; plane.el.classList.add("fly"); lastFlight = now;
    }
  }
  /* the paper plane is the wind's natural object: on a strong gust it lets go and flies across the stage, then comes back */
  const flyPlane = (f, now, r) => {
    if (f.fly && now >= f.fly.t0) {
      const q = (now - f.fly.t0) / 1000, p = q / f.fly.T;
      if (p >= 1) { f.fly = null; f.back = now + 1300; f.el.classList.remove("fly"); set(f, "fx", 0, "", f.el); set(f, "fy", 0, "", f.el); set(f, "fr", 0, "", f.el); set(f, "fo", 0, "", f.el); }
      else {
        const e = Math.pow(p, 1.55);
        set(f, "fx", f.fly.D * e, "", f.el); set(f, "fy", -Math.sin(Math.PI * Math.min(1, p * 1.15)) * 64 - p * 30 + Math.sin(q * 5.5) * 7, "", f.el);
        set(f, "fr", 7 + Math.sin(q * 4.4) * 9, "", f.el); set(f, "fo", clamp((1 - p) / .22, 0, 1), "", f.el); set(f, "fs", 1 + Math.sin(Math.PI * p) * .1, "", f.el);
      }
    } else if (!f.fly && f.back) {
      const q = (now - f.back) / 700;
      if (q < 0) return;
      if (q >= 1) { f.back = 0; set(f, "fo", 1, "", f.el); set(f, "fs", 1, "", f.el); }
      else { set(f, "fo", q, "", f.el); set(f, "fs", .8 + .2 * q, "", f.el); }
    }
  };
  let born = 0, nextGust = 0, gustN = 0;
  let dealt = 0;
  const startCursors = (now) => {
    if (!stageRect) measure();
    curs.forEach((c, i) => {
      c.x = stageRect.width * (i === 1 ? .5 : i === 0 ? .16 : .84); c.y = stageRect.height + 30;
      c.state = "wait"; c.until = now + 300 + i * 650; c.el.classList.add("on");
    });
  };

  let rafId = 0, last = 0, onScreen = true;
  const set = (c, key, val, unit, el) => { const p = c.w; if (Math.abs(p[key] - val) > .004) { p[key] = val; el.style.setProperty("--" + key, unit ? val.toFixed(3) + unit : val.toFixed(3)); } };

  const frame = (now) => {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    const k = 1 - Math.exp(-dt * 11);
    const phone = phoneMQ.matches, fine = fineMQ.matches && !phone;
    measure();
    /* wind: schedule a gust every few seconds, drop the ones that have passed */
    if (!born) { born = now; nextGust = now + 3300; }
    if (now > nextGust && stageRect.width) {
      const dir = gustN++ === 0 || Math.random() < .5 ? 1 : -1, sp = clamp(stageRect.width * .62, 380, 1000);
      launch(now, dir, dir > 0 ? stageRect.left - 160 : stageRect.right + 160, rnd(.85, 1.1), sp, true);
      nextGust = now + rnd(5400, 8200);
    }
    if (gusts.length) gusts = gusts.filter((g) => now - g.t0 < g.life);
    const hs = dt > .028 ? 2 : 1, hd = dt / hs;
    /* reads */
    const rects = cards.map((c) => c.el.getBoundingClientRect()), trects = cards.map((c) => c.toy.getBoundingClientRect());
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
      /* wind: two springs per card, a stiff one for the lean and a loose one for the part that sways */
      const wd = windAt(r.left + r.width / 2, now), F = wd.f * 520 * (phone ? .6 : 1), fl = wd.fl;
      for (let h = 0; h < hs; h++) {
        c.wv += (F - 95 * c.wa - 5.2 * c.wv) * hd; c.wa = clamp(c.wa + c.wv * hd, -10, 10);
        c.sv += (F * 1.8 - 60 * c.sa - 2.2 * c.sv) * hd; c.sa = clamp(c.sa + c.sv * hd, -34, 34);
      }
      /* a hovered card behaves exactly as in the first prototype: the gust does not move it while the pointer is on it */
      c.hw += ((c.hover ? 0 : 1) - c.hw) * k;
      if (!phone) {
        set(c, "wz", (c.wa + fl * 1.6) * c.hw, "deg", c.el); set(c, "wy", (c.wa * .8 + fl * 6) * c.hw, "deg", c.el);
        set(c, "wx", c.wa * 1.3 * c.hw, "", c.el); set(c, "wl", c.wa / 10 * c.hw, "", c.el);
      }
      set(c, "sw", c.sa * c.hw, "", c.toy);
      /* eyes: look at the pointer, rest toward the middle card, glance the way a gust is going; blink now and then */
      if (c.em) {
        const tr = trects[n]; let tgx = c.rest.x, tgy = c.rest.y;
        if (active) {
          const dx = mx - (tr.left + tr.width * c.em.x), dy = my - (tr.top + tr.height * c.em.y), d = Math.hypot(dx, dy) || 1, m = clamp(d / 230, 0, 1);
          tgx = dx / d * m; tgy = dy / d * m;
        }
        if (wd.env > .1) { const q = clamp(wd.env * 1.5, 0, 1); tgx += (Math.sign(wd.f) * .95 - tgx) * q; tgy += (-.12 - tgy) * q; }
        const ke = 1 - Math.exp(-dt * 9);
        c.gx += (tgx - c.gx) * ke; c.gy += (tgy - c.gy) * ke;
        set(c, "gx", c.gx, "", c.toy); set(c, "gy", c.gy, "", c.toy);
        if (!c.nb) c.nb = now + rnd(1200, 4200) + c.i * 400;
        let bl = 1;
        if (c.bt >= 0) { const q = (now - c.bt) / 170; if (q >= 1) { c.bt = -1; c.nb = now + (Math.random() < .2 ? 240 : rnd(2600, 6200)); } else bl = 1 - .92 * Math.sin(Math.PI * q); }
        else if (now > c.nb) c.bt = now;
        set(c, "bl", bl, "", c.toy);
      }
    });
    /* the floating objects ride the gust: light, so they travel further than the cards */
    if (!phone) floats.forEach((f) => {
      const r = f.el.getBoundingClientRect(), wd = windAt(r.left + r.width / 2 - f.wa * 4, now), F = wd.f * 520;
      for (let h = 0; h < hs; h++) { f.wv += (F * 1.5 - 42 * f.wa - 3.6 * f.wv) * hd; f.wa = clamp(f.wa + f.wv * hd, -14, 14); }
      set(f, "wx", f.wa * 4, "", f.el); set(f, "wz", f.wa * .9, "", f.el);
      if (f.plane) flyPlane(f, now, r);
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
        const wob = now / 1000 + c.i * 2, cw = windAt(stageRect.left + c.x, now);
        c.wv += (cw.f * 1500 - 38 * c.wa - 5 * c.wv) * dt; c.wa += c.wv * dt;
        c.el.style.transform = `translate3d(${(c.x + c.wa + Math.sin(wob * 1.7) * 1.6).toFixed(1)}px, ${(c.y - Math.abs(c.wa) * .22 + Math.cos(wob * 1.3) * 1.6).toFixed(1)}px, 0)`;
      });
    }
    if (bits.length) updateFx(now);
  };
  const run = () => { if (!rafId && onScreen && !document.hidden) { last = performance.now(); rafId = requestAnimationFrame(frame); } };
  const stop = () => { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } };
  new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; hero.classList.toggle("is-off", !onScreen); onScreen ? run() : stop(); }).observe(hero);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : run()));
  run();
})();
