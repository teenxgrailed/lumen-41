import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";

import { PrismaAdapter } from "@auth/prisma-adapter";

import { recordActivation } from "@/lib/activation-events";
import { requestUtm } from "@/lib/attribution-server";
import {
  accountLinkingGate,
  normalizeEmail,
  verifiedProviderEmail,
  withCaseInsensitiveEmailLookup,
} from "@/lib/auth/account-linking";
import { ageConfirmationGate } from "@/lib/auth/age-confirmation";
import { authSecret } from "@/lib/auth/auth-secret";
import { authenticateUser } from "@/lib/auth/credentials-provider";
import {
  AGE_CONFIRM_REQUIRED_ERROR,
  EMAIL_CODE_PROVIDER,
  authorizeEmailCode,
} from "@/lib/auth/email-code-service";
import { withEncryptedAccountTokens } from "@/lib/auth/encrypting-adapter";
import {
  ONE_TAP_PROVIDER_ID,
  OneTapError,
  type OneTapUser,
  signInWithGoogleCredential,
} from "@/lib/auth/google-one-tap";
import { touchLastActive } from "@/lib/auth/last-active";
import {
  enforceSessionVersion,
  issueSessionVersion,
} from "@/lib/auth/session-version";
import {
  buildSignInProviders,
  crossSiteCallbackCookies,
  isProviderConfigured,
  readSignInProviderConfig,
} from "@/lib/auth/sign-in-providers";
import { oauthSignInGate } from "@/lib/auth/signups";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { ONBOARDING_RESUME_PATH } from "@/lib/onboarding/paths";
import { prisma } from "@/lib/prisma";
import {
  recordSignupSource,
  requestSignupSource,
} from "@/lib/signup-source-server";
import { markEmailVerifiedAndStartTrial } from "@/lib/trials/trial-service";
import { sendUmamiSignupCompleted } from "@/lib/umami-server";

// Define a type for our user with role
interface UserWithRole {
  id: string;
  name?: string;
  email?: string;
  image?: string;
  role?: string;
}

const LOG_SOURCE = "AuthOptions";

/* Owner decision: a session lasts 30 days and slides. With the JWT strategy
   NextAuth re-issues the cookie with a fresh 30-day expiry on every session
   read (each /api/auth/session call from the client), so an active person
   stays signed in and a device left idle for 30 days is signed out.
   `updateAge` only throttles database sessions; it is set for clarity. */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;

/**
 * Where a brand-new account lands: the resolver that picks `/start` or
 * `/setup` per user from the `onboarding_v3` flag.
 */
export const NEW_ACCOUNT_PATH = ONBOARDING_RESUME_PATH;
const NEW_ACCOUNT_WINDOW_MS = 2 * 60 * 1000;

