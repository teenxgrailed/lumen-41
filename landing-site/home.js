/* home.js: the home page's own behaviour. The markup already shows a finished frame, so without this file nothing is missing.
   1. each section plays its one motion once, when it comes into view (off under reduced motion);
   2. the section switcher on the right edge; 3. the Copy button next to the connector address. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* The app's Inter for the rebuilt screens (and the sky picture) only after everything above has loaded. */
  const late = () => setTimeout(() => document.documentElement.classList.add("app-font"), 200);
  if (document.readyState === "complete") late(); else addEventListener("load", late);

  /* ── Motion ─────────────────────────────────────────── */
  const press = async (s) => { await wait(1500); s.classList.add("is-press"); await wait(260); s.classList.remove("is-press"); s.classList.add("is-done"); };
  const play = {
    top: (s) => s.classList.add("is-in"),
    claude: () => {},
    planner: async (s) => { await wait(1300); s.classList.remove("is-before"); s.classList.add("is-done"); },   /* the meeting moves, then the tasks it displaced */
    agents: press,
    mail: press,
    memory: async (s) => { await wait(350); s.classList.remove("is-wait0"); },
    budget: (s) => {
      const el = $("[data-count]", s), to = +el.dataset.count, t0 = performance.now(); s.classList.remove("is-wait0");
      const step = (now) => { const p = Math.min(1, (now - t0) / 1100); el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    },
    focus: (s) => {
      const clocks = $$("[data-clock]", s); let left = 24 * 60 + 36, seen = true;
      new IntersectionObserver((es) => { seen = es[0].isIntersecting; }).observe(s);
      setInterval(() => { if (!seen || document.hidden || left <= 0) return; left -= 1; const t = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`; clocks.forEach((c) => (c.textContent = t)); }, 1000);
    },
  };
  if (!calm && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; io.unobserve(e.target); const s = e.target.closest("[data-play]"); play[s.id](s); }), { rootMargin: "0px 0px -30% 0px" });
    $$("[data-play]").forEach((s) => {
      s.classList.add("js-play"); if (s.id === "memory" || s.id === "budget") s.classList.add("is-wait0");
      if (s.id === "planner") s.classList.add("is-before");
      const o = $$(".he-stage, .wk, .hs-obj, .mem-b, .fo-stage", s).find((x) => x.offsetHeight) || s; io.observe(o);
    });
  }

  /* ── Copy the connector address ─────────────────────── */
  $$("[data-copy]").forEach((b) => {
    if (!navigator.clipboard) return; b.hidden = false;
    b.addEventListener("click", async () => { try { await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).textContent); const t = $("span", b); t.textContent = "Copied"; setTimeout(() => (t.textContent = "Copy"), 1600); } catch (_) {} });
  });

  /* ── Section switcher: every name is visible, the current one is filled ── */
  const items = [["top", "Top"], ["claude", "Claude"], ["planner", "Planner"], ["agents", "Agents"], ["mail", "Mail"], ["memory", "Memory"], ["focus", "Focus"], ["budget", "Budget"], ["integrations", "Integrations"], ["start", "Start"]]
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
  const mark = (cur) => items.forEach((x) => { const on = x === cur; x.a.classList.toggle("on", on); if (on) x.a.setAttribute("aria-current", "location"); else x.a.removeAttribute("aria-current"); });
  nav.addEventListener("click", (e) => {
    const a = e.target.closest("a"); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    const t = document.getElementById(a.dataset.id); e.preventDefault(); mark(items.find((x) => x.a === a));
    scrollTo({ top: a.dataset.id === "top" ? 0 : t.getBoundingClientRect().top + scrollY, behavior: calm ? "auto" : "smooth" });
    if (!t.hasAttribute("tabindex")) t.tabIndex = -1; t.focus({ preventScroll: true });
  });
  const live = new Map();
  const band = new IntersectionObserver((es) => { es.forEach((e) => live.set(e.target, e.isIntersecting)); let best = null; items.forEach((x) => { if (live.get(x.el)) best = x; }); if (best) mark(best); }, { rootMargin: "-46% 0px -53% 0px" });
  items.forEach((x) => band.observe(x.el));
  new IntersectionObserver((es) => nav.classList.toggle("on", es[0].intersectionRatio < .3), { threshold: [0, .15, .3, .6] }).observe(items[0].el);
})();
