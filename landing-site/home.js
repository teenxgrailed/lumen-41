/* home.js: the working demos of the home page (22.12.26). Vanilla, no requests, nothing leaves the page.
   Without JavaScript the empty demos are hidden (noscript in index.html) and the copy stands alone. */
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const track = (demo) => { if (track[demo]) return; track[demo] = 1; if (window.needtTrack) window.needtTrack("demo_used", { demo }); };
  const LOGO = (n) => `assets/logos/${n}.svg`;

  /* ── Characters: pupils follow the pointer; a character hops when its demo does something ── */
  const toys = $$(".toy"), seen = new Set();
  const toyIO = new IntersectionObserver((es) => es.forEach((e) => { e.isIntersecting ? seen.add(e.target) : seen.delete(e.target); e.target.classList.toggle("is-away", !e.isIntersecting); }), { rootMargin: "80px" });
  toys.forEach((t) => toyIO.observe(t));
  let gx = 0, gy = 0, gaze = 0;
  const look = (x, y) => seen.forEach((t) => {
    const r = t.getBoundingClientRect(), dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height * .45), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 180);
    t.style.setProperty("--gx", (dx / d * k).toFixed(3)); t.style.setProperty("--gy", (dy / d * k).toFixed(3));
  });
  if (!calm) for (const ev of ["pointermove", "pointerdown"]) addEventListener(ev, (e) => { gx = e.clientX; gy = e.clientY; if (!gaze) gaze = requestAnimationFrame(() => { gaze = 0; look(gx, gy); }); }, { passive: true });
  const hop = (sel) => { const t = $(sel + " .toy"); if (!t || calm) return; t.classList.remove("hop"); void t.offsetWidth; t.classList.add("hop"); };
  toys.forEach((t) => t.addEventListener("animationend", (e) => { if (e.animationName === "toyHop") t.classList.remove("hop"); }));

  /* ── Agents: hand over, watch, approve ── */
  (() => {
    const board = $("#ag-board"); if (!board) return;
    const log = $("#ag-log"), again = $("#ag-re"), first = $("[data-col=todo]", board).innerHTML;
    const AG = { claude: "Claude", codex: "Codex", grok: "Grok" };
    const JOB = {
      invoice: { work: "Reading the thread, writing a reminder", ask: "Reminder is ready. Send it?", yes: "Send", done: "Sent after your yes", t: 3400 },
      venue: { work: "Comparing rooms for 20 people", ask: "Three options found. Book the first?", yes: "Book", done: "Booked after your yes", t: 4300 },
      post: { work: "Drafting from your launch notes", ask: "Draft is ready. Publish it?", yes: "Publish", done: "Published after your yes", t: 3800 },
    };
    const col = (k) => $(`[data-col=${k}]`, board);
    const count = () => { $$(".hcol", board).forEach((c) => $(".col-h", c).setAttribute("data-c", $$(".htk", c).length)); };
    let run = 0;
    function move(card, k) {
      const a = card.getBoundingClientRect(); col(k).appendChild(card); count();
      const b = card.getBoundingClientRect(); if (calm || !card.animate) return;
      card.style.zIndex = 5; card.style.position = "relative";
      card.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: `translate(${(a.left - b.left) * .45}px,${(a.top - b.top) * .45 - 26}px) rotate(3deg)`, offset: .5 }, { transform: "none" }], { duration: 620, easing: "cubic-bezier(.3,.9,.3,1)" }).onfinish = () => { card.style.zIndex = ""; card.style.position = ""; };
    }
    const status = (card, who, text) => { const s = $(".tk-s", card); s.textContent = ""; const i = el("img"); i.src = LOGO(who); i.alt = AG[who]; s.append(i, el("span", "", text)); };
    const say = (t) => { log.textContent = t; };
    const hold = (n) => { if (n.tagName === "ARTICLE") n.tabIndex = -1; n.focus({ preventScroll: true }); };  /* the pressed button is gone: keep the keyboard where it was */
    function give(card, who) {
      const job = JOB[card.dataset.k], id = run, name = AG[who], title = $("b", card).textContent; track("agents"); hop("#agents");
      $(".tk-a", card).remove(); status(card, who, job.work);
      const bar = el("div", "tk-bar"); bar.style.setProperty("--t", job.t + "ms"); bar.append(el("i")); card.append(bar);
      move(card, "work"); hold(card); say(`${name} took “${title}”.`); again.hidden = false;
      setTimeout(() => {
        if (id !== run) return;
        bar.remove(); status(card, who, job.ask);
        const act = el("div", "tk-a"), yes = el("button", "tk-ok", job.yes), no = el("button", "tk-no", "Not yet"); yes.type = no.type = "button"; act.append(yes, no); card.append(act);
        move(card, "ask"); say(`${name} stopped and needs your yes.`);
        yes.onclick = () => { act.remove(); status(card, who, job.done); move(card, "done"); hold(card); hop("#agents"); say(`You approved. ${name} finished “${title}”.`); };
        no.onclick = () => { act.remove(); status(card, who, "Waiting. Nothing goes out."); say(`${name} keeps the work and waits.`); const back = el("div", "tk-a"), b = el("button", "tk-ok", job.yes); b.type = "button"; b.onclick = yes.onclick; back.append(b); card.append(back); hold(b); b.onclick = () => { back.remove(); yes.onclick(); }; };
      }, job.t);
    }
    function init() {
      $$("[data-col=todo] .htk", board).forEach((card) => { const box = $(".tk-a", card); box.textContent = "";
        Object.keys(AG).forEach((who) => { const b = el("button"), i = el("img"); b.type = "button"; b.setAttribute("aria-label", `Hand to ${AG[who]}`); b.title = AG[who]; i.src = LOGO(who); i.alt = ""; b.append(i); b.onclick = () => give(card, who); box.append(b); }); });
      count();
    }
    again.onclick = () => { run++; $$(".htk", board).forEach((t) => t.remove()); col("todo").innerHTML = first; again.hidden = true; say("Every step is kept in the activity log."); init(); hold($("[data-col=todo] button", board)); };
    init();
  })();

  /* ── Memory: notes on, notes off, and the answer changes for every agent ── */
  (() => {
    const box = $("#me-ask"); if (!box) return;
    const notes = $$(".note"), ans = $("#me-ans"), who = $(".ask-who", box); let agent = "claude", q = "ana", tm;
    const on = (n) => $(`.note[data-n=${n}]`).getAttribute("aria-pressed") === "true";
    const A = {
      ana: { uses: ["calls", "morning"], say: () => on("calls") && on("morning") ? "Tuesday or Thursday, after lunch. You keep mornings for deep work." : on("calls") ? "Tuesday or Thursday, any time that is free." : on("morning") ? "Any day, but after lunch. Mornings are for deep work." : "I don’t know your rules yet. Which days suit you?" },
      jan: { uses: ["berlin"], say: () => on("berlin") ? "You’re in Berlin that day, from 14 to 17 January." : "I see nothing on that day." },
      inv: { uses: ["invoice"], say: () => on("invoice") ? "On the 28th of every month." : "You haven’t told me. When should they go out?" },
    };
    [["claude", "Claude"], ["codex", "Codex"], ["grok", "Grok"]].forEach(([k, name]) => { const b = el("button", k === agent ? "on" : "", ""), i = el("img"); b.type = "button"; b.setAttribute("aria-pressed", k === agent); i.src = LOGO(k); i.alt = ""; b.append(i, name);
      b.onclick = () => { agent = k; $$("button", who).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); answer(); }; who.append(b); });
    function answer() {
      track("memory"); const text = A[q].say(); clearInterval(tm);
      notes.forEach((n) => n.classList.toggle("used", A[q].uses.includes(n.dataset.n) && on(n.dataset.n)));
      if (calm) { ans.textContent = text; return; }
      const words = text.split(" "); let i = 0; ans.setAttribute("aria-busy", "true"); ans.textContent = "";
      tm = setInterval(() => { ans.textContent = words.slice(0, ++i).join(" "); if (i >= words.length) { clearInterval(tm); ans.removeAttribute("aria-busy"); } }, 45);
    }
    $$(".qchip", box).forEach((b) => { b.setAttribute("aria-pressed", b.dataset.q === q); b.onclick = () => { q = b.dataset.q; $$(".qchip", box).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); answer(); }; });
    notes.forEach((n) => n.addEventListener("click", () => { n.setAttribute("aria-pressed", String(!on(n.dataset.n))); hop("#memory"); const hit = Object.keys(A).find((k) => A[k].uses.includes(n.dataset.n)); if (!A[q].uses.includes(n.dataset.n)) { const b = $(`.qchip[data-q=${hit}]`); b.click(); } else answer(); }));
    notes.forEach((n) => n.classList.toggle("used", A[q].uses.includes(n.dataset.n)));
  })();

  /* ── Connect: the second step changes with the client ── */
  (() => {
    const pick = $(".cn-pick"); if (!pick) return;
    const C = [
      ["claude", "Claude", "Add it in Claude", "Customize, then Connectors, then Add custom connector. Sign in with Needt when it asks.", "resources/mcp/claude/"],
      ["chatgpt", "ChatGPT", "Add it in ChatGPT", "Turn on Developer mode, then Settings, Apps, Create. Choose OAuth and sign in with Needt.", "resources/mcp/chatgpt/"],
      ["codex", "Codex", "Add it in Codex", "Add a server with this address, then sign in with Needt.", "resources/mcp/codex/"],
      ["cursor", "Cursor", "Add it in Cursor", "Add a server with this address in the MCP settings, then sign in with Needt.", "resources/mcp/cursor/"],
      ["gemini", "Gemini CLI", "Add it in Gemini CLI", "Put the address under httpUrl in settings.json, then sign in with Needt.", "resources/mcp/gemini/"],
    ];
    C.forEach(([k, name, t, d, href], n) => { const b = el("button", n ? "" : "on"), i = el("img"); b.type = "button"; b.setAttribute("aria-pressed", !n); i.src = LOGO(k); i.alt = ""; b.append(i, name);
      b.onclick = () => { track("connect"); $$("button", pick).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); $("#cn-t2").textContent = t; $("#cn-d2").textContent = d; const g = $("#cn-guide"); g.textContent = `Full guide for ${name}`; g.href = href; }; pick.append(b); });
    const copy = $("#cn-copy"), lab = $("span", copy); let tm;
    copy.onclick = async () => { track("connect"); let ok = true; try { await navigator.clipboard.writeText("https://mcp.needt.app/mcp"); } catch (_) { ok = false; const r = document.createRange(); r.selectNodeContents($("code", copy)); getSelection().removeAllRanges(); getSelection().addRange(r); } lab.textContent = ok ? "Copied" : "Selected"; clearTimeout(tm); tm = setTimeout(() => { lab.textContent = "Copy"; }, 1800); };
  })();

  /* ── Planner: a small, honest scheduler. Events stay, tasks take the next free time ── */
  (() => {
    const day = $("#pl-day"); if (!day) return;
    const lane = $(".day-l", day), sum = $("#pl-sum"), S = { call: false, late: false, pin: false };
    const T = [["proposal", "Write the proposal", 2, "#2f5bff"], ["photos", "Edit the photos", 1.5, "#ff7a1a"], ["invoice", "Send invoices", .5, "#0f7a37"], ["run", "Run", .75, "#7c3aed"]];
    const E = [["lunch", "Lunch", 12, 1], ["review", "Review", 15, 1], ["call", "Client call", 11, 1]];
    const hm = (h) => `${Math.floor(h)}:${String(Math.round(h % 1 * 60)).padStart(2, "0")}`;
    for (let h = 9; h < 18; h++) { const s = el("span", "", h + ":00"); s.style.setProperty("--h", h - 9); $(".day-h", day).append(s); }
    const nodes = {};
    [...E.map((e) => [e[0], e[1], "hev" + (e[0] === "call" ? " new gone" : "")]), ...T.map((t) => [t[0], t[1], "", t[3]])].forEach(([k, name, cls, c]) => { const b = el("div", "hblk " + cls); b.append(el("b", "", name), el("em")); if (c) b.style.setProperty("--b", c); if (k === "photos") b.classList.add("dark"); lane.append(b); nodes[k] = b; });
    const place = (k, s, l) => { const b = nodes[k]; b.style.setProperty("--s", s - 9); b.style.setProperty("--l", l); $("em", b).textContent = `${hm(s)} to ${hm(s + l)}`; b.classList.toggle("tiny", l < 1); };
    let was = {};
    function plan(quiet) {
      const from = S.late ? 10 : 9, busy = E.filter((e) => e[0] !== "call" || S.call).map((e) => [e[2], e[2] + e[3]]), now = {}, left = [];
      const free = (s, l) => busy.every(([a, b]) => s + l <= a || s >= b);
      const put = (k, s, l) => { busy.push([s, s + l]); now[k] = s; place(k, s, l); nodes[k].classList.remove("gone"); };
      E.forEach((e) => place(e[0], e[2], e[3])); nodes.call.classList.toggle("gone", !S.call);
      if (S.pin) put("photos", 13, 1.5);
      nodes.photos.classList.toggle("pinned", S.pin);
      T.forEach(([k, , l]) => { if (k in now) return; let s = from; for (; s + l <= 18; s += .25) if (free(s, l)) break; if (s + l <= 18) put(k, s, l); else { left.push(k); nodes[k].classList.add("gone"); } });
      if (quiet) { was = now; return; }
      const moved = Object.keys(now).filter((k) => k in was && was[k] !== now[k]).length; was = now;
      sum.textContent = (moved ? `${moved === 1 ? "One task" : ["", "", "Two tasks", "Three tasks", "Four tasks"][moved]} moved.` : "Nothing had to move.") + (left.length ? ` ${T.find((t) => t[0] === left[0])[1]} goes to tomorrow.` : " Everything still fits today.");
    }
    $$(".act").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.a; S[k] = !S[k]; b.setAttribute("aria-pressed", String(S[k])); track("planner"); hop("#planner"); plan(); }));
    plan(true);
  })();

  /* ── Focus: a real countdown, a quiet page, generated brown noise ── */
  (() => {
    const go = $("#fo-go"), out = $("#fo-t"), snd = $("#fo-snd"), sec = $("#focus"); if (!go) return;
    const LEN = 25 * 60e3; let end = 0, tm, ctx, gain, veil;
    const show = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); out.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
    const quiet = (v) => { if (v && !veil) { veil = el("div", "quiet"); veil.onclick = stop; document.body.append(veil); void veil.offsetWidth; } document.body.classList.toggle("is-quiet", v); };
    function stop() { clearInterval(tm); end = 0; go.textContent = "Start 25 minutes"; show(LEN); quiet(false); if (snd.getAttribute("aria-pressed") === "true") snd.click(); }
    go.onclick = () => { if (end) return stop(); track("focus"); hop("#focus"); end = Date.now() + LEN; go.textContent = "Stop"; show(LEN); quiet(true); sec.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" }); tm = setInterval(() => { const l = end - Date.now(); show(l); if (l <= 0) stop(); }, 250); };
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && end) stop(); });
    new IntersectionObserver((es) => { if (!es[0].isIntersecting && (end || snd.getAttribute("aria-pressed") === "true")) stop(); }).observe(sec);
    snd.onclick = () => {
      const on = snd.getAttribute("aria-pressed") !== "true"; snd.setAttribute("aria-pressed", String(on)); track("focus");
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      if (!ctx) { ctx = new AC(); const n = ctx.sampleRate * 6, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0); let v = 0; for (let i = 0; i < n; i++) { v = (v + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = v * 3.2; } const f = ctx.sampleRate * .5 | 0; for (let i = 0; i < f; i++) d[i] = d[i] * (i / f) + d[n - f + i] * (1 - i / f);
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.loopEnd = (n - f) / ctx.sampleRate; gain = ctx.createGain(); gain.gain.value = 0; src.connect(gain).connect(ctx.destination); src.start(); }
      ctx.resume(); gain.gain.linearRampToValueAtTime(gain.gain.value, ctx.currentTime); gain.gain.linearRampToValueAtTime(on ? .5 : 0, ctx.currentTime + .8);
    };
  })();

  /* ── Budget: savings divided by spending, drawn as coins ── */
  (() => {
    const s = $("#bu-s"); if (!s) return;
    const HAVE = 8400, coins = $(".coins"), out = $("#bu-n"), money = (n) => "CHF " + n.toLocaleString("en-US");
    const cuts = [["Gym", 90], ["Streaming", 45], ["Takeaway", 260]], off = new Set(); let shown = 105, raf = 0, n0 = -1;
    cuts.forEach(([name, v]) => { const b = el("button", "", `${name}, ${money(v)}`); b.type = "button"; b.setAttribute("aria-pressed", "false"); b.onclick = () => { off.has(name) ? off.delete(name) : off.add(name); b.setAttribute("aria-pressed", String(off.has(name))); draw(); hop("#budget"); }; $(".bu-c").append(b); });
    function draw(first) {
      if (!first) track("budget");
      const spend = +s.value - cuts.reduce((a, [n, v]) => a + (off.has(n) ? v : 0), 0), days = Math.round(HAVE / spend * 30), months = clamp(Math.floor(HAVE / spend), 1, 11);
      $("#bu-o").textContent = money(+s.value); $("#bu-d").textContent = `${money(HAVE)} at ${money(spend)} a month.`; s.setAttribute("aria-valuetext", `${money(+s.value)}, lasts ${days} days`);
      if (months !== n0) { while (coins.children.length > months) coins.lastChild.remove(); while (coins.children.length < months) { const c = el("i", "coin"), i = coins.children.length; c.style.setProperty("--dx", [3, -5, 4, -2, 6, -4, 2, -6, 3, -3, 5][i] + "px"); c.style.zIndex = 20 - i; coins.append(c); } n0 = months; }
      cancelAnimationFrame(raf); if (calm || first) { shown = days; out.textContent = days; return; }
      const from = shown, t0 = performance.now(), step = (t) => { const p = clamp((t - t0) / 380, 0, 1), e = 1 - (1 - p) ** 3; shown = Math.round(from + (days - from) * e); out.textContent = shown; if (p < 1) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step);
    }
    s.addEventListener("input", () => draw()); draw(true);
  })();

  /* ── Mail: the plane files an email under today; a tap on the task moves it a day ── */
  (() => {
    const box = $("#ma-in"); if (!box) return;
    const plane = $("#ma-plane"), tip = $("#ma-tip"), days = $$(".ms-in", box), names = $$(".md p", box).map((p) => p.textContent);
    const TASK = [["Send final photos", "14:00"], ["Confirm appointment", "16:15"], ["Pick up the parcel", "17:30"]];
    const rest = () => { const b = box.getBoundingClientRect(), m = $(".ma-box", box).getBoundingClientRect(), n = innerWidth < 861; return [m.right - b.left - plane.offsetWidth * (n ? .95 : -.02), m.top - b.top - plane.offsetHeight * (n ? 1.02 : .5)]; };
    const at = ([x, y], r = 0) => `translate(${x}px,${y}px) rotate(${r}deg)`;
    const park = () => { if (!plane.__fly) plane.style.transform = at(rest()); };
    park(); addEventListener("resize", park); plane.addEventListener("load", park);
    function task(i) {
      const t = el("button", "ms-t"); t.type = "button"; t.append(el("b", "", TASK[i][0]), el("em", "", TASK[i][1] + ", 15 min"));
      let d = 0; const name = () => t.setAttribute("aria-label", `${TASK[i][0]}, ${names[d]}. Move it to ${names[(d + 1) % 3]}`); name();
      t.onclick = () => {
        const a = t.getBoundingClientRect(); d = (d + 1) % 3; days[d].append(t); name(); tip.textContent = `Moved to ${d ? names[d] : "today"}.`; t.focus({ preventScroll: true });
        const b = t.getBoundingClientRect(); if (!calm && t.animate) t.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: "none" }], { duration: 480, easing: "cubic-bezier(.3,1.2,.4,1)" });
      };
      days[0].append(t); tip.textContent = "Now tap the task to move it to another day.";
    }
    $$(".ml", box).forEach((li) => $("button", li).addEventListener("click", () => {
      if (li.classList.contains("hsent")) return;
      li.classList.add("hsent"); const btn = $("button", li); btn.textContent = "In your plan"; btn.setAttribute("aria-disabled", "true"); track("mail");
      const i = +li.dataset.m; if (calm || !plane.animate) return task(i);
      const b = box.getBoundingClientRect(), a = li.getBoundingClientRect(), z = days[0].getBoundingClientRect(), w = plane.offsetWidth, h = plane.offsetHeight;
      const p0 = rest(), p1 = [a.left - b.left + a.width * .5 - w / 2, a.top - b.top + a.height / 2 - h / 2], p3 = [z.left - b.left + z.width / 2 - w / 2, z.top - b.top + 60 + days[0].children.length * 84 - h / 2], p2 = [(p1[0] + p3[0]) / 2, Math.min(p1[1], p3[1]) - 110];
      plane.__fly = (plane.__fly || 0) + 1;
      plane.animate([{ transform: at(p0) }, { transform: at(p1, -14), offset: .25, easing: "cubic-bezier(.4,0,.3,1)" }, { transform: at(p2, 6), offset: .52, easing: "linear" }, { transform: at(p3, 34), offset: .78, easing: "cubic-bezier(.3,0,.2,1)" }, { transform: at(p0) }], { duration: 1700, easing: "cubic-bezier(.4,0,.6,1)" }).onfinish = () => { plane.__fly--; park(); };
      setTimeout(() => task(i), 1240);
    }));
  })();

  /* ── Devices: one list, two screens ── */
  (() => {
    const lists = $$(".lst"), wait = {}; if (!lists.length) return;
    const D = [["Write the proposal", "9:00", 1], ["Send final photos", "14:00", 0], ["Confirm appointment", "16:15", 0], ["Run", "18:00", 0]];
    const draw = () => lists.forEach((ul) => D.forEach(([name, time, on], i) => { const li = el("li"), b = el("button"); b.type = "button"; b.setAttribute("role", "checkbox"); b.dataset.i = i; b.setAttribute("aria-checked", String(!!on)); b.innerHTML = '<i><svg viewBox="0 0 14 14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5 5.7 10.7 11.5 3.8"/></svg></i>'; b.append(el("span", "", name), el("em", "", time));
      b.onclick = () => { track("devices"); const v = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", String(v)); const twin = lists.find((x) => x !== ul).querySelector(`[data-i="${i}"]`); clearTimeout(wait[i]); wait[i] = setTimeout(() => { twin.setAttribute("aria-checked", String(v)); twin.classList.remove("echo"); void twin.offsetWidth; twin.classList.add("echo"); }, calm ? 0 : 420); };
      li.append(b); ul.append(li); }));
    draw();
  })();
})();
