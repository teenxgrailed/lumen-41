/* /features/: behaviour of the sections that came from the home page.
   site.js runs the page shell (header, menus, sky, .rv reveal, floor word, events).
   app.js cannot run here: it repeats that shell (menus would open and close again
   on one click) and stops on home-only elements. These blocks are copied from app.js. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const glide = (top) => scrollTo({ top, behavior: calm ? "auto" : "smooth" });

  /* Split headlines into words */
  $$("[data-split]").forEach((el) => {
    let i = 0;
    const walk = (node) => [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((w) => {
          if (!w) return;
          if (/^\s+$/.test(w)) { frag.appendChild(document.createTextNode(w)); return; }
          const s = document.createElement("span"); s.className = "w"; s.style.setProperty("--i", i++); s.textContent = w; frag.appendChild(s);
        });
        n.replaceWith(frag);
      } else walk(n);
    });
    walk(el);
  });
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  $$(".split").forEach((el) => io.observe(el));

  /* Card spotlight + tilt */
  if (fine && !calm) $$("main .card").forEach((c) => {
    c.addEventListener("pointermove", (e) => {
      const r = c.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      c.style.setProperty("--mx", px * 100 + "%"); c.style.setProperty("--my", py * 100 + "%");
      if (c.classList.contains("tilt") && !c.querySelector(".grab")) c.style.transform = `perspective(900px) rotateX(${(.5 - py) * 4}deg) rotateY(${(px - .5) * 5}deg) translateY(-2px)`;
    });
    c.addEventListener("pointerleave", () => { c.style.transform = ""; });
  });

  /* ── Tour ──────────────────────────────────────────── */
  const tour = $("#tour"), items = $$(".rail-item"), shots = $$(".shot", $("#frame")), frame = $("#frame"), cap = $("#cap");
  const CAPS = [
    ["Home starts with one thing.", "Next up, what’s overdue, and the day as it really is."],
    ["Calendar holds tasks and events.", "One week, one grid — drag anything to a new time."],
    ["Docs sit next to the work.", "Plans and briefs that turn into tasks."],
    ["Boards for the look of it.", "References, colours and notes on one moodboard — shared when you want."],
    ["Ask about your day.", "What’s overdue, where the free time is — and what would move."]
  ];
  let cur = -1;
  function setStage(i) {
    if (i === cur) return; cur = i;
    items.forEach((b, k) => b.classList.toggle("on", k === i));
    shots.forEach((s, k) => s.classList.toggle("on", k === i));
    frame.style.setProperty("--tone", items[i].style.getPropertyValue("--tone"));
    cap.innerHTML = `<b>${CAPS[i][0]}</b> <span>${CAPS[i][1]}</span>`;
  }
  const onTour = () => { const r = tour.getBoundingClientRect(), p = clamp(-r.top / (r.height - innerHeight), 0, .999); setStage(Math.floor(p * items.length)); };
  items.forEach((b, k) => b.addEventListener("click", () => {
    const top = tour.getBoundingClientRect().top + scrollY + (tour.offsetHeight - innerHeight) * ((k + .5) / items.length);
    glide(top);
  }));
  setStage(0);
  addEventListener("scroll", onTour, { passive: true }); addEventListener("resize", onTour); onTour();
  /* site.js scrolls in-page links to 96px below the top; the desktop tour is a
     full-screen pin, so its links land on the section's own top, as on the home page.
     Registered after site.js, so this scroll is the one that wins. */
  $$('a[href="#tour"]').forEach((a) => a.addEventListener("click", () => {
    if (matchMedia("(min-width: 861px)").matches) glide(tour.getBoundingClientRect().top + scrollY);
  }));

  /* ── Bento: drag with quarter-hour snap ─────────────── */
  const lane = $("#lane"), blk = $("#dblk"), tip = $("#dtip"), dtime = $("#dtime");
  const hm = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
  const hourH = () => lane.clientHeight / 4;
  const sizeBlk = () => { blk.style.height = hourH() * .75 + "px"; blk.style.top = hourH() * .5 + "px"; dtime.textContent = "13:30–14:15"; };
  sizeBlk(); addEventListener("resize", sizeBlk);
  let drag = null;
  blk.addEventListener("pointerdown", (e) => { blk.setPointerCapture(e.pointerId); drag = { y0: e.clientY, t0: blk.offsetTop }; blk.classList.add("grab"); });
  blk.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const H = lane.clientHeight, hh = hourH(), raw = clamp(drag.t0 + e.clientY - drag.y0, 0, H - blk.offsetHeight);
    const snap = Math.round((13 + raw / hh) * 4) / 4;
    blk.style.top = (snap - 13) * hh + "px"; tip.style.top = (snap - 13) * hh + blk.offsetHeight / 2 - 10 + "px";
    tip.textContent = hm(snap); dtime.textContent = `${hm(snap)}–${hm(snap + .75)}`;
  });
  const end = () => { drag = null; blk.classList.remove("grab"); };
  blk.addEventListener("pointerup", end); blk.addEventListener("pointercancel", end);
})();

