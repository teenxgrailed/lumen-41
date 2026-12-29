import { Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";

import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import { signInProviderLabel } from "@/lib/auth/sign-in-provider-ids";
import { addHours, newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import {
  runTrialTransaction,
  startTrialWithOutcome,
} from "@/lib/trials/trial-service";
import { sendUmamiTrialStarted } from "@/lib/umami-server";

import { EmailService } from "./email-service";
import {
  getAddEmailTakenTemplate,
  getAddEmailTemplate,
} from "./templates/email-verification";
import { getWelcomeTemplate } from "./templates/notifications";
import { parseTypedEmail } from "./typed-email";

const LOG_SOURCE = "AddEmail";
const TOKEN_TTL_HOURS = 24;

/**
 * "Add your email" for an account that signed in without one (X returns no
 * address). Rules, each held here and not on the page:
 *
 * - Only an account whose `email` is empty may ask. It is never a way to
 *   change an address.
 * - The typed address is stored nowhere on the user until it is confirmed. The
 *   pending request is a `VerificationToken` whose identifier carries the
 *   account id and the address, so the link is bound to the account that asked
 *   and to that address; one account has one open request.
 * - Confirming needs the session of that same account (the route checks), the
 *   token is spent on use and expires after 24 hours.
 * - An address that already belongs to another account is never merged or
 *   linked. The answer to the page is the same; the owner gets a mail that
 *   says how to sign in to their account.
 */
const PREFIX = "add-email:";

const identifierFor = (userId: string, email: string) =>
  `${PREFIX}${userId}:${email}`;

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const METHOD_LABELS: Record<string, string> = {
  credentials: "email and password",
  "email-code": "an email code",
  "google-onetap": "Google",
};

async function signInMethods(userId: string): Promise<string[]> {
  const accounts = await prisma.account.findMany({
    where: { userId },
    select: { provider: true },
  });
  const labels = new Set(
    accounts.map(
      (a) => METHOD_LABELS[a.provider] ?? signInProviderLabel(a.provider)
    )
  );
  return [...labels];
}

export type AddEmailRequestResult = "sent" | "not_eligible";

/**
 * Starts the step for `userId` with the typed `email`. Returns "sent" in both
 * the new-address and the already-taken case; throws when the mail could not
 * be sent.
 */
export async function requestAddEmail(input: {
  userId: string;
  email: string;
  baseUrl: string;
}): Promise<AddEmailRequestResult> {
  const requester = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { email: true },
  });
  if (!requester || requester.email) return "not_eligible";

  const email = input.email;
  /* An earlier request of this account stops working once a new mail went
     out, whichever branch ran: a link that survived a "taken" answer would
     tell the asker which addresses have an account. Never before the mail
     went out: a failed send must not cost the person the link they have. */
  const retireOthers = (keep?: string) =>
    prisma.verificationToken.deleteMany({
      where: {
        identifier: { startsWith: `${PREFIX}${input.userId}:` },
        ...(keep ? { token: { not: keep } } : {}),
      },
    });

  const owner = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, name: true, email: true },
  });
  if (owner?.email) {
    const template = getAddEmailTakenTemplate({
      name: owner.name || "there",
      methods: await signInMethods(owner.id),
      signInUrl: new URL("/auth/signin", input.baseUrl).toString(),
    });
    await EmailService.sendEmail({ to: owner.email, ...template });
    await retireOthers();
    await logger.info(
      "Add-email requested for an address that has an account",
      { userId: input.userId },
      LOG_SOURCE
    );
    return "sent";
  }

  const rawToken = randomBytes(32).toString("base64url");
  const hash = tokenHash(rawToken);
  await prisma.verificationToken.create({
    data: {
      identifier: identifierFor(input.userId, email),
      token: hash,
      expires: addHours(newDate(), TOKEN_TTL_HOURS),
    },
  });
  const url = new URL("/auth/confirm-email", input.baseUrl);
  url.searchParams.set("email", email);
  url.searchParams.set("token", rawToken);
  url.searchParams.set("add", "1");
  try {
    await EmailService.sendEmail({
      to: email,
      ...getAddEmailTemplate({ verificationUrl: url.toString() }),
    });
  } catch (error) {
    await prisma.verificationToken.deleteMany({
      where: { identifier: identifierFor(input.userId, email), token: hash },
    });
    throw error;
  }
  /* One open request per account: the new one replaces the old. */
  await retireOthers(hash);
  await logger.info(
    "Add-email confirmation sent",
    { userId: input.userId },
    LOG_SOURCE
  );
  return "sent";
}

