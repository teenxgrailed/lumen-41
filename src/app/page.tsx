import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import { missedConnectAiPath } from "@/services/onboarding/connect-ai-offer";

import { getAuthOptions } from "@/lib/auth/auth-options";
import { requestStartPath } from "@/lib/needt3/request-start-screen";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const authOptions = await getAuthOptions();
  const session = await getServerSession(authOptions);

  // The bare address, the installed app's start URL and the post-sign-in
  // default all land here, and only here is the choice made: the person's
  // "Open Needt on" setting (Last screen: where they left off in the last 8
  // hours, else Home). A URL anyone typed or linked never comes through this
  // page, so it is never redirected away.
  if (!session?.user?.id) redirect("/auth/signin");
  const start = await requestStartPath(session.user.id);
  redirect((await missedConnectAiPath(session.user.id, start)) ?? start);
}
