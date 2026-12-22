/* "Add your email": the one step for an account that signed in without an
   address (X returns none). Pure decisions only, so the screen, the confirm
   page and the tests read the same rules. */
import { mailProblem, mailProblemText } from "./auth-logic";

export const ADD_EMAIL_COPY = {
  a: "Add your",
  b: "email",
  line: "Your sign-in didn’t share an email. Add one and we’ll send a link to confirm it.",
  cta: "Send link",
  sending: "Sending…",
} as const;

/** What POST /api/auth/email-verification/add-email said. `set`: the account
    has an address now, so the step is over. */
export type AddEmailOutcome =
  | "sent"
  | "invalid"
  | "limited"
  | "recent"
  | "set"
  | "error";

export function addEmailOutcome(status: number): AddEmailOutcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 400) return "invalid";
  if (status === 409) return "set";
  /* The last sign-in is too old to attach an address to the account. */
  if (status === 403) return "recent";
  if (status === 429) return "limited";
  return "error";
}

export const ADD_EMAIL_NOTES: Readonly<
  Record<Exclude<AddEmailOutcome, "sent" | "set">, string>
> = {
  invalid: "Enter a valid email.",
  limited: "Too many requests, try again later",
  recent: "For your security, sign out and sign in again, then add your email.",
  error: "Couldn’t send the link — try again",
};

/** The line under the field before a send: empty or not an address. */
export function addEmailFieldProblem(
  mail: string,
  touched: boolean
): string | null {
  return mailProblemText(mailProblem({ mail: mail.trim(), touched }));
}

/** What the check-inbox screen says after "Send link". The same words whether
    or not the address could be used: the server does not tell the page, so
    the page cannot tell the person who has an account. */
export const addEmailSentLine = (address: string) =>
  `If ${address} can be used, we sent a link to it.`;
