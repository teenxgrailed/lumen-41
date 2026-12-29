/**
 * The Roadmap's colours: ONE rule that turns a colour into every tone the screen
 * draws. Pure.
 *
 * Each stage has a colour of its own (`STAGE_COLOURS`, by position), muted: the
 * owner wanted different folders, only less saturated (22.12.2026). A project's row
 * in "All projects" takes the project's colour for its mark. Only the HUE is taken
 * from the colour; lightness and chroma are set per role in OKLCH, so every hue lands
 * on the same calm steps, and every state keeps its colour:
 *
 *   current  the fullest tone, still soft (chroma capped per hue)
 *   next     a step quieter
 *   wait     quieter again; also an empty stage
 *   done     the palest
 *   ink      the one dark (light page) or bright (dark page) tone that carries
 *            text and marks: the current number, node, tick and dots. Solved
 *            for contrast (>= 4.5:1 text), `mark` for essential marks (>= 3:1)
 *
 * Two corrections keep the steps clean: a light orange drifts toward salmon and a
 * dark yellow toward olive (and a dark lime too), so the hue is pulled back toward
 * amber / gold / green as lightness moves; and chroma is capped for pink, yellow
 * and lime so they do not shout. A colour with no chroma of its own (grey, black,
 * white, the muted swatch, anything unparseable) gets a cool slate hue at a low
 * chroma: neutrals always carry a trace of a hue, never plain grey.
 *
 * `roadmapPaletteStyle` (and `stagePaletteStyle`, by position) returns the CSS custom properties (both themes) that
 * roadmap-timeline.css maps onto the stage states; the proof that every tone holds
 * contrast lives in __tests__/roadmap-palette.test.ts.
 */
import type { CSSProperties } from "react";

export type ThemeSide = "light" | "dark";

/** The page colours the Roadmap sits on, per side (tokens in needt-ds-tokens/needt-themes). */
export const PAGE_BACKGROUNDS: Record<ThemeSide, readonly string[]> = {
  light: ["#ffffff", "#fcfdfe", "#f7f1e4"],
  dark: ["#121314", "#1e2021", "#2b2d2f"],
};

/* ---- colour maths ------------------------------------------------------------- */

interface Lch {
  l: number;
  c: number;
  h: number;
}

const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));
const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const norm = (h: number) => ((h % 360) + 360) % 360;
/** 1 at hue `centre`, falling to 0 at `width` degrees away (triangular). */
const bump = (h: number, centre: number, width: number) => {
  const d = Math.abs(((h - centre + 540) % 360) - 180);
  return Math.max(0, 1 - d / width);
};

const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (x: number) => {
  const c = clamp(x, 0, 1);
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
};

function rgbToLch(r: number, g: number, b: number): Lch {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(
    0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  );
  const m = Math.cbrt(
    0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  );
  const s = Math.cbrt(
    0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  );
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: L,
    c: Math.hypot(A, B),
    h: norm((Math.atan2(B, A) * 180) / Math.PI),
  };
}

