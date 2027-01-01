"use client";

/* SIGN IN, for real, on the v3 screen. The behaviour is what already ships in
   the v2 `SignInRoute` / `SignInForm`: NextAuth credentials, the register
   endpoint, whichever third-party providers are configured, the public-signup
   switch, password recovery and confirmation resend. Only the face is new. */
import * as React from "react";

import {
  type ClientSafeProvider,
  getProviders,
  getSession,
  signIn,
} from "next-auth/react";

import type { IconType } from "react-icons";

import { AGE_CONFIRM_REQUIRED_MESSAGE } from "@/lib/auth/age-confirmation-copy";
import { safeCallbackPath } from "@/lib/auth/callback-url";
import { oauthErrorMessage } from "@/lib/auth/oauth-error";
import {
  rememberPostAuthPath,
  takePostAuthPath,
} from "@/lib/auth/post-auth-path";
import {
  SIGN_IN_PROVIDERS,
  type SignInProviderId,
} from "@/lib/auth/sign-in-provider-ids";
import {
  SIGNUPS_CLOSED_CODE,
  signupsClosedMessage,
} from "@/lib/auth/signups-copy";
import { logger } from "@/lib/logger";
import { isIosApp, isStoreDistribution } from "@/lib/native";
import { browserLocale } from "@/lib/needt3/locale-defaults";
import type { PhoneUi } from "@/lib/needt3/phone-ui";
import {
  ONBOARDING_RESUME_PATH,
  isConsentPath,
  isOnboardingEntry,
} from "@/lib/onboarding/paths";
import { useStoreDistribution } from "@/lib/use-store-distribution";

import { brandGlyph, brandMonoGlyph } from "../brand";
import { AuthScope } from "./AuthScope";
import {
  type AuthMode,
  type AuthProvider,
  type AuthResult,
  AuthScreen,
} from "./AuthScreen";
import { IosSignIn } from "./IosSignIn";
import type { EmailCodeApi } from "./email-code-logic";
import { fetchPublicSignup, signupFlags } from "./public-signup-state";
import { forgetSentCode, readSentCode, rememberSentCode } from "./sent-code";
import { useAuthSteps } from "./use-auth-fields";
import { useGoogleOneTap } from "./use-google-one-tap";

const LOG_SOURCE = "needt3-signin";

/* Each provider's mark: full colour where it reads on any button, one colour
   (the button's text colour) where the brand allows its mark in black or
   white. */
const ICONS: Readonly<Record<SignInProviderId, IconType>> = {
  google: brandGlyph("google"),
  apple: brandMonoGlyph("apple"),
  github: brandMonoGlyph("github"),
  "azure-ad": brandGlyph("microsoft"),
  openai: brandMonoGlyph("chatgpt"),
  discord: brandMonoGlyph("discord"),
  twitter: brandMonoGlyph("x"),
  linkedin: brandGlyph("linkedin"),
};

/** The configured providers NextAuth reports, in our order, as buttons. */
export function configuredSignInProviders(
  available: Record<string, unknown> | null | undefined
): AuthProvider[] {
  if (!available) return [];
  return SIGN_IN_PROVIDERS.filter((p) => available[p.id]).map((p) => ({
    id: p.id,
    label: p.label,
    icon: ICONS[p.id],
  }));
}

