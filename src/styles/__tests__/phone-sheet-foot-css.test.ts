/**
 * The footer that rides up at a lower detent stops short of the screen edge by
 * the sheet's own gap. Its backing has to run on to the edge, or a strip of the
 * sheet (and of the text scrolled under the bar) shows below it.
 */
import { readFileSync } from "fs";
import path from "path";

const css = readFileSync(
  path.join(process.cwd(), "src/styles/v3-overrides/motion.css"),
  "utf8"
);
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
};

describe("the riding sheet footer", () => {
  const below = rule(".needt-v3 .pk-sheet-foot.is-pinned::after");

  it("carries its own backing down past the gap and the home indicator", () => {
    expect(below).toContain("top: 100%");
    expect(below).toContain("background: inherit");
    expect(below).toContain(
      "height: calc(var(--pk-pop-gap, 0px) + var(--v3-sab, 0px))"
    );
  });

  it("adds no fixed or sticky layer at the edge (Safari 26 tints from those)", () => {
    expect(below).toContain("position: absolute");
    expect(below).not.toMatch(/fixed|sticky/);
  });
});
