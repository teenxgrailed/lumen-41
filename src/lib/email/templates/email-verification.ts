import { APP_NAME } from "@/lib/app-config";

import { escapeHtml, renderEmail } from "./layout";

// Kept as a re-export: reminder delivery and older callers import it from here.
export { escapeHtml };

export function getEmailVerificationTemplate(input: {
  name: string;
  verificationUrl: string;
}) {
  return renderEmail({
    subject: "Confirm your email to start 14 days of Pro",
    preheader: `One tap and ${APP_NAME} is yours. The link works once and expires in 24 hours.`,
    heading: "Confirm your email",
    paragraphs: [
      `Hi ${input.name},`,
      `Confirm your email to open ${APP_NAME} and start 14 days of Pro, no card needed.`,
    ],
    button: { label: "Confirm email", url: input.verificationUrl },
    note: "This one-time link expires in 24 hours. If you did not create a Needt account, you can ignore this email.",
    kind: "security",
  });
}

/**
 * Sent to the address typed by an account that signed in without an email
 * (X). It names nobody and promises nothing: the display name on that account
 * is whatever its owner chose and the mail goes to a stranger's inbox when the
 * address is mistyped or mischievous, and whether a trial follows is decided
 * on confirm, not by the mail.
 */
export function getAddEmailTemplate(input: { verificationUrl: string }) {
  return renderEmail({
    subject: `Confirm this email for ${APP_NAME}`,
    preheader: "Confirm the address to add it to a Needt account.",
    heading: "Confirm your email",
    paragraphs: [
      "Hello,",
      `Someone asked to add this email to a ${APP_NAME} account. If that was you, confirm it to finish.`,
    ],
    button: { label: "Confirm email", url: input.verificationUrl },
    note: "This one-time link expires in 24 hours. If you did not ask for this, you can ignore this email.",
    kind: "security",
  });
}

/**
 * Sent instead of the confirmation when the typed address already belongs to
 * another account. Nothing is linked or merged; it says how to sign in to the
 * account that owns the address. The page that asked shows the same answer as
 * for any address, so it cannot be used to find out who has an account.
 */
export function getAddEmailTakenTemplate(input: {
  name: string;
  /** How that account signs in, e.g. ["Google", "an email code"]. */
  methods: string[];
  signInUrl: string;
}) {
  const how =
    input.methods.length > 0
      ? `Sign in the way you did before: ${input.methods.join(", ")}.`
      : "Sign in the way you did when you created it.";
  return renderEmail({
    subject: `Sign in to your ${APP_NAME} account`,
    preheader: "Someone asked to use your email on another account.",
    heading: "This email already has an account",
    paragraphs: [
      `Hi ${input.name},`,
      `Someone who signed in to ${APP_NAME} without an email asked to use this address. Nothing was linked or changed, and your account was not touched.`,
      `If that was you, sign in to the account you already have. ${how}`,
    ],
    button: { label: "Sign in", url: input.signInUrl },
    note: "If it was not you, you can ignore this email.",
    kind: "security",
  });
}
