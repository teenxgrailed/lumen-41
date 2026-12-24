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

  /* ── Planner: the app's week. A call lands at 11:00; auto-scheduled tasks take the next free time, the pinned one stays.
     Tuesday's times are what services/scheduling/engine.ts returns for these tasks with the default settings (15 min breaks). ── */
  (() => {
    const stage = $("#pl-stage"); if (!stage) return;
    const svg = (d, s = 16, c = "nw-ico") => `<svg class="${c}" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const PIN = svg('<path d="M12 17v5M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>', 12, "nw-ico nw-pinico");
    const P = { site: ["Website", "#2e6de9"], video: ["Launch video", "#e2660b"], studio: ["Studio", "#098926"], admin: ["Admin", "#8a3fd1"] };
    const min = (t) => { const [h, m] = t.split(":"); return +h * 60 + +m; };
    const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    /* [from, to, title, project or null for a calendar event, flags, new from] */
    const WEEK = [
      [["09:00", "09:45", "Weekly planning", null], ["10:00", "11:30", "Outline the Q1 plan", "site", "done"], ["11:45", "12:15", "Order lens filter", "admin", "done"], ["13:00", "14:30", "Sort the shoot selects", "studio", "done"], ["14:45", "15:45", "Storyboard the launch video", "video", "done"]],
      "today",
      [["09:00", "10:00", "Record the voiceover", "video"], ["10:15", "11:15", "Design review", null], ["11:30", "12:15", "Update the help page", "site"], ["13:15", "14:45", "Cut the first edit", "video"], ["15:00", "15:30", "Pay studio rent", "admin"], ["16:30", "17:15", "Run, 5 km", "studio"]],
      [["09:15", "10:15", "Rehearse the demo", "video"], ["10:30", "11:30", "Fix the checkout copy", "site"], ["13:00", "15:00", "Client workshop", null], ["15:15", "16:00", "Write up workshop notes", "admin"]],
      [["09:00", "11:00", "Ship the launch video", "video"], ["11:15", "12:00", "Publish the pricing page", "site"], ["13:00", "13:45", "Team retro", null], ["14:00", "15:00", "Clean up the drive", "admin"]],
      [["10:00", "11:00", "Long run", "studio"], ["11:30", "13:00", "Prints at the market", null]],
      [["11:00", "11:45", "Brunch", null], ["17:00", "17:30", "Plan next week", "admin"]],
    ];
    const TUE = [  /* [from, to, title, project, flag, from before the call] */
      ["09:00", "09:30", "Standup", null],
      ["14:00", "15:00", "Edit the product photos", "studio", "pin"],
      ["17:00", "17:45", "Yoga class", null],
      ["11:00", "12:00", "Client call", null, "call"],
      ["12:15", "13:45", "Write the pricing page", "site", "", "09:45"],
      ["09:45", "10:15", "Send invoices", "admin", "", "12:00"],
    ];
    const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const moving = [];  /* [element, from, to, set] for every task the call pushes */
    const calls = [];

    /* desktop: the week */
    const H = 64, top = (t) => (min(t) - 540) / 60 * H + 7;
    function block([a, b, title, pr, flag]) {
      const n = el("div", "nw-tk" + (pr ? "" : " is-ev") + (flag ? " is-" + flag : "")), h = (min(b) - min(a)) / 60 * H - 3;
      n.style.top = top(a) + "px"; n.style.height = h + "px"; if (pr) n.style.setProperty("--h", P[pr][1]);
      const head = el("div", "nw-h"); if (pr) head.append(el("i", "nw-c"));
      if (h < 34) { n.classList.add("is-sm"); head.append(el("em", "", a), el("b", "", title)); n.append(head); }
      else { head.append(el("b", "", title)); n.append(head, el("em", "", `${a}–${b}`)); }
      if (flag === "pin") n.insertAdjacentHTML("beforeend", PIN);
      return n;
    }
    function week() {
      const tilt = el("div", "pl-tilt"), w = el("div", "ncal"); w.setAttribute("aria-hidden", "true");
      const tile = (name, mark, on) => `<span${on ? ' class="is-on"' : ""}><svg width="22" height="22" viewBox="0 0 24 24">${mark}</svg>${name}</span>`;
      const mix = (c, n) => `color-mix(in oklch,${c} ${n}%,transparent)`, A = "#2e6de9", I = "#ed990e", S = "#098926", D = "#e6000c", V = "#a45fe0";
      w.innerHTML = `<div class="nw-top">${svg('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18"/>', 18)}<div class="nw-cmd">${svg('<path d="M5 12h14M13 6l6 6-6 6"/>', 14)}Open<em>Ctrl+K</em></div><span>${svg('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>', 18)}</span></div>
      <div class="nw-body"><div class="nw-side">
        <div class="nw-ws"><i>S</i>Studio<em>Pro</em></div>
        <div class="nw-tiles">${tile("Home", `<path d="M4 11.2 12 4.5l8 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" fill="${mix(A, 26)}"/><path d="M2.6 11.6 12 3.6l9.4 8" fill="none" stroke="${A}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="9.6" y="13.5" width="4.8" height="7" rx="1.2" fill="${A}"/>`)}${tile("Docs", `<path d="M6 2.8h8.2L19 7.6v12a1.6 1.6 0 0 1-1.6 1.6H6a1.600 1.600 0 0 1-1.6-1.6V4.400A1.6 1.6 0 0 1 6 2.800z" fill="#fff" stroke="#ddd"/><rect x="7" y="10" width="8.500" height="1.900" rx=".950" fill="${A}"/><rect x="7" y="13.600" width="6" height="1.900" rx=".950" fill="${S}"/><rect x="7" y="17.200" width="7.400" height="1.900" rx=".950" fill="${I}"/>`)}${tile("Calendar", `<rect x="3" y="4" width="18" height="17" rx="3" fill="#fff" stroke="#ddd"/><path d="M6 4h12a3 3 0 0 1 3 3v2H3V7a3 3 0 0 1 3-3z" fill="${D}"/><text x="12" y="18.400" text-anchor="middle" font-size="8.600" font-weight="600" fill="#1a1c1e">12</text>`, 1)}${tile("Tasks", `<rect x="3" y="3" width="18" height="18" rx="4.500" fill="${A}"/><path d="m7.6 12.3 3 3 5.8-6.4" fill="none" stroke="#fff" stroke-width="2.300" stroke-linecap="round" stroke-linejoin="round"/>`)}${tile("Mailbox", `<rect x="2.500" y="5" width="19" height="14" rx="2.600" fill="${I}"/><path d="M3.6 6.6 12 12.8l8.4-6.2" fill="none" stroke="#fff" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round"/>`)}${tile("More", [[A, 5, 8], [D, 12, 8], [I, 19, 8], [S, 5, 16], ["#777", 12, 16], [mix(A, 60), 19, 16]].map(([c, x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="${c}"/>`).join(""))}</div>
        <div class="nw-row"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M7 19h10.200a4.300 4.300 0 0 0 .7-8.540A5.800 5.800 0 0 0 6.900 9.600 4.700 4.700 0 0 0 7 19z" fill="${I}"/></svg>Connections</div>
        <div class="nw-row"><svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="3.600" r="1.600" fill="${V}"/><path d="M12 4v3" stroke="${V}" stroke-width="2"/><rect x="4" y="7" width="16" height="13.500" rx="3.600" fill="${V}"/><circle cx="9.200" cy="13.400" r="1.750" fill="#fff"/><circle cx="14.800" cy="13.400" r="1.750" fill="#fff"/></svg>Agents</div>
        <div class="nw-cap">Projects</div>${Object.values(P).map(([n, c]) => `<div class="nw-row"><b style="--h:${c}"></b>${n}</div>`).join("")}
      </div><div class="nw-main">
        <div class="nw-head"><span class="nw-btn is-square">${svg('<path d="M12 5v14M5 12h14"/>', 18)}</span><strong>Calendar</strong><small>11 Jan – 17 Jan · week 2</small></div>
        <div class="nw-week"><div class="nw-days"><span></span>${DAY.map((d, i) => `<span${i === 1 ? ' class="is-now"' : ""}>${d} <b>${11 + i}</b></span>`).join("")}</div>
          <div class="nw-grid"><div class="nw-hours">${Array.from({ length: 10 }, (_, i) => `<span style="--i:${i}">${hm(540 + i * 60)}</span>`).join("")}</div></div></div>
      </div></div>`;
      const grid = $(".nw-grid", w);
      WEEK.forEach((day, i) => {
        const col = el("div", "nw-col" + (i === 1 ? " is-now" : i > 4 ? " is-we" : ""));
        (day === "today" ? TUE : day).forEach((it) => {
          const n = block(it); col.append(n);
          if (it[5]) moving.push({ n, set: (old) => { const from = old ? it[5] : it[0], end = hm(min(from) + min(it[1]) - min(it[0])); n.style.top = top(from) + "px"; const em = $("em", n); em.textContent = n.classList.contains("is-sm") ? from : `${from}–${end}`; } });
          if (it[4] === "call") calls.push(n);
        });
        grid.append(col);
      });
      const now = el("div", "nw-now"); now.style.top = top("09:35") + "px"; now.append(el("i")); grid.append(now);
      tilt.append(w); stage.append(tilt);
    }

    /* phone: the same Tuesday as the phone app lists it */
    function phone() {
      const p = el("div", "nm"); p.setAttribute("aria-hidden", "true");
      p.innerHTML = `<div class="nm-top"><strong>January</strong><span class="nm-seg"><span>Day</span><span>Month</span></span></div>
        <div class="nm-week">${["M", "T", "W", "T", "F", "S", "S"].map((d, i) => `<span${i === 1 ? ' class="is-now"' : ""}>${d}<b>${11 + i}</b></span>`).join("")}</div>
        <div class="nm-day"><strong>Today</strong><span>Tue 12 Jan</span></div><div class="nm-list"></div>
        <div class="nm-dock"><span>${svg('<path d="M4 11.2 12 4.5l8 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/>', 22)}${svg('<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 12h6M9 16h4"/>', 22)}${svg('<path d="m12 4 1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z"/>', 22)}${svg('<path d="M5 6h.01M12 6h.01M19 6h.01M5 13h.01M12 13h.01M19 13h.01"/>', 22)}</span><i>${svg('<path d="M12 5v14M5 12h14"/>', 22)}</i></div>`;
      const list = $(".nm-list", p);
      const rows = TUE.map((it) => {
        const [a, b, title, pr, flag] = it, r = el("div", "nm-r" + (flag ? " is-" + flag : "")), time = el("span", "nm-time"), main = el("span", "nm-main"), meta = el("em");
        time.append(document.createTextNode(a), el("em", "", b));
        if (pr) { const dot = el("i"); dot.style.setProperty("--h", P[pr][1]); meta.append(dot, P[pr][0]); } else meta.append("Calendar");
        if (flag === "pin") { meta.insertAdjacentHTML("beforeend", PIN.replace(" nw-pinico", "")); meta.append("Pinned"); }
        main.append(el("b", "", title), meta); r.append(time, main); if (pr) r.append(el("i", "nw-c"));
        return { r, it };
      });
      const order = (old) => rows.slice().sort((x, y) => min((old && x.it[5]) || x.it[0]) - min((old && y.it[5]) || y.it[0])).forEach(({ r }) => list.append(r));
      rows.forEach(({ r, it }) => { if (it[5]) moving.push({ n: r, set: (old) => { const from = old ? it[5] : it[0]; $(".nm-time", r).firstChild.data = from; $(".nm-time em", r).textContent = hm(min(from) + min(it[1]) - min(it[0])); order(old); } }); if (it[4] === "call") calls.push(r); });
      order(false); stage.append(p);
    }
    week(); phone();

    /* the one motion: hold, the call lands, the tasks move, stop. Still (the end state) under reduced motion. */
    if (calm || !("IntersectionObserver" in window) || !stage.animate) return;
    let tm = [], played = false;
    const later = (fn, ms) => tm.push(setTimeout(fn, ms));
    const reset = () => { tm.forEach(clearTimeout); tm = []; played = false; stage.dataset.state = "before"; calls.forEach((c) => c.classList.add("is-gone")); moving.forEach((m) => m.set(true)); };
    const land = () => calls.forEach((c) => { c.classList.remove("is-gone"); c.animate([{ opacity: 0, transform: "translateY(-18px) scale(1.07)", boxShadow: "0 18px 30px -8px rgba(20,34,110,.45)" }, { opacity: 1, offset: .6, boxShadow: "0 12px 24px -8px rgba(20,34,110,.4)" }, { transform: "none", boxShadow: getComputedStyle(c).boxShadow }], { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)" }); });
    function replan() {
      const tops = moving.map((m) => m.n.offsetTop);
      moving.forEach((m) => m.set(false));
      moving.forEach((m, i) => { const d = tops[i] - m.n.offsetTop; if (!d || !m.n.offsetParent) return; m.n.animate([{ transform: `translateY(${d}px)`, boxShadow: "0 10px 22px -8px rgba(20,34,110,.4)", zIndex: 5 }, { boxShadow: "0 10px 22px -8px rgba(20,34,110,.4)", zIndex: 5, offset: .8 }, { transform: "none", zIndex: 5 }], { duration: 900, delay: i % 2 * 130, easing: "cubic-bezier(.45,0,.15,1)", fill: "backwards" }); });
    }
    const play = () => { played = true; later(() => { stage.dataset.state = "call"; land(); }, 1100); later(() => { stage.dataset.state = "after"; replan(); }, 1900); };
    reset();
    new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) { if (played) reset(); } else if (!played && e.intersectionRatio >= .5) play(); }), { threshold: [0, .5] }).observe(stage);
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