export type ConfirmAddedEmailStatus =
  | "verified"
  | "invalid"
  | "expired"
  | "other_account";

type ConfirmTransactionResult =
  | { status: "invalid" | "expired" | "other_account"; trial: false }
  | { status: "verified"; trial: boolean; trialCreated: boolean };

async function confirmInTransaction(
  userId: string,
  email: string,
  identifier: string,
  hash: string,
  now: Date
): Promise<ConfirmTransactionResult> {
  const mine = { identifier: { startsWith: `${PREFIX}${userId}:` } };
  try {
    return await runTrialTransaction(
      async (tx): Promise<ConfirmTransactionResult> => {
        const pending = await tx.verificationToken.findUnique({
          where: { identifier_token: { identifier, token: hash } },
        });
        if (!pending) {
          /* A real link of another account: whoever holds the secret token
             learns only that it is not for the account they are signed in as,
             and nothing is spent. */
          const theirs = await tx.verificationToken.findFirst({
            where: { token: hash, identifier: { startsWith: PREFIX } },
            select: { identifier: true },
          });
          if (
            theirs &&
            !theirs.identifier.startsWith(mine.identifier.startsWith)
          ) {
            return { status: "other_account", trial: false };
          }
          return { status: "invalid", trial: false };
        }
        if (pending.expires <= now) {
          await tx.verificationToken.delete({
            where: { identifier_token: { identifier, token: hash } },
          });
          return { status: "expired", trial: false };
        }
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true, email: true },
        });
        const taken = await tx.user.findFirst({
          where: { email: { equals: email, mode: "insensitive" } },
          select: { id: true },
        });
        /* An account that has an address by now (or a vanished one) cannot
           take another, and an address taken since is not ours any more. */
        if (!user || user.email || taken) {
          await tx.verificationToken.deleteMany({ where: mine });
          return { status: "invalid", trial: false };
        }
        await tx.user.update({
          where: { id: user.id },
          data: { email, emailVerified: now },
        });
        const started = await startTrialWithOutcome(tx, {
          userId: user.id,
          email,
          now,
        });
        await tx.verificationToken.deleteMany({ where: mine });
        return {
          status: "verified",
          trial: Boolean(started.grant),
          trialCreated: started.created,
        };
      }
    );
  } catch (error) {
    /* Another account took the address between the check and the write. */
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { status: "invalid", trial: false };
    }
    throw error;
  }
}

/**
 * Spends the token for `userId` and, only then, puts the address on the
 * account as confirmed, starts the trial and writes the new-account defaults.
 */
export async function confirmAddedEmail(input: {
  userId: string;
  email: string;
  token: string;
  now?: Date;
}): Promise<{ status: ConfirmAddedEmailStatus; trial: boolean }> {
  const email = parseTypedEmail(input.email);
  if (!email || !input.token) return { status: "invalid", trial: false };
  const result = await confirmInTransaction(
    input.userId,
    email,
    identifierFor(input.userId, email),
    tokenHash(input.token),
    input.now ?? newDate()
  );
  if (result.status !== "verified") {
    return { status: result.status, trial: false };
  }
  /* The sign-in skipped these rows because it had no address to act on. */
  await ensureNewAccountDefaults(input.userId);
  if (result.trialCreated) void sendUmamiTrialStarted("email_confirm");
  await sendWelcome(input.userId, email, result.trial);
  return { status: "verified", trial: result.trial };
}

/** Best effort: a failed welcome mail never undoes a confirmed address. */
async function sendWelcome(
  userId: string,
  email: string,
  trialStarted: boolean
) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXTAUTH_URL ||
      "http://localhost:3000";
    await EmailService.sendEmail({
      to: email,
      ...getWelcomeTemplate({
        name: user?.name || "there",
        appUrl: baseUrl,
        trialStarted,
      }),
    });
  } catch (error) {
    await logger.warn(
      "Welcome email failed",
      { userId, error: error instanceof Error ? error.message : "Unknown" },
      LOG_SOURCE
    );
  }
}