/** Leaves the signed cookie a first OAuth sign-in needs (api/auth/age-confirm). */
async function confirmAge(): Promise<void> {
  const response = await fetch("/api/auth/age-confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmed: true }),
  });
  if (!response.ok) throw new Error("Could not record the confirmation");
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function V3SignInRoute({
  callbackUrl,
  error,
  autoProvider,
  startRecover = false,
  startMode,
  providerIds,
  signupOpen,
}: {
  callbackUrl?: string;
  error?: string;
  /** Start this provider on load (the iOS app's sign-in sheet opens the page with it). */
  autoProvider?: string;
  /** Open on "Forgot your password?" (/auth/reset-password without a token). */
  startRecover?: boolean;
  /** `?mode=signup` (the needt.app links): open on the create-account form. */
  startMode?: "signup";
  /** What the server already knows, so the buttons are there from the first
      paint instead of arriving after the scripts. Left out: the page asks. */
  providerIds?: readonly string[];
  signupOpen?: boolean;
  /** The server's pick for the first render (`phoneUiFrom`). The card is the
      same at every width now; the page still passes it. */
  initialUi?: PhoneUi;
  /** The `needt-ui` cookie pinned a side. */
  uiForced?: boolean;
}) {
  const store = useStoreDistribution();
  const safeCallbackUrl = safeCallbackPath(callbackUrl);
  /* An OAuth return that would have made an account without the 16+ / Terms
     box lands here in sign-up, where the box is. */
  const [mode, setMode] = React.useState<AuthMode>(
    error === "AgeConfirmRequired" || startMode === "signup"
      ? "signup"
      : "login"
  );
  const [ageChecked, setAgeChecked] = React.useState(false);
  const age = React.useMemo(
    () => ({ checked: ageChecked, setChecked: setAgeChecked }),
    [ageChecked]
  );
  /* The two fields live here, above the face switch: crossing 700px keeps what
     was typed. */
  const [mail, setMail] = React.useState("");
  const [pass, setPass] = React.useState("");
  const fields = React.useMemo(
    () => ({ mail, pass, setMail, setPass }),
    [mail, pass]
  );
  /* ... and so do the flow's steps: recovery open, last refusal, touched. */
  const steps = useAuthSteps(undefined);
  const { setRecover } = steps;
  React.useEffect(() => {
    if (startRecover) setRecover("ask");
    // Once, on arrival: closing recovery afterwards must stay closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /* null until /api/auth/public-signup has answered: neither "Create one" nor
     the waitlist line is drawn before then. */
  const [allowSignup, setAllowSignup] = React.useState<boolean | null>(
    signupOpen ?? null
  );
  const [configured, setConfigured] = React.useState<readonly AuthProvider[]>(
    () =>
      configuredSignInProviders(
        Object.fromEntries((providerIds ?? []).map((id) => [id, true]))
      )
  );
  /* The iOS app shows its own sign-in (Apple, Google, email); "Continue with
     email" falls through to this page's form. Decided after mount, so the
     server render and the first client render agree. */
  const [iosApp, setIosApp] = React.useState(false);
  const [iosEmail, setIosEmail] = React.useState(false);
  const [providersLoaded, setProvidersLoaded] = React.useState(
    providerIds !== undefined
  );
  React.useEffect(() => {
    setIosApp(isIosApp());
  }, []);
  const [providerBusy, setProviderBusy] = React.useState<string | null>(null);
  /* Back from the provider (or restored from the back/forward cache): the
     page may come back exactly as it was left, its button still "Opening…".
     A button that was busy on the way out must be usable again. */
  React.useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setProviderBusy(null);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  /* An OAuth error in the address is a finished attempt, never a busy one. */
  React.useEffect(() => {
    if (error) setProviderBusy(null);
  }, [error]);
  const [resending, setResending] = React.useState(false);
  /* What this screen has to say that is not a refusal of the form: shown in
     the screen's own notice line. The sign-in pages raise no toast (the
     notice bridge drops them on /auth/*), so the answer lives here. */
  const [localNotice, setLocalNotice] = React.useState<string | null>(null);
  /* The answer to "Resend confirmation", under that button. */
  const [resendNote, setResendNote] = React.useState<string | null>(null);
  /** The address last typed, so "resend" has something to send to. */
  const typed = React.useRef("");
  /** A new account goes on to setup; a returning one to where it was going. */
  const dest = React.useRef(safeCallbackUrl);
  const newAccount = React.useRef(false);
  const leaving = React.useRef(false);

  /* A full load, not a router push: the session cookie is new and every server
     component on the way in has to see it. Done here, in the route that
     survives a face swap, and not only in the screen's `onDone`, which is
     skipped when the screen it belongs to has been replaced mid-request. */
  const leave = React.useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    // A returning person is going where the link went; only a new account
    // still has setup and confirmation ahead of it.
    // An app's permission page is opened now, so nothing opens it again later.
    if (!newAccount.current || isConsentPath(dest.current)) takePostAuthPath();
    window.location.href = dest.current;
  }, []);

  /* A deep link (a buy link from the landing) survives the detours that drop
     the callbackUrl: an OAuth sign-up, first-run setup, email confirmation. */
  React.useEffect(() => {
    rememberPostAuthPath(callbackUrl);
  }, [callbackUrl]);

  React.useEffect(() => {
    if (signupOpen === undefined) void fetchPublicSignup().then(setAllowSignup);
    if (providerIds !== undefined) return;
    void getProviders()
      .then((available: Record<string, ClientSafeProvider> | null) => {
        if (!available) return;
        setConfigured(configuredSignInProviders(available));
        setProvidersLoaded(true);
      })
      .catch((e: unknown) => {
        void logger.warn(
          "Could not load OAuth providers",
          { error: message(e) },
          LOG_SOURCE
        );
      });
    // Once, on arrival: the server's answer does not change under the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = React.useCallback(
    async (input: {
      mode: AuthMode;
      email: string;
      password: string;
    }): Promise<AuthResult> => {
      const email = input.email.trim().toLowerCase();
      typed.current = email;
      newAccount.current = input.mode === "signup";
      /* The server says which onboarding a new account gets; without an
         answer the resolver decides once the session exists. */
      dest.current = newAccount.current
        ? ONBOARDING_RESUME_PATH
        : safeCallbackUrl;

      if (input.mode === "signup") {
        if (!ageChecked) {
          return { ok: false, message: AGE_CONFIRM_REQUIRED_MESSAGE };
        }
        try {
          const response = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email,
              password: input.password,
              ageConfirmed: true,
              ...browserLocale(),
            }),
          });
          const body = (await response.json().catch(() => ({}))) as {
            error?: string;
            code?: string;
            next?: unknown;
          };
          if (typeof body.next === "string" && isOnboardingEntry(body.next))
            dest.current = body.next;
          if (!response.ok) {
            if (response.status === 409) return { ok: false, reason: "taken" };
            /* The server words a closed registration for the website; a store
               build names no website. */
            return {
              ok: false,
              message:
                body.code === SIGNUPS_CLOSED_CODE
                  ? signupsClosedMessage(isStoreDistribution())
                  : body.error || "Could not create the account.",
            };
          }
        } catch (e) {
          void logger.error(
            "Registration failed",
            { error: message(e) },
            LOG_SOURCE
          );
          return { ok: false, network: true };
        }
      }

      try {
        const result = await signIn("credentials", {
          email,
          password: input.password,
          redirect: false,
          callbackUrl: safeCallbackUrl,
        });
        if (result?.error) {
          if (input.mode === "signup") {
            setMode("login");
            /* Register answers the same for a new and a taken address (no
               account enumeration), so this may not claim one was made. */
            return {
              ok: false,
              message:
                "Sign in below. Had an account already? Use its password, or reset it.",
            };
          }
          return { ok: false, reason: "wrong" };
        }
      } catch (e) {
        void logger.error("Sign in failed", { error: message(e) }, LOG_SOURCE);
        return { ok: false, network: true };
      }
      leave();
      return { ok: true };
    },
    [safeCallbackUrl, leave, ageChecked]
  );

  const recover = React.useCallback(async (email: string) => {
    typed.current = email.trim().toLowerCase();
    try {
      /* The server answers the same whether or not the account exists. */
      const response = await fetch("/api/auth/reset-password/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: typed.current }),
      });
      if (response.status === 429) return "limited" as const;
      return response.ok;
    } catch (e) {
      void logger.error(
        "Password reset request failed",
        { error: message(e) },
        LOG_SOURCE
      );
      return false;
    }
  }, []);

  const resend = React.useCallback(async () => {
    if (!typed.current) {
      setResendNote("Enter your email first.");
      return;
    }
    setResending(true);
    setResendNote(null);
    try {
      const response = await fetch("/api/auth/email-verification/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: typed.current }),
      });
      if (!response.ok) throw new Error("Could not send verification email");
      setResendNote(
        "If the account needs confirmation, an email is on its way."
      );
    } catch (e) {
      void logger.error(
        "Email verification resend failed",
        { error: message(e) },
        LOG_SOURCE
      );
      setResendNote("Could not send the confirmation email. Try again.");
    } finally {
      setResending(false);
    }
  }, []);

  const startProvider = React.useCallback(
    (id: string) => {
      setProviderBusy(id);
      /* Ticked: leave the signed cookie that lets a first OAuth sign-in create
         the account. Not ticked (a returning person): the server decides. */
      const confirmed = ageChecked
        ? confirmAge().catch(() => undefined)
        : Promise.resolve();
      void confirmed
        .then(() => signIn(id, { callbackUrl: safeCallbackUrl }))
        .catch((e: unknown) => {
          void logger.error(
            "OAuth sign in failed",
            { provider: id, error: message(e) },
            LOG_SOURCE
          );
          setLocalNotice("Could not continue with that account.");
          setProviderBusy(null);
        });
    },
    [safeCallbackUrl, ageChecked]
  );

  /* Google One Tap: the ID token Google hands over is traded for a session by
     the `google-onetap` provider. A would-be new account without the 16+ box
     ticked waits here; ticking it sends the same token again. */
  const [oneTapError, setOneTapError] = React.useState<string | null>(null);
  const pendingCredential = React.useRef<string | null>(null);
  const oneTap = React.useCallback(
    async (credential: string) => {
      setOneTapError(null);
      setProviderBusy("google");
      try {
        const result = await signIn("google-onetap", {
          credential,
          redirect: false,
          callbackUrl: safeCallbackUrl,
        });
        if (!result?.error) {
          pendingCredential.current = null;
          /* The server says whether this sign-in made the account; the
             page's own mode proves nothing. */
          const session = await getSession().catch(() => null);
          newAccount.current = session?.newAccount === true;
          dest.current =
            newAccount.current && !isConsentPath(safeCallbackUrl)
              ? ONBOARDING_RESUME_PATH
              : safeCallbackUrl;
          leave();
          return;
        }
        if (result.error === "AgeConfirmRequired") {
          pendingCredential.current = credential;
          setMode("signup");
        }
        setOneTapError(result.error);
      } catch (e) {
        void logger.error(
          "Google One Tap sign in failed",
          { error: message(e) },
          LOG_SOURCE
        );
        setLocalNotice("Could not continue with that account.");
      }
      setProviderBusy(null);
    },
    [safeCallbackUrl, leave]
  );
  useGoogleOneTap({ enabled: !iosApp, onCredential: oneTap });
  React.useEffect(() => {
    const credential = pendingCredential.current;
    if (!ageChecked || !credential) return;
    pendingCredential.current = null;
    void confirmAge()
      .then(() => oneTap(credential))
      .catch(() => setLocalNotice("Could not record the confirmation."));
  }, [ageChecked, oneTap]);

  /* Sign in with a mailed code (email-code-service.ts): the main path under
     the providers; "Use password" opens the old email + password form. */
  const [usePassword, setUsePassword] = React.useState(false);
  const [sentAt, setSentAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    const sent = error ? null : readSentCode();
    if (!sent) return;
    typed.current = sent.email;
    setMail(sent.email);
    setMode(sent.signup ? "signup" : "login");
    setAgeChecked(sent.ageChecked);
    setSentAt(sent.at);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const emailCode = React.useMemo<EmailCodeApi>(
    () => ({
      usePassword,
      setUsePassword,
      sentAt,
      forget: forgetSentCode,
      send: async (email) => {
        try {
          const response = await fetch("/api/auth/email-code/request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
          });
          if (response.ok) {
            rememberSentCode({ email, signup: mode === "signup", ageChecked });
            return "sent";
          }
          if (response.status === 429) return "limited";
          if (response.status === 400) return "invalid";
          return "network";
        } catch (e) {
          void logger.error(
            "Email code request failed",
            { error: message(e) },
            LOG_SOURCE
          );
          return "network";
        }
      },
      verify: async ({ email, code, ageConfirmed }) => {
        try {
          const result = await signIn("email-code", {
            email,
            code,
            ageConfirmed: ageConfirmed ? "true" : "false",
            ...browserLocale(),
            redirect: false,
            callbackUrl: safeCallbackUrl,
          });
          if (result?.error === "AgeConfirmRequired") return "age";
          if (result?.error) return "wrong";
          forgetSentCode();
          /* The server says whether this sign-in made the account. */
          const session = await getSession().catch(() => null);
          newAccount.current = session?.newAccount === true;
          dest.current =
            newAccount.current && !isConsentPath(safeCallbackUrl)
              ? ONBOARDING_RESUME_PATH
              : safeCallbackUrl;
          /* Leave from here, as One Tap does: the code form's own `onDone`
             is skipped when its screen was swapped (phone/desktop face) or
             unmounted while the request was in flight, which left a fresh
             sign-in form on a session that already existed. */
          leave();
          return "ok";
        } catch (e) {
          void logger.error(
            "Email code sign in failed",
            { error: message(e) },
            LOG_SOURCE
          );
          return "network";
        }
      },
    }),
    [usePassword, sentAt, mode, ageChecked, safeCallbackUrl, leave]
  );

  /* Opened by the iOS app's sign-in sheet with `?provider=`: go straight to
     that provider once it is known to be configured. Not after an error, so a
     refusal does not loop. */
  const autoStarted = React.useRef(false);
  React.useEffect(() => {
    if (!autoProvider || error || autoStarted.current || !providersLoaded) {
      return;
    }
    if (!configured.some((p) => p.id === autoProvider)) return;
    autoStarted.current = true;
    startProvider(autoProvider);
  }, [autoProvider, error, providersLoaded, configured, startProvider]);

  if (iosApp && !iosEmail) {
    return (
      <AuthScope>
        <IosSignIn
          configured={providersLoaded ? configured.map((p) => p.id) : null}
          onEmail={() => setIosEmail(true)}
        />
      </AuthScope>
    );
  }

  return (
    <AuthScope>
      <AuthScreen
        mode={mode}
        onMode={setMode}
        onDone={leave}
        fields={fields}
        steps={steps}
        onSubmit={submit}
        onRecover={recover}
        providers={configured}
        emailCode={emailCode}
        age={age}
        providerBusy={providerBusy}
        onProvider={startProvider}
        notice={
          localNotice ??
          (oauthErrorMessage(oneTapError ?? error, store) || null)
        }
        {...signupFlags(allowSignup)}
        aside={
          <>
            <button
              type="button"
              className="ax-link auth-forgot"
              onClick={() => void resend()}
              disabled={resending}
            >
              {resending ? "Sending…" : "Resend confirmation"}
            </button>
            {resendNote ? (
              <p className="auth-recover-resend" role="status">
                {resendNote}
              </p>
            ) : null}
          </>
        }
      />
    </AuthScope>
  );
}
