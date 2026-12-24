"use client";

import { useEffect, useRef } from "react";

/**
 * Run `onRestore` when the browser brings this page back from its
 * back/forward cache. A page left for the payment provider comes back exactly
 * as it was, so a button still saying "Opening checkout…" would stay off for
 * good unless its state is cleared here.
 */
export function usePageRestore(onRestore: () => void): void {
  const latest = useRef(onRestore);
  latest.current = onRestore;
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) latest.current();
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
}
