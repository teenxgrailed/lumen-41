import { readFileSync } from "fs";
import { join } from "path";

/*
 * The Roadmap wears one colour, the project's. The tones arrive as custom
 * properties from roadmap-palette.ts; the stylesheet only maps them onto the
 * stage states. No fixed hue tokens remain.
 */
const css = readFileSync(
  join(__dirname, "..", "v3-overrides/roadmap-timeline.css"),
  "utf8"
);

describe("roadmap-timeline.css: one colour per roadmap", () => {
  it("maps the light and the dark tones", () => {
    expect(css).toContain("--rt-l-cur-fill");
    expect(css).toContain("--rt-d-cur-fill");
    expect(css).toContain('.needt-v3[data-theme="dark"]');
  });

  it("has a tone for each stage state", () => {
    for (const state of [
      '[data-rt-status="current"]',
      '[data-rt-status="next"]',
      '[data-rt-status="done"]',
      "[data-rt-empty-stage]",
    ]) {
      expect(css).toContain(state);
    }
  });

  it("keeps no per-stage hue tokens", () => {
    expect(css).not.toContain("data-rt-hue");
    expect(css).not.toMatch(/--rt-(blue|coral|violet|green|amber)/);
  });
});
