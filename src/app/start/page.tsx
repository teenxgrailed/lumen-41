import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import { Ob3Flow } from "@/components/onboarding/Ob3Flow";
import {
  KeepProPreview,
  OnboardingMap,
} from "@/components/onboarding/StartPreviews";
import { EARLY_TAP_SCRIPT } from "@/components/onboarding/ob3-early-tap";
import {
  ACCOUNT_STEP_INDEX,
  STEPS3,
  isStep,
  stepFromAddress,
} from "@/components/onboarding/ob3-steps";
import { WhenReady } from "@/components/providers/WorkspaceProvider";

import { APP_NAME } from "@/lib/app-config";
import { getAuthOptions } from "@/lib/auth/auth-options";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export const metadata = {
  title: `Plan your week · ${APP_NAME}`,
  description:
    "Tell Needt what fills your week and see the plan before you make an account.",
};

/**
 * The 19-screen onboarding. Public: the first half runs before there is an
 * account. A signed-in visitor (back from Apple/Google, or someone who already
 * has an account) is carried past the account screens.
 */
export default async function StartPage({
  searchParams,
}: {
  searchParams: Promise<{
    step?: string;
    preview?: string;
    plan?: string;
    state?: string;
  }>;
}) {
  const { step: asked, preview, plan, state } = await searchParams;
  const step = stepFromAddress(asked);
  // TEMPORARY review page (auth redo, 2026-11-20): the proposed five-step map.
  if (preview === "map") return <OnboardingMap step={step} plan={plan} />;
  // TEMPORARY review page: the Keep Pro card with fixed facts.
  if (preview === "keep") return <KeepProPreview state={state} />;
  const session = await getServerSession(await getAuthOptions());
  const userId = session?.user?.id ?? null;
  // Every screen after "account" needs one; without it the flow resumes there.
  if (!userId && isStep(step) && STEPS3.indexOf(step) > ACCOUNT_STEP_INDEX) {
    redirect("/start?step=account");
  }
  const user = userId
    ? await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, emailVerified: true },
      })
    : null;
  /* An account that signed in without an address (X) has no mail to wait
     for: the app's own gate asks for one ("Add your email"), and Today brings
     the person back here once it is confirmed. */
  if (user && !user.email) redirect("/today");
  const flow = (
    <Ob3Flow
      session={
        userId
          ? {
              userId,
              verified: Boolean(user?.emailVerified),
              email: user?.email ?? null,
            }
          : null
      }
      startStep={step}
    />
  );
  /* An account's own screens write in its workspace, so they wait for it. */
  if (userId && isStep(step) && STEPS3.indexOf(step) >= ACCOUNT_STEP_INDEX)
    return <WhenReady>{flow}</WhenReady>;
  return (
    <>
      {/* The page is readable before its script runs: a tap on the button in
          between is kept, and the flow goes on from it. */}
      <script dangerouslySetInnerHTML={{ __html: EARLY_TAP_SCRIPT }} />
      {flow}
    </>
  );
}
