"use client";

import { useEffect } from "react";

import { useRouter } from "next/navigation";

/**
 * Loads the app's code while the person is still in the flow, so the calendar
 * opens from the cache. Rendered once there is an account and the plan is
 * being built: nothing on those screens waits for the network.
 */
export function WarmApp() {
  const router = useRouter();
  useEffect(() => {
    // After the screen's own entry has played: reading the code is real work.
    const t = setTimeout(() => router.prefetch("/calendar"), 1500);
    return () => clearTimeout(t);
  }, [router]);
  return null;
}
