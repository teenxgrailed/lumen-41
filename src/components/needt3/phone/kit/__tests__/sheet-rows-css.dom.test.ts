/**
 * @jest-environment jsdom
 *
 * `.pk-act` names two things: a swipe button behind a row (Row.tsx) and a row
 * of the hold sheet (Hold.tsx). The swipe stylesheet stacks its buttons icon
 * over text; reaching the sheet rows it drew one on top of the other.
 */
import { readFileSync } from "fs";
import { join } from "path";

const css = readFileSync(
  join(process.cwd(), "src/styles/v3-overrides/phone-swipe.css"),
  "utf8"
).replace(/\/\*[\s\S]*?\*\//g, "");

// every selector that names the class `pk-act` exactly (not `pk-actions`),
// without its state: `:where(x)` matches what `x` matches
const selectors = [...css.matchAll(/([^{}]+)\{/g)]
  .flatMap((m) => m[1].split(","))
  .map((s) => s.trim())
  .filter((s) => /\.pk-act(?![\w-])/.test(s))
  .map((s) =>
    s
      .replace(/:where\(([^)]*)\)/g, "$1")
      .replace(/:(active|focus-visible|hover)/g, "")
      // either theme: the frame below is one of them
      .replace(/\[data-theme="[^"]*"\]/g, "")
  );

function frame(inner: string) {
  document.body.innerHTML = `<div class="needt-v3" data-theme="dark">${inner}</div>`;
}

it("styles the swipe buttons", () => {
  frame(
    '<div class="pk-actions"><button class="pk-act is-schedule"></button><button class="pk-act is-delete"></button></div>'
  );
  expect(selectors.length).toBeGreaterThan(0);
  for (const s of selectors)
    expect(document.querySelector(s)).toBeInstanceOf(HTMLButtonElement);
});

it("leaves the rows of the hold sheet alone", () => {
  frame(
    '<div class="pk-acts"><button class="pk-act"></button><button class="pk-act is-danger"></button></div>'
  );
  expect(selectors.filter((s) => document.querySelector(s))).toEqual([]);
});
