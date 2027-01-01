"use client";

import { PxSky } from "@/components/needt3/scenes/PxSky";

/** Idle time before the sky stops drifting (the landing uses 12 s). */
export const OB3_SKY_REST_MS = 120_000;

/**
 * The app's own printed sky: the day's, or the night's while the week opens.
 * One at a time: the other one used to drift unseen underneath, which took
 * half of a slow phone's processor.
 */
export function Ob3Sky({ dark }: { dark: boolean }) {
  const small = typeof window !== "undefined" && window.innerWidth < 760;
  return (
    <div className="ob3-sky has-engine" aria-hidden="true">
      <div className={dark ? "ob3-px night" : "ob3-px day"}>
        <PxSky
          key={dark ? "night" : "day"}
          variant="a"
          horizon="cloudsea"
          interactive
          mood={dark ? "night" : "lavender"}
          dark={dark}
          fps={small ? 24 : 30}
          restMs={OB3_SKY_REST_MS}
        />
      </div>
    </div>
  );
}
