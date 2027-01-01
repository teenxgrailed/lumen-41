"use client";

import dynamic from "next/dynamic";

/* TEMPORARY review pages of /start (`?preview=`). Loaded only when asked for:
   imported plainly they put the whole app's stylesheet on the first page a
   new person opens. */
export const OnboardingMap = dynamic(() =>
  import("@/components/needt3/auth/OnboardingMap").then((m) => m.OnboardingMap)
);
export const KeepProPreview = dynamic(() =>
  import("@/components/needt3/auth/KeepProPreview").then(
    (m) => m.KeepProPreview
  )
);
