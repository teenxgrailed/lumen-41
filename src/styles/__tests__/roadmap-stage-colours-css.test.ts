import { readFileSync } from "fs";
import { join } from "path";

import { STAGE_HUES } from "@/lib/needt3/roadmap-stages";

/*
 * The Roadmap's stage colours: every name has a fill, a deep shade and an ink;
 * the ink holds contrast on the page in both themes; the folder rules never mix
 * a stage colour with black (that is what made brown and olive).
 */
const root = join(__dirname, "..");
const css = readFileSync(
  join(root, "v3-overrides/roadmap-timeline.css"),
  "utf8"
);
const themes = readFileSync(join(root, "v3/themes.css"), "utf8");

const LIGHT_PAGE = "#fcfdfe";
const DARK_PAGE = "#202022";

function lum(hex: string) {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The hex a custom property is set to (first declaration), by plain text search. */
function hexOf(source: string, prop: string): string | undefined {
  const at = source.indexOf(`--${prop}:`);
  if (at < 0) return undefined;
  const rest = source.slice(at + prop.length + 3).trimStart();
  return /^#[0-9a-fA-F]{6}/.exec(rest)?.[0];
}
const token = (name: string) => hexOf(css, name);
/** The product's --hue-* fill a stage token points at. */
const FILL_TOKEN: Record<string, string> = {
  blue: "hue-blue",
  yellow: "hue-yellow",
  violet: "hue-violet",
  green: "hue-green",
  coral: "hue-orange",
  pink: "hue-pink",
};
const fillOf = (name: string) => hexOf(themes, FILL_TOKEN[name])!;

describe("Roadmap stage colours", () => {
  it.each([...STAGE_HUES])("%s has a fill, a deep shade and an ink", (name) => {
    expect(css).toContain(`--rt-${name}: var(--${FILL_TOKEN[name]})`);
    expect(token(`rt-${name}-deep`)).toBeDefined();
    expect(token(`rt-${name}-ink`)).toBeDefined();
    expect(css).toContain(`[data-rt-hue="${name}"]`);
  });

  it.each([...STAGE_HUES])(
    "%s: the ink reads on the light page (>= 3 for the big number and marks, >= 4.5 but yellow)",
    (name) => {
      const ratio = contrast(token(`rt-${name}-ink`)!, LIGHT_PAGE);
      expect(ratio).toBeGreaterThanOrEqual(name === "yellow" ? 3 : 4.5);
    }
  );

  it.each([...STAGE_HUES])(
    "%s: the fill reads on the dark page (>= 4.5)",
    (name) => {
      expect(contrast(fillOf(name), DARK_PAGE)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it("the folder rules never mix a stage colour with black", () => {
    const folder = css.slice(
      css.indexOf("the folders carry the stage colour themselves"),
      css.indexOf("papers without text")
    );
    expect(folder.length).toBeGreaterThan(200);
    expect(folder).not.toMatch(/#000\b|\bblack\b/);
  });
});
