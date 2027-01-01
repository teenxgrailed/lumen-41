import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { missedConnectAiPath } from "@/services/onboarding/connect-ai-offer";

import { HomeScreen } from "@/components/needt3/home/HomeScreen";
import { OnboardingResumeProvider } from "@/components/needt3/home/OnboardingResumeBanner";

import { getAuthOptions } from "@/lib/auth/auth-options";
import {
  dayFocusEnabled,
  homeEveningEnabled,
  homeV2Enabled,
} from "@/lib/feature-flags";
import { logger } from "@/lib/logger";
import { sectionMetadata } from "@/lib/needt3/section-titles";
import {
  BANNER_DISMISSED_COOKIE,
  RESUMED_COOKIE,
  type TodayGuard,
  todayOnboardingGuard,
} from "@/lib/onboarding/entry";

const LOG_SOURCE = "TodayPage";

export const metadata = sectionMetadata("today");

export const dynamic = "force-dynamic";

/** Never lets the guard stand between a person and Today. */
async function guardFor(userId: string | undefined): Promise<TodayGuard> {
  if (!userId) return { kind: "none" };
  try {
    const jar = await cookies();
    return await todayOnboardingGuard(userId, {
      resumed: jar.has(RESUMED_COOKIE),
      dismissed: jar.has(BANNER_DISMISSED_COOKIE),
    });
  } catch (error) {
    logger.warn(
      "Onboarding guard skipped",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return { kind: "none" };
  }
}

/** The three-block Home (`home_v2`); a failed read is the current Home. */
async function homeV2For(userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  try {
    return await homeV2Enabled(userId);
  } catch (error) {
    logger.warn(
      "home_v2 flag read failed, using the current Home",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return false;
  }
}

/** "Week by project" (`day_focus`); a failed read hides it. */
async function dayFocusFor(userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  try {
    return await dayFocusEnabled(userId);
  } catch (error) {
    logger.warn(
      "day_focus flag read failed, hiding Week by project",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return false;
  }
}

/** Tomorrow on an empty evening; a failed read keeps "Nothing open". */
async function eveningFor(userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  try {
    return await homeEveningEnabled(userId);
  } catch (error) {
    logger.warn(
      "home_evening_tomorrow flag read failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return false;
  }
}

export default async function TodayPage() {
  const session = await getServerSession(await getAuthOptions());
  const userId = session?.user?.id;
  const [guard, missedOffer, v2, dayFocus, evening] = await Promise.all([
    guardFor(userId),
    userId ? missedConnectAiPath(userId, "/today") : null,
    homeV2For(session?.user?.id),
    dayFocusFor(session?.user?.id),
    eveningFor(session?.user?.id),
  ]);
  // Once: the resolver leaves a cookie, and the next visit gets the banner.
  if (guard.kind === "redirect") redirect(guard.to);
  // Once too: the screen spends the offer.
  if (missedOffer) redirect(missedOffer);
  return (
    <OnboardingResumeProvider
      href={guard.kind === "banner" ? guard.href : null}
    >
      <HomeScreen v2={v2} dayFocus={dayFocus} evening={evening} />
    </OnboardingResumeProvider>
  );
}