// Create a function to get the auth options with the credentials
export async function getAuthOptions(): Promise<NextAuthOptions> {
  // Each provider's credentials: System Settings first, then the environment.
  const providerConfig = await readSignInProviderConfig();

  const providers: NextAuthOptions["providers"] = [
    // Add credentials provider for email/password authentication
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          logger.warn("Missing credentials", {}, LOG_SOURCE);
          return null;
        }

        try {
          const user = await authenticateUser(
            credentials.email,
            credentials.password
          );
          return user;
        } catch (error) {
          logger.error(
            "Error in credentials authorization",
            {
              error: error instanceof Error ? error.message : "Unknown error",
            },
            LOG_SOURCE
          );
          return null;
        }
      },
    }),
  ];

  /* Third-party sign-in: only the providers that are configured. */
  providers.unshift(...buildSignInProviders(providerConfig));

  /* Google One Tap hands the page an ID token instead of a redirect; this
     provider verifies it server-side and signs in by the same rules as the
     Google button. Only when Google itself is configured. */
  if (isProviderConfigured("google", providerConfig)) {
    providers.push(
      CredentialsProvider({
        id: ONE_TAP_PROVIDER_ID,
        name: "Google One Tap",
        credentials: {
          credential: { label: "Credential", type: "text" },
          attribution: { label: "Attribution", type: "text" },
        },
        async authorize(credentials) {
          try {
            return await signInWithGoogleCredential(credentials?.credential, {
              attribution: credentials?.attribution,
            });
          } catch (error) {
            if (error instanceof OneTapError) throw error;
            logger.error(
              "Google One Tap sign-in failed",
              { error: error instanceof Error ? error.message : "Unknown" },
              LOG_SOURCE
            );
            return null;
          }
        },
      })
    );
  }

  /* Sign in with a code mailed to the address (email-code-service.ts). The
     code proves the inbox, so the service confirms the address, starts the
     trial and fires signup_completed itself; this provider only hands the
     session its user. A new-account sign-in without the 16+ box throws
     `AgeConfirmRequired`, which NextAuth returns as the error. */
  providers.push(
    CredentialsProvider({
      id: EMAIL_CODE_PROVIDER,
      name: "Email code",
      credentials: {
        email: { label: "Email", type: "email" },
        code: { label: "Code", type: "text" },
        ageConfirmed: { label: "Age confirmed", type: "text" },
        timeZone: { label: "Time zone", type: "text" },
        locale: { label: "Locale", type: "text" },
        attribution: { label: "Attribution", type: "text" },
      },
      async authorize(credentials) {
        try {
          const user = await authorizeEmailCode({ ...credentials });
          return user
            ? ({
                id: user.id,
                email: user.email,
                name: user.name,
                role: user.role,
                emailCodeNew: user.isNew,
              } as never)
            : null;
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === AGE_CONFIRM_REQUIRED_ERROR
          ) {
            throw error;
          }
          logger.error(
            "Email code sign-in failed",
            { error: error instanceof Error ? error.message : "Unknown" },
            LOG_SOURCE
          );
          return null;
        }
      },
    })
  );

  return {
    adapter: withCaseInsensitiveEmailLookup(
      withEncryptedAccountTokens(
        PrismaAdapter(prisma) as NonNullable<NextAuthOptions["adapter"]>
      )
    ),
    // Add secret for production - required for security
    secret: authSecret(),

    providers,
    callbacks: {
      async signIn({ user, account, profile }) {
        /* One Tap ran every gate inside `authorize` (google-one-tap.ts). */
        if (account?.provider === ONE_TAP_PROVIDER_ID) return true;
        /* So does the email code (email-code-service.ts). */
        if (account?.provider === EMAIL_CODE_PROVIDER) return true;
        /* A provider identity joins an existing account only on an email
           the provider verified (account-linking.ts); X never joins. */
        const link = await accountLinkingGate({
          provider: account?.provider,
          providerAccountId: account?.providerAccountId,
          profile: profile as Record<string, unknown> | undefined,
        });
        if (link !== true) return link;
        /* Registration is closed until launch: an OAuth return that would
           create a user goes back to sign-in instead of into the adapter.
           The same gate covers every provider. */
        const open = await oauthSignInGate({
          provider: account?.provider,
          providerAccountId: account?.providerAccountId,
          email: user.email,
        });
        if (open !== true) return open;
        /* A would-be new user must have confirmed 16+ and the Terms first
           (age-confirmation.ts); a returning one is untouched. */
        return ageConfirmationGate({
          provider: account?.provider,
          providerAccountId: account?.providerAccountId,
          email: user.email,
          nowMs: newDate().getTime(),
        });
      },
      // This branch's jwt supersedes main's: it keeps token.sub and the role
      // instead of early-returning a fresh token object that dropped both.
      async jwt({ token: incoming, account, user, profile, isNewUser }) {
        let token = incoming;
        // Sessions issued before the provider tokens were dropped still carry
        // them; strip them so they stop riding along in the cookie.
        const legacy = token as Record<string, unknown>;
        delete legacy.accessToken;
        delete legacy.refreshToken;

        if (user) {
          token.sub = user.id;
          token.role = (user as UserWithRole).role;
          // Sandbox accounts are born with the kind, so every session they
          // ever get carries it (docs/sandbox-accounts.md). A sandbox is
          // never an admin, whatever the row says.
          const sandbox = await prisma.user.findUnique({
            where: { id: user.id },
            select: { sandboxKind: true },
          });
          if (sandbox?.sandboxKind) {
            token.sandboxKind = sandbox.sandboxKind;
            token.role = "user";
          } else {
            delete token.sandboxKind;
          }
          token = await issueSessionVersion(token, user.id);
        } else {
          // Throws once the person signed out everywhere; see session-version.
          token = await enforceSessionVersion(token);
        }
        // Win-back mail reads this; at most one write an hour.
        if (token.sub) await touchLastActive(token.sub);

        // Initial sign in. The provider's OAuth tokens are deliberately not
        // copied into the JWT: the session callback would hand them to the
        // browser via /api/auth/session, and nothing in Needt uses them.
        if (account) {
          /* One Tap is a credentials sign-in that behaves as Google OAuth:
             same stamp, same new-account steps, same trial. */
          const oneTap =
            account.provider === ONE_TAP_PROVIDER_ID
              ? (user as unknown as OneTapUser)
              : null;
          const providerId = oneTap ? "google" : account.provider;
          const oauthLike = account.type === "oauth" || !!oneTap;
          const isNew = oneTap ? oneTap.oneTapNew : isNewUser;
          const claims = oneTap
            ? { email: oneTap.oneTapEmail, email_verified: true }
            : (profile as Record<string, unknown> | undefined);
          token.expiresAt = account.expires_at;
          token.provider = providerId;
          if (oauthLike && user?.id) {
            /* Fresh proof of identity for account re-authentication. By id:
               an X account may have no email at all. */
            await prisma.user.updateMany({
              where: { id: user.id },
              /* One Tap: when Google issued the token, so a captured token
                 cannot be replayed into a "fresh" re-authentication. */
              data: {
                lastAuthenticatedAt: oneTap
                  ? newDate(oneTap.oneTapAuthAt)
                  : newDate(),
              },
            });
          }
          if (
            account.provider === EMAIL_CODE_PROVIDER &&
            (user as unknown as { emailCodeNew?: boolean }).emailCodeNew
          ) {
            token.freshAccountAt = newDate().getTime();
          }
          if (oneTap?.oneTapNew) {
            /* The page asks the session for this once, right after sign-in,
               to send a brand-new account to onboarding. */
            token.freshAccountAt = newDate().getTime();
          }
          if (oauthLike && user?.id && isNew) {
            /* The signIn callback let this account be created only with the
               confirmation cookie; record when it was given. */
            await prisma.user.updateMany({
              where: { id: user.id, ageConfirmedAt: null },
              data: { ageConfirmedAt: newDate() },
            });
            /* isNewUser is true only on the sign-in that created the row,
               so this is once per account. */
            recordActivation("account_created", user.id, {
              method: providerId,
            });
            void sendUmamiSignupCompleted(providerId, await requestUtm());
            /* One Tap stored it where it created the row. */
            if (!oneTap) {
              void recordSignupSource(user.id, await requestSignupSource());
            }
          }
          if (oauthLike && user?.id && user.email) {
            /* Confirmed only when the provider itself vouches for this very
               address (email_verified and the like). Otherwise the person
               confirms by mail like everyone else. */
            const vouched = verifiedProviderEmail(providerId, claims);
            if (vouched && vouched === normalizeEmail(user.email)) {
              await markEmailVerifiedAndStartTrial({
                userId: user.id,
                email: user.email,
              });
            }
            await prisma.userSettings.upsert({
              where: { userId: user.id },
              update: {},
              create: { userId: user.id, theme: "dark", timeZone: "UTC" },
            });
            await prisma.autoScheduleSettings.upsert({
              where: { userId: user.id },
              update: {},
              create: {
                userId: user.id,
                workDays: "[1,2,3,4,5]",
                workHourStart: 9,
                workHourEnd: 17,
                bufferMinutes: 15,
              },
            });
          }
        }

        return token;
      },
      async session({ session, token }) {
        // Add user role to the session
        if (session.user) {
          session.user.id = token.sub;
          session.user.role = token.role;
        }

        return {
          ...session,
          expiresAt: token.expiresAt,
          provider: token.provider,
          /* True for two minutes after a One Tap sign-in created the account. */
          newAccount:
            typeof token.freshAccountAt === "number" &&
            newDate().getTime() - token.freshAccountAt < NEW_ACCOUNT_WINDOW_MS,
        };
      },
    },
    pages: {
      signIn: "/auth/signin",
      error: "/auth/signin",
      /* An OAuth return that just created the account goes to onboarding
         (`/start` or `/setup`, by flag), as a credentials sign-up does. A
         returning person never sees it: NextAuth only uses this when the
         adapter created the user on this very callback. */
      newUser: NEW_ACCOUNT_PATH,
    },
    /* Apple's form_post callback needs the PKCE, state and nonce cookies
       sent cross-site; see crossSiteCallbackCookies. */
    ...(isProviderConfigured("apple", providerConfig)
      ? { cookies: crossSiteCallbackCookies(process.env.NEXTAUTH_URL) }
      : {}),
    debug: process.env.NODE_ENV === "development",
    session: {
      strategy: "jwt",
      maxAge: SESSION_MAX_AGE_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
    },
    // The sign-in callback encodes with jwt.maxAge, the session route with
    // session.maxAge; keep both on the same 30 days.
    jwt: {
      maxAge: SESSION_MAX_AGE_SECONDS,
    },
  };
}
