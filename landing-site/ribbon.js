/* Integrations ribbon: real CSS-3D app-icon slabs flowing along an arch.
   Every tile is a preserve-3d box: front face, back face and 16 side strips (4 flat + 4 corners x 3 facets),
   so the rounded corners have a proper thick edge. One rAF loop, transform + opacity only. */
(() => {
  const root = document.getElementById('ribbon');
  if (!root) return;
  const sec = root.parentElement;
  const PAGES = {"claude": "integrations/claude/", "chatgpt": "integrations/chatgpt/", "gmail": "integrations/gmail/", "gcal": "integrations/google-calendar/", "cal-google": "integrations/google-calendar/", "cal-icloud": "integrations/icloud-calendar/", "icloud": "integrations/icloud-calendar/", "notion": "integrations/notion/", "outlook": "integrations/outlook-calendar/", "cal-outlook": "integrations/outlook-calendar/", "todoist": "integrations/todoist/", "cursor": "resources/mcp/cursor/", "codex": "resources/mcp/codex/", "claudecode": "resources/mcp/claude-code/", "gemini": "resources/mcp/gemini/", "mcp": "resources/mcp/", "api": "resources/api/", "webhooks": "resources/api/"};
  const BASE = 180;                       // css --tile
  const DEPTH = 36;                       // css --depth (17% of width)
  const R = 0.22 * BASE;                  // corner radius (= border-radius 22%)
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- tiles (each logo once, plus four blank glass slabs) ---------- */
  // t: icon = the app icon is the face; white = glossy white face + coloured mark; glass = frosted slab + mark;
  //    solid = saturated colour face + white mark; blank = empty glass. e = edge colour (rgb)
  const L = (name, t, e, extra = {}) => ({ name, t, e, ...extra });
  const TILES = [
    L('claude', 'icon', [217,119,87]),
    L('gmail', 'glass', 0, { src: 'assets/logos/mark/gmail.svg', full: 1 }),
    L('cursor', 'icon', [26,26,26]),
    L('', 'blank'),
    L('notion', 'glass', 0, { src: 'assets/logos/mark/notion.svg', full: 1 }),
    L('linear', 'icon', [94,106,210]),
    L('chatgpt', 'icon', [240,243,248]),
    L('todoist', 'solid', [255,176,0], { src: 'assets/logos/mark/todoist.svg', full: 1 }),
    L('codex', 'icon', [20,20,20]),
    L('gcal', 'glass', 0, { src: 'assets/logos/mark/gcal.svg', full: 1 }),
    L('raycast', 'icon', [255,99,99]),
    L('grok', 'icon', [240,243,248]),
    L('shortcuts', 'solid', [255,61,129], { src: 'assets/logos/mark/shortcuts.svg', full: 1 }),
    L('github', 'icon', [36,35,35]),
    L('cal-icloud', 'glass', 0, { src: 'assets/logos/cal-icloud.svg', full: 0 }),
    L('obsidian', 'icon', [48,44,84]),
    L('zapier', 'icon', [255,79,0]),
    L('', 'blank'),
    L('gemini', 'glass', 0, { src: 'assets/logos/mark/gemini.svg', full: 1 }),
    L('trello', 'icon', [0,82,204]),
    L('mcp', 'solid', [123,77,255], { src: 'assets/logos/mark/mcp.svg', full: 1 }),
    L('windsurf', 'icon', [18,26,24]),
    L('asana', 'icon', [240,243,248]),
    L('make', 'icon', [109,0,204]),
    L('outlook', 'glass', 0, { src: 'assets/logos/mark/outlook.svg', full: 1 }),
    L('figma', 'icon', [40,40,40]),
    L('copilot', 'solid', [47,107,255], { src: 'assets/logos/mark/copilot.svg', full: 1 }),
    L('webhooks', 'icon', [47,158,94]),
    L('cal-google', 'glass', 0, { src: 'assets/logos/cal-google.svg', full: 0 }),
    L('n8n', 'icon', [240,243,248]),
    L('', 'blank'),
    L('', 'blank'),
    L('claudecode', 'icon', [40,38,36]),
    L('google', 'glass', 0, { src: 'assets/logos/mark/google.svg', full: 1 }),
    L('caldav', 'icon', [91,107,132]),
    L('icloud', 'icon', [54,147,243]),
    L('api', 'icon', [24,23,22]),
    L('', 'blank'),
    L('imap', 'icon', [106,101,89]),
    L('', 'blank'),
    L('cal-outlook', 'glass', 0, { src: 'assets/logos/cal-outlook.svg', full: 0 }),
  ];
  const N = TILES.length;

  // parabolic arch helper for the phone preset: y = y0 + a * dx^2, sampled every `n` px
  function archPts(px, y0, aL, aR, x0, x1, n) {
    const out = [];
    for (let x = x0; x <= x1; x += (x1 - x0) / n) { const dx = x - px; out.push([x, y0 + (dx < 0 ? aL : aR) * dx * dx]); }
    return out;
  }

  /* ---------- geometry presets (reference px) ---------- */
  const PRESETS = {
    desktop: {
      ref: 1440, size: 178, persp: 950, origin: [0.5, 0.3], peakX: 700, half: 820, zAmp: 110, ringMax: 38,
      pts: [[-150,1240],[-90,1090],[-30,1010],[40,873],[120,704],[210,540],[300,404],[410,275],[530,181],[620,141],[700,132],[780,143],[860,175],[940,230],[1020,306],[1080,377],[1150,476],[1280,625],[1410,775],[1540,925]],
      fall: [0.64, 900],     // min size factor, falloff distance
      pitch: 0.40,           // fixed by N, kept for reference
    },
    phone: {
      ref: 390, size: 88, persp: 700, origin: [0.5, 0.3], peakX: 180, half: 215, zAmp: 60, ringMax: 38,
      pts: archPts(180, 62, 0.0068, 0.0068, -150, 510, 14),
      fall: [0.62, 230],
      pitch: 0.4,
    },
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  /* ---------- build tile DOM ---------- */
  const rgb = (c, f = 1, add = 0) => `rgb(${clamp(c[0] * f + add, 0, 255) | 0},${clamp(c[1] * f + add, 0, 255) | 0},${clamp(c[2] * f + add, 0, 255) | 0})`;
  const el = (cls, tag = 'div') => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };

  function edgeStyle(def, nx, ny, kind) {
    // light from above-left-front; n is the in-plane outward normal of the strip
    const dot = nx * -0.32 + ny * -0.94;                 // +1 = faces the light
    const f = 0.50 + 0.50 * clamp((dot + 0.25) / 1.25, 0, 1);
    const hi = clamp((dot - 0.72) / 0.28, 0, 1);         // bright top rim
    if (kind === 'glass') {
      const a = 0.50 + 0.38 * f;
      return `linear-gradient(to bottom, rgba(150,190,235,${a * .55}) 0%, rgba(225,242,255,${a * .9}) 45%, rgba(255,255,255,${Math.min(1, a + .12)}) 100%)`;
    }
    const c = def.e;
    const base = rgb(c, 0.52 + 0.55 * f, hi * 70);
    const lit = rgb(c, 0.8 + 0.5 * f, 25 + hi * 90 + 18);
    const dark = rgb(c, 0.38 + 0.32 * f, 0);
    return `linear-gradient(to bottom, ${dark} 0%, ${base} 40%, ${lit} 100%)`;
  }

  function buildTile(def) {
    const kind = def.t === 'glass' || def.t === 'blank' ? 'glass' : 'solid';
    const page = PAGES[def.name], t = el('tile t-' + def.t, page ? 'a' : 'div');
    if (page) { t.href = page; t.tabIndex = -1; t.draggable = false; }
    const shd = el('shd'); t.appendChild(shd);

    // back
    const back = el('face f-back');
    if (kind === 'solid') back.style.background = rgb(def.e, 0.55);
    t.appendChild(back);

    // side strips: 4 flat + 4 corners x 3 facets
    const strips = [];
    const flat = BASE - 2 * R;
    strips.push({ phi: 0, px: 0, py: -BASE / 2, len: flat });
    strips.push({ phi: 90, px: BASE / 2, py: 0, len: flat });
    strips.push({ phi: 180, px: 0, py: BASE / 2, len: flat });
    strips.push({ phi: 270, px: -BASE / 2, py: 0, len: flat });
    const corners = [[1, -1, 0], [1, 1, 90], [-1, 1, 180], [-1, -1, 270]];  // cx sign, cy sign, start phi
    const half = BASE / 2 - R;
    const segLen = 2 * R * Math.tan(Math.PI / 12) + 0.6;
    for (const [sx, sy, p0] of corners) {
      for (let i = 0; i < 3; i++) {
        const phi = p0 + 15 + 30 * i, r = phi * Math.PI / 180;
        const nx = Math.sin(r), ny = -Math.cos(r);
        strips.push({ phi, px: sx * half + nx * (R - 0.3), py: sy * half + ny * (R - 0.3), len: segLen });
      }
    }
    for (const s of strips) {
      const r = s.phi * Math.PI / 180, nx = Math.sin(r), ny = -Math.cos(r);
      const e = el('edge');
      e.style.width = s.len + 'px'; e.style.height = DEPTH + 'px';
      e.style.marginLeft = (-s.len / 2) + 'px'; e.style.marginTop = (-DEPTH / 2) + 'px';
      e.style.background = edgeStyle(def, nx, ny, kind);
      e.style.transform = `translate3d(${s.px.toFixed(2)}px,${s.py.toFixed(2)}px,0) rotateZ(${s.phi}deg) rotateX(90deg)`;
      t.appendChild(e);
    }

    // front
    const front = el('face f-front');
    if (def.t === 'icon') {
      const img = el('hart', 'img'); img.src = def.src || `assets/logos/${def.name}.svg`; img.alt = ''; img.draggable = false; img.decoding = 'async';
      front.appendChild(img);
      if (!def.src) front.style.background = rgb(def.e);
    } else if (def.t === 'solid') {
      const c = def.e;
      front.style.background = `linear-gradient(160deg, ${rgb(c, 1.12, 18)} 0%, ${rgb(c, 1)} 48%, ${rgb(c, 0.78)} 100%)`;
      const img = el('hart white-mark', 'img'); img.src = def.src; img.alt = ''; img.draggable = false; img.decoding = 'async';
      img.className = 'hart white-mark' + (def.full ? '' : ' inset');
      front.appendChild(img);
    } else if (def.src) {
      const img = el('hart', 'img'); img.src = def.src; img.alt = ''; img.draggable = false; img.decoding = 'async';
      img.className = 'hart' + (def.full ? '' : ' inset');
      front.appendChild(img);
    }
    t.appendChild(front);
    root.appendChild(t);
    return t;
  }

  const boot = new IntersectionObserver((es) => { if (es[0].isIntersecting) { boot.disconnect(); go(); } }, { rootMargin: '1200px 0px' });
  boot.observe(sec);
  function go() {
  const nodes = TILES.map(buildTile);

  /* ---------- path ---------- */
  let P = null;          // current preset + sampled path
  let K = 1;             // scale: section width / ref
  let W = 0, H = 0;

  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return [0, 1].map(i => 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
  }

  function layout() {
    W = sec.clientWidth; H = sec.clientHeight;
    const phone = matchMedia('(max-width: 700px)').matches;
    const cfg = phone ? PRESETS.phone : PRESETS.desktop;
    K = W / cfg.ref;
    root.style.perspective = (cfg.persp * (phone ? 1 : K)) + 'px';
    root.style.perspectiveOrigin = `${cfg.origin[0] * 100}% ${cfg.origin[1] * 100}%`;
    const pts = cfg.pts.map(p => [p[0] * K, p[1] * (phone ? 1 : K)]);
    const xs = [], ys = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
      for (let s = 0; s < 40; s++) { const p = catmull(a, b, c, d, s / 40); xs.push(p[0]); ys.push(p[1]); }
    }
    xs.push(pts[pts.length - 1][0]); ys.push(pts[pts.length - 1][1]);
    const n = xs.length;
    const px0 = cfg.peakX * K;
    const sizeAt = x => cfg.size * (phone ? 1 : K) * (1 - (1 - cfg.fall[0]) * sstep(0, 1, Math.abs(x - px0) / (cfg.fall[1] * (phone ? 1 : K)))) ;
    // tile-density coordinate: dq = ds / size, normalised so the whole loop holds exactly N tiles
    const qc = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const ds = Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
      const sz = sizeAt((xs[i] + xs[i - 1]) / 2);
      qc[i] = qc[i - 1] + ds / sz;
    }
    const norm = N / qc[n - 1];
    for (let i = 0; i < n; i++) qc[i] *= norm;
    P = { cfg, phone, xs, ys, qc, n, px0, sizeAt };
    nodes.forEach(t => { t.style.setProperty('--tile', BASE + 'px'); });
  }

  function atQ(qv) {
    const { qc, xs, ys, n } = P;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (qc[mid] <= qv) lo = mid; else hi = mid; }
    const t = (qv - qc[lo]) / Math.max(1e-9, qc[hi] - qc[lo]);
    const x = xs[lo] + (xs[hi] - xs[lo]) * t, y = ys[lo] + (ys[hi] - ys[lo]) * t;
    const ang = Math.atan2(ys[hi] - ys[lo], xs[hi] - xs[lo]) * 180 / Math.PI;
    return [x, y, ang];
  }

  /* ---------- render ---------- */
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  const lastZ = new Array(N).fill(-1);
  const lastOp = new Array(N).fill(-1);
  const PERIOD = 150;     // seconds for one full loop (one tile slot every ~3.5 s)

  function render(time) {
    const { cfg, phone, px0, sizeAt } = P;
    const kk = phone ? 1 : K;
    const drift = (time / 1000 / PERIOD * N) % N;
    const [ox, oy] = [cfg.origin[0] * W, cfg.origin[1] * H];
    const persp = cfg.persp * (phone ? 1 : K);
    const bobT = time * 0.001;
    for (let i = 0; i < N; i++) {
      let qv = (i + drift + 0.5) % N;
      const [x0, y0, ang] = atQ(qv);
      const m = clamp((x0 - px0) / (cfg.half * kk), -1.25, 1.25);
      const am = Math.min(1, Math.abs(m));
      const f = sizeAt(x0);
      // twist: inward ring (ends turn edge-on) + a travelling wobble so neighbours differ
      const ring = 28 + (cfg.ringMax - 28) * Math.pow(am, 1.1);
      const tw = Math.sin(qv * 0.9 + 0.6) * 24 + Math.sin(qv * 2.1 + 2.0) * 8;
      let ry = Math.sign(m || 1) * ring + tw * (0.5 + 0.5 * (1 - am)) + ptr.x * 7;
      ry = clamp(ry, -54, 54);
      let rx = -13 + 12 * Math.sin(qv * 0.52 + 1.7) - ptr.y * 5 + Math.sin(bobT * 0.9 + i * 1.3) * 1.8;
      let rz = ang * 0.42 + 5 * Math.sin(qv * 1.3 + 0.4);
      let z = cfg.zAmp * kk * (1 - am * am);
      // pointer parallax + bend, gentle bob
      const dep = 0.45 + 0.55 * f / (cfg.size * kk);
      let y = y0 + Math.sin(bobT * 0.8 + i * 0.7) * 4 * kk * dep - ptr.y * 14 * dep * (1 - am * am) - ptr.y * 5;
      let x = x0 + ptr.x * 20 * dep;
      // keep the on-screen position/size exact even though z shifts the perspective scale
      const s = persp / (persp - z);
      const px = ox + (x - ox) / s, py = oy + (y - oy) / s;
      const sc = (f / BASE) / s;
      const tile = nodes[i];
      tile.style.transform = `translate3d(${px.toFixed(1)}px,${py.toFixed(1)}px,${z.toFixed(1)}px) rotateZ(${rz.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) scale3d(${sc.toFixed(4)},${sc.toFixed(4)},${sc.toFixed(4)})`;
      // shadow falls away from the peak (onto the tile below in the deck)
      const dir = clamp((x0 - px0) / (120 * kk), -1, 1);
      tile.firstChild.style.transform = `translate3d(${(dir * 46).toFixed(1)}px,${(26).toFixed(1)}px,${(-DEPTH / 2 - 3)}px)`;
      // ends fade out
      const op = sstep(-0.14 * W, 0.06 * W, x0) * (1 - sstep(0.93 * W, 1.11 * W, x0));
      const opr = Math.round(op * 100) / 100;
      if (opr !== lastOp[i]) { tile.style.opacity = opr; lastOp[i] = opr; tile.style.visibility = opr <= 0 ? 'hidden' : 'visible'; }
      const zi = 4000 - Math.round(Math.abs(x0 - px0) / 3);
      if (zi !== lastZ[i]) { tile.style.zIndex = zi; lastZ[i] = zi; }
    }
  }

  /* ---------- loop ---------- */
  let raf = 0, running = false, t0 = performance.now(), tAcc = 0, last = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(64, now - last); last = now; tAcc += dt;
    ptr.x += (ptr.tx - ptr.x) * 0.07; ptr.y += (ptr.ty - ptr.y) * 0.07;
    render(START + tAcc);
  }
  function start() { if (running || reduce) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
  function stop() { running = false; cancelAnimationFrame(raf); }

  const START = 38 * 1000;   // starting phase (s); tiles are visible in a nice arrangement here
  layout(); render(START);

  new IntersectionObserver(es => { es[0].isIntersecting ? start() : stop(); }, { threshold: 0 }).observe(sec);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { layout(); render(START + tAcc); }, 80); });
  if (!reduce) {
    sec.addEventListener('pointermove', e => {
      const r = sec.getBoundingClientRect();
      ptr.tx = clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
      ptr.ty = clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
    }, { passive: true });
    sec.addEventListener('pointerleave', () => { ptr.tx = 0; ptr.ty = 0; });
  }
  }
})();