/** Linear sRGB of an OKLCH colour, unclamped. */
function lchToLinear({ l, c, h }: Lch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

const inGamut = (lch: Lch) =>
  lchToLinear(lch).every((v) => v >= -0.0005 && v <= 1.0005);

/** The OKLCH colour as "#rrggbb": chroma is reduced (hue and lightness kept) until it fits sRGB. */
export function lchToHex(lch: Lch): string {
  let { c } = lch;
  if (!inGamut({ ...lch, c })) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut({ ...lch, c: mid })) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  return (
    "#" +
    lchToLinear({ ...lch, c })
      .map((v) => Math.round(fromLinear(v)).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function hexToLch(hex: string): Lch {
  const n = parseInt(hex.slice(1), 16);
  return rgbToLch((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * toLinear((n >> 16) & 255) +
    0.7152 * toLinear((n >> 8) & 255) +
    0.0722 * toLinear(n & 255)
  );
};

/** WCAG contrast ratio of two "#rrggbb" colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/* ---- reading the project's colour --------------------------------------------- */

/**
 * The design tokens a project swatch can name, as the hue and chroma they carry
 * (needt-ds-tokens.css; a test keeps these in step). `--text-muted` is a grey.
 */
const TOKENS: Record<ThemeSide, Record<string, Lch | null>> = {
  light: {
    "--accent": { l: 0.567, c: 0.199, h: 262 },
    "--info": { l: 0.75, c: 0.16, h: 70 },
    "--success": { l: 0.55, c: 0.17, h: 145 },
    "--destructive": { l: 0.58, c: 0.24, h: 28 },
    "--text-muted": null,
  },
  dark: {
    "--accent": { l: 0.752, c: 0.13, h: 253.6 },
    "--info": { l: 0.7, c: 0.16, h: 70 },
    "--success": { l: 0.6, c: 0.17, h: 145 },
    "--destructive": { l: 0.7, c: 0.19, h: 22 },
    "--text-muted": null,
  },
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [255 * f(0), 255 * f(8), 255 * f(4)];
}

/** A stored project colour as OKLCH, or null when it says no colour (unknown, grey token). */
export function parseColour(
  value: string | null | undefined,
  side: ThemeSide = "light"
): Lch | null {
  if (!value) return null;
  const v = value.trim();
  const token = /^var\(\s*(--[a-z-]+)\s*(?:,[^)]*)?\)$/i.exec(v);
  if (token) return TOKENS[side][token[1].toLowerCase()] ?? null;
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((ch) => ch + ch).join("");
    const n = parseInt(h.slice(0, 6), 16);
    return rgbToLch((n >> 16) & 255, (n >> 8) & 255, n & 255);
  }
  const rgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(
      v
    );
  if (rgb) return rgbToLch(+rgb[1], +rgb[2], +rgb[3]);
  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/i.exec(
    v
  );
  if (hsl) {
    const [r, g, b] = hslToRgb(+hsl[1], +hsl[2] / 100, +hsl[3] / 100);
    return rgbToLch(r, g, b);
  }
  const ok = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/i.exec(v);
  if (ok) return { l: ok[2] ? +ok[1] / 100 : +ok[1], c: +ok[3], h: +ok[4] };
  return null;
}

/* ---- the rule ------------------------------------------------------------------- */

/** Below this chroma a colour is a grey: it has no hue of its own to give. */
const GREY_CHROMA = 0.03;
/** A grey takes this hue (cool slate) at a low chroma. */
const GREY_HUE = 255;
const GREY_TONE_CHROMA = 0.03;

/** The most chroma a tone of this hue may carry: pink and lime are held back; yellow gets
 *  a little more, or it reads as tan. */
function chromaCap(h: number): number {
  return (
    0.113 -
    0.02 * bump(h, 350, 45) + // pink, magenta
    0.014 * bump(h, 92, 30) - // yellow
    0.018 * bump(h, 128, 30) // lime
  );
}

/** Where the hue is pulled back to as lightness moves (salmon, olive). */
function hueAt(h: number, l: number): number {
  let out = h;
  // a light orange turns salmon: lean it toward amber (a little already at the current tone)
  out += 9 * smooth((l - 0.6) / 0.3) * bump(h, 42, 30);
  // a pale amber turns tan: lean it toward butter
  out += 12 * smooth((l - 0.8) / 0.12) * bump(h, 70, 28);
  // a darker yellow turns olive: lean it toward gold
  out -= 24 * smooth((0.78 - l) / 0.26) * bump(h, 100, 34);
  // a darker lime turns olive too: lean it toward green
  out += 22 * smooth((0.78 - l) / 0.26) * bump(h, 125, 30);
  return norm(out);
}

export interface RoadmapTones {
  curFill: string;
  curDeep: string;
  nxtFill: string;
  nxtDeep: string;
  doneFill: string;
  doneDeep: string;
  waitFill: string;
  waitDeep: string;
  /** Text and marks: >= 4.5:1 on every page of this side. */
  ink: string;
  /** Essential marks (tick, node, dots): >= 3:1 on every page. */
  mark: string;
}

interface Role {
  l: number;
  /** Share of the hue's chroma budget. */
  c: number;
}

/** Lightness and chroma per role and side. The deep tone is the shaded back wall. */
const ROLES: Record<
  ThemeSide,
  Record<"cur" | "nxt" | "done" | "wait", { fill: Role; deep: Role }>
> = {
  light: {
    cur: { fill: { l: 0.745, c: 1 }, deep: { l: 0.675, c: 1 } },
    nxt: { fill: { l: 0.785, c: 0.88 }, deep: { l: 0.715, c: 0.9 } },
    wait: { fill: { l: 0.82, c: 0.74 }, deep: { l: 0.755, c: 0.78 } },
    done: { fill: { l: 0.855, c: 0.6 }, deep: { l: 0.795, c: 0.64 } },
  },
  dark: {
    cur: { fill: { l: 0.7, c: 1 }, deep: { l: 0.62, c: 1 } },
    nxt: { fill: { l: 0.655, c: 0.92 }, deep: { l: 0.58, c: 0.92 } },
    wait: { fill: { l: 0.615, c: 0.82 }, deep: { l: 0.54, c: 0.82 } },
    done: { fill: { l: 0.575, c: 0.68 }, deep: { l: 0.505, c: 0.68 } },
  },
};

/** Yellow and lime read olive as they darken: their tones stay lighter. */
const lightBoost = (h: number) =>
  0.1 * bump(h, 98, 45) + 0.03 * bump(h, 128, 25);

/**
 * Solve the lightness of a tone so it holds `target` contrast against every colour in
 * `against`: lighter on a dark page, darker on a light one. Hue and chroma are kept
 * (chroma is trimmed only where sRGB cannot hold it).
 */
function solveTone(
  side: ThemeSide,
  hue: number,
  chroma: number,
  against: readonly string[],
  target: number
): string {
  const step = side === "light" ? -0.004 : 0.004;
  let l = side === "light" ? 0.66 : 0.64;
  for (let i = 0; i < 260; i++) {
    const hex = lchToHex({ l, c: chroma, h: hueAt(hue, l) });
    if (against.every((bg) => contrast(hex, bg) >= target)) return hex;
    l += step;
  }
  return lchToHex({ l: side === "light" ? 0.2 : 0.95, c: chroma, h: hue });
}

/** Every tone of a project's colour on one side (light or dark page). */
export function roadmapTones(
  colour: string | null | undefined,
  side: ThemeSide
): RoadmapTones {
  const src = parseColour(colour, side);
  const grey = !src || src.c < GREY_CHROMA;
  const hue = grey ? GREY_HUE : src.h;
  // the budget: the hue's cap, never the project's own chroma (only its hue is taken);
  // a grey carries a small fixed trace of a hue instead
  const budget = grey ? GREY_TONE_CHROMA : chromaCap(hue);

  const r = ROLES[side];
  const boost = grey ? 0 : lightBoost(hue) * (side === "light" ? 1 : 1.2);
  // the boost shrinks toward white, so a pale yellow keeps its step from the next one
  const tone = (role: Role) => {
    const room = side === "light" ? clamp((0.97 - role.l) / 0.225, 0, 1) : 1;
    const l = clamp(role.l + boost * room, 0, 0.97);
    return lchToHex({ l, c: budget * role.c, h: hueAt(hue, l) });
  };
  const pages = PAGE_BACKGROUNDS[side];
  const inkChroma = budget * (side === "light" ? 0.95 : 0.85);
  return {
    curFill: tone(r.cur.fill),
    curDeep: tone(r.cur.deep),
    nxtFill: tone(r.nxt.fill),
    nxtDeep: tone(r.nxt.deep),
    doneFill: tone(r.done.fill),
    doneDeep: tone(r.done.deep),
    waitFill: tone(r.wait.fill),
    waitDeep: tone(r.wait.deep),
    ink: solveTone(side, hue, inkChroma, pages, 4.7),
    mark: solveTone(side, hue, inkChroma, pages, 3.2),
  };
}

const KEYS: Record<keyof RoadmapTones, string> = {
  curFill: "cur-fill",
  curDeep: "cur-deep",
  nxtFill: "nxt-fill",
  nxtDeep: "nxt-deep",
  doneFill: "done-fill",
  doneDeep: "done-deep",
  waitFill: "wait-fill",
  waitDeep: "wait-deep",
  ink: "ink",
  mark: "mark",
};

/**
 * The custom properties for a roadmap of this colour, both themes at once
 * (`--rt-l-*` light, `--rt-d-*` dark); roadmap-timeline.css picks the side.
 */
export function roadmapPaletteStyle(
  colour: string | null | undefined
): CSSProperties {
  const key = colour ?? "";
  const hit = STYLE_CACHE.get(key);
  if (hit) return hit;
  const out: Record<string, string> = {};
  for (const [side, prefix] of [
    ["light", "--rt-l-"],
    ["dark", "--rt-d-"],
  ] as const) {
    const tones = roadmapTones(colour, side);
    for (const k of Object.keys(KEYS) as (keyof RoadmapTones)[]) {
      out[prefix + KEYS[k]] = tones[k];
    }
  }
  // a roadmap names a handful of colours: remember them (the same object also keeps React's style diff quiet)
  if (STYLE_CACHE.size > 200) STYLE_CACHE.clear();
  const style = out as CSSProperties;
  STYLE_CACHE.set(key, style);
  return style;
}

const STYLE_CACHE = new Map<string, CSSProperties>();

/**
 * The colour of each stage by position: blue, yellow, violet, green, coral, pink, then
 * over again. Only the hue counts; the rule above sets how strong each tone is.
 */
export const STAGE_COLOURS = [
  "oklch(0.7 0.11 258)",
  "oklch(0.8 0.11 88)",
  "oklch(0.7 0.11 298)",
  "oklch(0.7 0.11 158)",
  "oklch(0.7 0.11 36)",
  "oklch(0.7 0.11 352)",
] as const;

/** The custom properties for the stage at a 0-based position. */
export function stagePaletteStyle(position: number): CSSProperties {
  return roadmapPaletteStyle(STAGE_COLOURS[position % STAGE_COLOURS.length]);
}
