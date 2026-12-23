import { readFileSync } from "fs";
import { join } from "path";

import { PROJECT_PALETTE } from "@/lib/needt3/project-color";
import {
  PAGE_BACKGROUNDS,
  STAGE_COLOURS,
  type ThemeSide,
  contrast,
  hexToLch,
  parseColour,
  roadmapPaletteStyle,
  roadmapTones,
  stagePaletteStyle,
} from "@/lib/needt3/roadmap-palette";

/*
 * One rule gives every project colour its roadmap tones. These tests run the
 * rule over the whole palette, the five swatch tokens and the awkward custom
 * colours (very light, very dark, neon, grey, unparseable), on both sides.
 */
const SWATCHES = [
  "var(--accent)",
  "var(--info)",
  "var(--success)",
  "var(--destructive)",
  "var(--text-muted)",
];
const EXTREMES = [
  "#000000",
  "#ffffff",
  "#808080",
  "#fffacd",
  "#ffff00",
  "#00ff00",
  "#ff00ff",
  "#ff0000",
  "#0000ff",
  "#1a0033",
  "#fff5e6",
  "#ffd1dc",
  "#f0f",
  "rgb(214, 95, 163)",
  "hsl(24 70% 50%)",
  "oklch(0.7 0.15 150)",
  "not a colour",
  "",
  null,
  undefined,
];
const ALL: (string | null | undefined)[] = [
  ...PROJECT_PALETTE,
  ...SWATCHES,
  ...EXTREMES,
  ...STAGE_COLOURS,
];
const SIDES: ThemeSide[] = ["light", "dark"];

const HEX = /^#[0-9a-f]{6}$/;
const label = (c: string | null | undefined) => String(c);

describe("roadmapTones: contrast", () => {
  it.each(SIDES)("keeps ink >= 4.5:1 on every page (%s)", (side) => {
    for (const colour of ALL) {
      const t = roadmapTones(colour, side);
      for (const page of PAGE_BACKGROUNDS[side]) {
        expect({
          colour: label(colour),
          page,
          ok: contrast(t.ink, page) >= 4.5,
        }).toEqual({ colour: label(colour), page, ok: true });
      }
    }
  });

  it.each(SIDES)(
    "keeps the essential marks >= 3:1 on every page (%s)",
    (side) => {
      for (const colour of ALL) {
        const t = roadmapTones(colour, side);
        for (const bg of PAGE_BACKGROUNDS[side]) {
          expect({
            colour: label(colour),
            bg,
            ok: contrast(t.mark, bg) >= 3,
          }).toEqual({ colour: label(colour), bg, ok: true });
        }
      }
    }
  );
});

describe("roadmapTones: shape", () => {
  it.each(SIDES)("returns valid hex everywhere (%s)", (side) => {
    for (const colour of ALL) {
      for (const v of Object.values(roadmapTones(colour, side))) {
        expect(v).toMatch(HEX);
      }
    }
  });

  it.each(SIDES)(
    "orders the strength: current > next > waiting > done (%s)",
    (side) => {
      for (const colour of [...PROJECT_PALETTE, ...SWATCHES]) {
        const t = roadmapTones(colour, side);
        const c = (hex: string) => hexToLch(hex).c;
        expect(c(t.curFill)).toBeGreaterThan(c(t.nxtFill));
        expect(c(t.nxtFill)).toBeGreaterThan(c(t.waitFill));
        expect(c(t.waitFill)).toBeGreaterThan(c(t.doneFill));
        // lighter in the light theme, darker in the dark one, step by step
        const l = (hex: string) => hexToLch(hex).l;
        const dir = side === "light" ? 1 : -1;
        expect((l(t.nxtFill) - l(t.curFill)) * dir).toBeGreaterThan(0);
        expect((l(t.waitFill) - l(t.nxtFill)) * dir).toBeGreaterThan(0);
        expect((l(t.doneFill) - l(t.waitFill)) * dir).toBeGreaterThan(0);
      }
    }
  );

  it.each(SIDES)(
    "keeps a trace of the hue in the waiting tone, so no folder is plain grey (%s)",
    (side) => {
      for (const colour of PROJECT_PALETTE) {
        const t = roadmapTones(colour, side);
        for (const hex of [t.waitFill, t.waitDeep]) {
          const [r, g, b] = [1, 3, 5].map((i) =>
            parseInt(hex.slice(i, i + 2), 16)
          );
          expect({ colour, side, hex, grey: r === g && g === b }).toEqual({
            colour,
            side,
            hex,
            grey: false,
          });
        }
      }
    }
  );

  it("keeps every tone near the hue it was given", () => {
    const diff = (a: number, b: number) => {
      const d = Math.abs(a - b) % 360;
      return Math.min(d, 360 - d);
    };
    for (const side of SIDES) {
      for (const colour of PROJECT_PALETTE) {
        const src = parseColour(colour, side);
        if (!src) throw new Error(colour);
        const t = roadmapTones(colour, side);
        for (const [key, hex] of Object.entries(t)) {
          const p = hexToLch(hex);
          // a pale tone has too little chroma for its hue to survive 8-bit rounding
          if (p.c < 0.02) continue;
          expect({
            side,
            colour,
            key,
            near: diff(p.h, src.h) <= 28,
          }).toEqual({ side, colour, key, near: true });
        }
      }
    }
  });

  it("treats a grey or unparseable colour as one cool slate hue", () => {
    for (const colour of [
      "#808080",
      "var(--text-muted)",
      "not a colour",
      null,
    ]) {
      const t = roadmapTones(colour, "light");
      expect(hexToLch(t.curFill).c).toBeLessThan(0.06);
    }
  });
});

