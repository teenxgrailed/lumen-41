/**
 * /start and the sign-in family load a part of the app's stylesheet. A part
 * keeps the order of the whole, and holds the sheets of every shared class its
 * pages put on screen.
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

const ENTRIES: [string, string[]][] = [
  [
    "onboarding-entry.css",
    [
      "needt3/auth/AgeConfirm.tsx",
      "needt3/paywall/WithdrawalWaiver.tsx",
      "needt3/phone/auth/BarStyleStep.tsx",
      "needt3/phone/menu/BarStylePicker.tsx",
      "needt3/scenes/PxSky.tsx",
    ],
  ],
  [
    "auth-entry.css",
    [
      "needt3/auth/AddEmailScreen.tsx",
      "needt3/auth/AgeConfirm.tsx",
      "needt3/auth/AuthScreen.tsx",
      "needt3/auth/AuthSky.tsx",
      "needt3/auth/CheckInboxScreen.tsx",
      "needt3/auth/ConfirmEmailRoute.tsx",
      "needt3/auth/DesktopCompleteRoute.tsx",
      "needt3/auth/DesktopHandoffRoute.tsx",
      "needt3/auth/EmailCodeBlock.tsx",
      "needt3/auth/IosSignIn.tsx",
      "needt3/auth/KeepProPreview.tsx",
      "needt3/auth/LinkFaces.tsx",
      "needt3/auth/OnboardingMap.tsx",
      "needt3/auth/TelegramSignIn.tsx",
    ],
  ],
];

describe.each(ENTRIES)("%s", (entry, files) => {
  const part = partOf(entry);

  it("is a part of v3-entry.css in the same order", () => {
    expect(part.length).toBeGreaterThan(10);
    expect(whole.filter((f) => part.includes(f))).toEqual(part);
  });

  it("holds every sheet that styles a class of its pages", () => {
    const everywhere = named(whole);
    const here = named(part);
    const classes = new Set(
      files.flatMap((f) =>
        [
          ...readFileSync(join(STYLES, "../components", f), "utf8").matchAll(
            /className=(?:"([^"]+)"|\{"([^"]+)")/g
          ),
        ].flatMap((m) => (m[1] ?? m[2]).trim().split(/\s+/))
      )
    );
    expect(classes.size).toBeGreaterThan(10);
    expect(
      [...classes].filter((c) => everywhere.has(c) && !here.has(c))
    ).toEqual([]);
  });
});

it("the app's frame never loads the sign-in part: it would win over the whole", () => {
  const scope = readFileSync(
    join(STYLES, "../components/needt3/auth/AuthScope.tsx"),
    "utf8"
  );
  expect(scope).not.toMatch(/^import "@\/styles\//m);
  for (const page of ["signin", "confirm-email", "desktop", "desktop-complete"])
    expect(
      readFileSync(join(STYLES, `../app/auth/${page}/page.tsx`), "utf8")
    ).toContain('import "@/styles/auth-entry.css";');
});