/* Field spotlight: one small element per section, transform written in rAF only while the
   pointer moves inside the section; nothing runs off screen or on touch. */
(() => {
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const FINE = matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (!FINE || RM) return;
  document.querySelectorAll(".fx-host").forEach((host) => {
    const spot = host.querySelector(".fx-spot"); if (!spot) return;
    let r = null, x = 0, y = 0, raf = 0, seen = false;
    const draw = () => { raf = 0; spot.style.setProperty("--fx-x", x + "px"); spot.style.setProperty("--fx-y", y + "px"); };
    const move = (e) => { if (!seen) return; if (!r) r = host.getBoundingClientRect();
      x = e.clientX - r.left; y = e.clientY - r.top; if (!raf) raf = requestAnimationFrame(draw); };
    host.addEventListener("pointerenter", (e) => { r = host.getBoundingClientRect(); move(e); host.classList.add("fx-on"); });
    host.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("pointerleave", () => { host.classList.remove("fx-on"); r = null; });
    addEventListener("scroll", () => { r = null; }, { passive: true }); // only drops the cached rect; no work
    new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (!seen) host.classList.remove("fx-on"); }).observe(host);
  });
})();

/* Inside Needt: play each tile once when it comes into view; on desktop, again on hover. */
(() => {
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tiles = document.querySelectorAll("#features .ft"); if (!tiles.length || RM) return;
  document.querySelectorAll("#features .ft-live").forEach((s) => s.classList.add("is-armed"));
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("play"); io.unobserve(e.target); } }), { threshold: .5 });
  tiles.forEach((t) => io.observe(t));
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) tiles.forEach((t) => {
    if (!t.querySelector(".ft-live, .ft-fig")) return;
    let last = 0;
    t.addEventListener("pointerenter", () => { const now = performance.now(); if (now - last < 2500) return; last = now;
      t.classList.remove("play"); void t.offsetWidth; t.classList.add("play"); });
  });
})();

/* Agents flow: the line and the five nodes follow the scroll (transform and opacity only). */
(() => {
  const flow = document.getElementById("ag-flow"); if (!flow) return;
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const nodes = [...flow.querySelectorAll(".ag-n")], rail = flow.querySelector(".ag-rail");
  if (RM) { flow.style.setProperty("--s", "1"); nodes.forEach((n) => n.classList.add("on")); flow.classList.add("is-done"); return; }
  flow.classList.add("is-armed");
  const vert = matchMedia("(max-width: 860px)");
  let thr = [], c0 = 0, span = 1, seen = false, tick = 0, lastS = -1;
  const measure = () => {
    const fr = flow.getBoundingClientRect(), v = vert.matches;
    const cs = nodes.map((n) => { const r = n.querySelector(".ag-num").getBoundingClientRect(); return v ? r.top + r.height / 2 - fr.top : r.left + r.width / 2 - fr.left; });
    c0 = cs[0]; span = Math.max(1, cs[cs.length - 1] - c0);
    thr = cs.map((c) => (c - c0) / span);
    if (v) { rail.style.top = c0 + "px"; rail.style.height = span + "px"; flow.style.setProperty("--th", span + "px"); }
    else { rail.style.top = rail.style.height = ""; flow.style.setProperty("--tw", fr.width * 0.8 + "px"); }
    lastS = -1; frame();
  };
  const frame = () => {
    tick = 0; const vh = innerHeight, fr = flow.getBoundingClientRect(); let s;
    if (vert.matches) s = (vh * 0.6 - (fr.top + c0)) / span;   // the line reaches a node as it passes 60% of the screen
    else s = (vh * 0.9 - fr.top - 24) / (vh * 0.42);           // desktop: it draws while the flow rises through the screen
    s = Math.min(1, Math.max(0, s));
    if (s === lastS) return; lastS = s;
    flow.style.setProperty("--s", s.toFixed(4));
    nodes.forEach((n, i) => n.classList.toggle("on", s >= thr[i] - 0.001 && (i > 0 || fr.top < vh * 0.92)));
    flow.classList.toggle("is-live", s > 0 && s < 1); flow.classList.toggle("is-done", s >= 1);
  };
  const onScroll = () => { if (seen && !tick) tick = requestAnimationFrame(frame); };
  new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) frame(); }, { rootMargin: "20% 0px" }).observe(flow);
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", measure);
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(measure);
  measure();
})();