describe("roadmapPaletteStyle", () => {
  it("sets both sides' tones as custom properties", () => {
    const s = roadmapPaletteStyle("#d1622a") as Record<string, string>;
    const light = roadmapTones("#d1622a", "light");
    const dark = roadmapTones("#d1622a", "dark");
    expect(s["--rt-l-cur-fill"]).toBe(light.curFill);
    expect(s["--rt-l-ink"]).toBe(light.ink);
    expect(s["--rt-d-cur-fill"]).toBe(dark.curFill);
    expect(s["--rt-d-mark"]).toBe(dark.mark);
    expect(Object.keys(s)).toHaveLength(20);
  });

  it("hands back the same object for the same colour", () => {
    expect(roadmapPaletteStyle("#5b8def")).toBe(roadmapPaletteStyle("#5b8def"));
  });
});

describe("stage colours", () => {
  const diff = (a: number, b: number) => {
    const d = Math.abs(a - b) % 360;
    return Math.min(d, 360 - d);
  };

  it("gives neighbours clearly different hues and starts over after the last", () => {
    const hues = STAGE_COLOURS.map((c) => parseColour(c)?.h ?? NaN);
    hues.forEach((h, i) =>
      expect(diff(h, hues[(i + 1) % hues.length])).toBeGreaterThan(40)
    );
    expect(stagePaletteStyle(STAGE_COLOURS.length)).toBe(stagePaletteStyle(0));
    expect(stagePaletteStyle(1)).not.toBe(stagePaletteStyle(0));
  });

  it.each(SIDES)("stays coloured but muted in every state (%s)", (side) => {
    for (const colour of STAGE_COLOURS) {
      const t = roadmapTones(colour, side);
      for (const hex of [t.curFill, t.nxtFill, t.waitFill, t.doneFill]) {
        const { c } = hexToLch(hex);
        expect(c).toBeGreaterThan(0.04);
        expect(c).toBeLessThan(0.13);
      }
    }
  });

  it("has no dark folder on the light page", () => {
    for (const colour of STAGE_COLOURS) {
      const t = roadmapTones(colour, "light");
      for (const hex of [t.curDeep, t.nxtDeep, t.waitDeep, t.doneDeep]) {
        expect(hexToLch(hex).l).toBeGreaterThan(0.65);
      }
    }
  });
});

describe("swatch tokens", () => {
  // The rule reads the swatches' values from a table; the stylesheet is the source.
  const tokens = readFileSync(
    join(__dirname, "../../../styles/needt-ds-tokens.css"),
    "utf8"
  );
  const SIDE_VALUES: Record<ThemeSide, Record<string, string>> = {
    light: {
      "--accent": "oklch(0.567 0.199 262)",
      "--info": "oklch(0.75 0.16 70)",
      "--success": "oklch(0.55 0.17 145)",
      "--destructive": "oklch(0.58 0.24 28)",
    },
    dark: {
      "--accent": "oklch(0.752 0.13 253.6)",
      "--info": "oklch(0.70 0.16 70)",
      "--success": "oklch(0.60 0.17 145)",
      "--destructive": "oklch(0.70 0.19 22)",
    },
  };

  it.each(SIDES)("matches the stylesheet (%s)", (side) => {
    for (const [name, value] of Object.entries(SIDE_VALUES[side])) {
      expect(tokens).toContain(`${name}: ${value}`);
      const parsed = parseColour(`var(${name})`, side);
      const parsedFromValue = parseColour(value, side);
      expect(parsed).not.toBeNull();
      expect(parsed?.l).toBeCloseTo(parsedFromValue?.l ?? -1, 2);
      expect(parsed?.c).toBeCloseTo(parsedFromValue?.c ?? -1, 2);
      expect(parsed?.h).toBeCloseTo(parsedFromValue?.h ?? -1, 0);
    }
  });
});
