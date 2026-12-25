import { readFileSync } from "fs";
import { join } from "path";

/**
 * The "Connect your day" heading is focused by script, and after onboarding's
 * full page load that counts as :focus-visible. It must show neither the
 * outline nor the app-wide focus shadow.
 */
const css = readFileSync(
  join(process.cwd(), "src/styles/v3-overrides/connections-setup.css"),
  "utf8"
).replace(/\/\*[\s\S]*?\*\//g, "");

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
  ([, selectors, body]) => ({
    selectors: selectors.split(",").map((s) => s.trim()),
    body,
  })
);

const of = (selector: string) =>
  rules
    .filter((r) => r.selectors.includes(selector))
    .map((r) => r.body)
    .join("");

describe("connections setup heading focus", () => {
  it("draws no ring and no shadow", () => {
    const body = of(".needt-v3 .cs-title:focus-visible");
    expect(body).toMatch(/outline:\s*none/);
    expect(body).toMatch(/box-shadow:\s*none/);
    expect(body).not.toMatch(/outline:\s*\dpx/);
  });

  it("leaves the close button's ring", () => {
    expect(of(".needt-v3 .cs-close:focus-visible")).toMatch(/outline:\s*2px/);
  });
});
