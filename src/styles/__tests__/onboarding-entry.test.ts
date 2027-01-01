/**
 * /start loads a part of the app's stylesheet. The part keeps the order of the
 * whole, and holds the sheets of every shared class the flow puts on screen.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const STYLES = join(__dirname, "..");
const read = (f: string) => readFileSync(join(STYLES, f), "utf8");
const imports = (f: string) =>
  [...read(f).matchAll(/^@import "\.\/(.+?)";/gm)].map((m) => m[1]);

/* The query keeps a part's sheets apart from the app's own (see the entry). */
const partOf = (f: string) =>
  imports(f).map((x) => {
    expect(x).toMatch(/\.css\?[a-z]+$/);
    return x.replace(/\?.*$/, "");
  });

const whole = imports("v3-entry.css").flatMap((f) =>
  f === "v3/index.css" ? imports(f).map((x) => `v3/${x}`) : [f]
);
/** Every class a set of sheets names. */
const named = (files: string[]) =>
  new Set(
    files.flatMap((f) =>
      [...read(f).matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1])
    )
  );
const part = partOf("onboarding-entry.css");

it("is a part of v3-entry.css in the same order", () => {
  expect(part.length).toBeGreaterThan(10);
  expect(whole.filter((f) => part.includes(f))).toEqual(part);
});

it("holds every sheet that styles a shared class of the flow", () => {
  const files = [
    "needt3/auth/AgeConfirm.tsx",
    "needt3/paywall/WithdrawalWaiver.tsx",
    "needt3/phone/auth/BarStyleStep.tsx",
    "needt3/phone/menu/BarStylePicker.tsx",
    "needt3/scenes/PxSky.tsx",
  ];
  const classes = new Set(
    files.flatMap((f) =>
      [
        ...readFileSync(join(STYLES, "../components", f), "utf8").matchAll(
          /className=(?:"([^"]+)"|\{"([^"]+)")/g
        ),
      ].flatMap((m) => (m[1] ?? m[2]).trim().split(/\s+/))
    )
  );
  const everywhere = named(whole);
  const here = named(part);
  const missing = [...classes].filter((c) => everywhere.has(c) && !here.has(c));
  expect(classes.size).toBeGreaterThan(10);
  expect(missing).toEqual([]);
});
