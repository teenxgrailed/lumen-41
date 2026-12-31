import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import { claimConnectAiOffer } from "@/services/onboarding/connect-ai-offer";

import { ConnectAiScreen } from "@/components/needt3/auth/OnboardingMap";

import { APP_NAME } from "@/lib/app-config";
import { getAuthOptions } from "@/lib/auth/auth-options";
import { safeCallbackPath } from "@/lib/auth/callback-url";

export const dynamic = "force-dynamic";

export const metadata = { title: `Connect your AI · ${APP_NAME}` };

/**
 * "Connect your AI", once, after onboarding. Anybody it is not for goes
 * straight on to `next`.
 */
export default async function ConnectAiPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const next = safeCallbackPath((await searchParams).next);
  const session = await getServerSession(await getAuthOptions());
  const userId = session?.user?.id;
  if (!userId || !(await claimConnectAiOffer(userId))) redirect(next);
  return <ConnectAiScreen next={next} />;
}
