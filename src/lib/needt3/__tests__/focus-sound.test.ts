import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_VOLUME,
  SOUNDS,
  SOUND_GROUPS,
  gainFor,
  isSound,
  needsHeadphones,
  soundKind,
  soundOf,
  trackUrl,
  volumeOf,
} from "../focus";

describe("the focus sounds", () => {
  it("reads the old saved choices", () => {
    expect(soundOf("noise")).toBe("brown");
    expect(soundOf("rain")).toBe("off");
    expect(soundOf("cafe")).toBe("off");
    expect(soundOf(undefined)).toBe("off");
    expect(soundOf("pink")).toBe("pink");
    expect(isSound("noise")).toBe(false);
  });

  it("has a small file for every lo-fi track and none for the noises", () => {
    for (const s of SOUNDS) {
      const url = trackUrl(s);
      if (!s.startsWith("lofi-")) {
        expect(url).toBeNull();
        continue;
      }
      expect(url).toBe(`/focus-sounds/${s}.m4a`);
      const file = join(process.cwd(), "public", url as string);
      expect(existsSync(file)).toBe(true);
      // Lazy-loaded, but still small: under 1 MB each.
      expect(statSync(file).size).toBeLessThan(1_000_000);
    }
  });

  it("credits every track and says CC0", () => {
    const { readFileSync } =
      jest.requireActual<typeof import("node:fs")>("node:fs");
    const credits = readFileSync(
      join(process.cwd(), "public/focus-sounds/CREDITS.md"),
      "utf8"
    );
    for (const s of SOUNDS.filter((x) => x.startsWith("lofi-")))
      expect(credits).toContain(`${s}.m4a`);
    expect(credits).toMatch(/CC0/);
  });

  it("keeps the new ids when saved, and lists every sound in one group", () => {
    for (const s of ["adhd", "pulse", "rainfall", "stream", "waves", "beta"])
      expect(soundOf(s)).toBe(s);
    const grouped = SOUND_GROUPS.flatMap((g) => g.items);
    expect([...grouped].sort()).toEqual([...SOUNDS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(SOUND_GROUPS[0].items).toEqual(["off"]);
  });

  it("knows which sounds are generated, which are tracks", () => {
    expect(soundKind("off")).toBe("off");
    expect(soundKind("adhd")).toBe("generated");
    expect(soundKind("lofi-rain")).toBe("track");
    expect(SOUNDS.filter(needsHeadphones)).toEqual(["beta"]);
  });
});

describe("the focus volume", () => {
  it("reads what is stored as a whole number 0..100", () => {
    expect(volumeOf(undefined)).toBe(DEFAULT_VOLUME);
    expect(volumeOf(null)).toBe(DEFAULT_VOLUME);
    expect(volumeOf("loud")).toBe(DEFAULT_VOLUME);
    expect(volumeOf(Number.NaN)).toBe(DEFAULT_VOLUME);
    expect(volumeOf("")).toBe(DEFAULT_VOLUME);
    expect(volumeOf(0)).toBe(0);
    expect(volumeOf(72.6)).toBe(73);
    expect(volumeOf("30")).toBe(30);
    expect(volumeOf(140)).toBe(100);
    expect(volumeOf(-5)).toBe(0);
  });

  it("gives the old levels at the default and never clips", () => {
    expect(gainFor("brown", DEFAULT_VOLUME)).toBeCloseTo(0.22);
    expect(gainFor("lofi-loop", DEFAULT_VOLUME)).toBeCloseTo(0.6);
    expect(gainFor("off", 100)).toBe(0);
    expect(gainFor("rainfall", 0)).toBe(0);
    for (const s of SOUNDS) expect(gainFor(s, 100)).toBeLessThanOrEqual(1);
  });

  it("gets louder as the slider goes up, on an audio taper", () => {
    const at = (v: number) => gainFor("pink", v);
    expect(at(25)).toBeLessThan(at(50));
    expect(at(50)).toBeLessThan(at(100));
    // Half the default slider is a quarter of the gain.
    expect(at(25) / at(50)).toBeCloseTo(0.25);
  });
});
