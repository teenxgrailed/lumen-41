import type { Viewport } from "next";
import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

// The part of v3-entry.css these screens need; the app's frame has it all.
import "@/styles/auth-entry.css";

import { V3SignInRoute } from "@/components/needt3/auth/SignInRoute";

import { APP_NAME } from "@/lib/app-config";
import { getAuthOptions } from "@/lib/auth/auth-options";
import { safeCallbackPath } from "@/lib/auth/callback-url";
import { isPublicSignupEnabled } from "@/lib/auth/public-signup";
import { isSignInProviderId } from "@/lib/auth/sign-in-provider-ids";
import { areSignupsOpen } from "@/lib/auth/signups";
import { viewportLook } from "@/lib/needt3/look-boot";
import { requestLookCookie } from "@/lib/needt3/request-look";
import { requestPhoneUi } from "@/lib/needt3/request-phone-ui";
import { SIGN_IN_PAGE_TITLE } from "@/lib/needt3/section-titles";
import { signInCallbackFor } from "@/lib/students/offer";

import { viewport as baseViewport } from "../../metadata";

export const dynamic = "force-dynamic";

/* This page sits outside `(app)` on purpose. It is the first one a new person
   opens ("Start free" on needt.app), and the app's frame put every screen's
   code and styles in front of it: 1.1 MB, ten blank seconds on slow 4G. */

/** The same browser chrome as the app's frame (`(app)/layout.tsx`). */
export async function generateViewport(): Promise<Viewport> {
  const look = await requestLookCookie();
  return look ? { ...baseViewport, ...viewportLook(look) } : baseViewport;
}

export const metadata = {
  // The documented exception to "section name alone" (see SIGN_IN_PAGE_TITLE).
  title: { absolute: SIGN_IN_PAGE_TITLE },
  description: `Sign in to your ${APP_NAME} account`,
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    callbackUrl?: string;
    error?: string;
    provider?: string;
    /** "student": needt.app/students; opens Plan with the student price. */
    plan?: string;
    /** "signup": the needt.app sign-up links open the create-account form. */
    mode?: string;
    /** "1": the add-email link or form sent the person here because the
        session they hold was refused. Show the form instead of bouncing them
        back to where they came from, which would loop. */
    reauth?: string;
  }>;
}) {
  // Check if user is already signed in
  const authOptions = await getAuthOptions();
  const session = await getServerSession(authOptions);

  const params = await searchParams;
  const { error, provider } = params;
  const callbackUrl = signInCallbackFor(params.plan, params.callbackUrl);

  if (session && params.reauth !== "1") {
    // Already signed in: go where the link was going, not always Calendar.
    redirect(safeCallbackPath(callbackUrl));
  }

  // The screen draws its own sky and scope. The phone gets its own face; the
  // server picks it for the first render the way the signed-in frame does
  // (cookie, Sec-CH-UA-Mobile, user agent).
  return (
    <V3SignInRoute
      callbackUrl={callbackUrl}
      error={error}
      startMode={params.mode === "signup" ? "signup" : undefined}
      providerIds={authOptions.providers.map((p) => p.options?.id ?? p.id)}
      signupOpen={(await areSignupsOpen()) && (await isPublicSignupEnabled())}
      autoProvider={isSignInProviderId(provider) ? provider : undefined}
      {...await requestPhoneUi()}
    />
  );
}
