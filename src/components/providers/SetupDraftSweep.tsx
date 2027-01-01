"use client";

import { useEffect } from "react";

import { useAppSession } from "@/components/providers/app-session-context";

import { sweepSetupDrafts } from "@/lib/onboarding/setup-drafts";

/** On every page: old setup answers leave this browser. Renders nothing. */
export function SetupDraftSweep() {
  const { status } = useAppSession();
  useEffect(() => {
    sweepSetupDrafts({ signedIn: status === "authenticated" });
  }, [status]);
  return null;
}
