import { PLAN_LIMITS } from "@/lib/plan-limits";

import { renderEmail } from "./layout";

/**
 * The service notice that a trial is ending (owner decision 2026-12-31):
 * what changes and when. No price, no offer, no button and no link to the
 * plans, which is why it is not `commercial`; see the rule in `categories.ts`.
 * The sales mails are in `trial.ts`.
 */
export function getTrialEndTemplate(input: {
  /** First name; "Hi," without one. */
  name: string | null;
  endsAt: Date;
  timeZone: string;
  unsubscribeUrl: string;
}) {
  const day = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: input.timeZone,
  }).format(input.endsAt);
  return renderEmail({
    subject: `Your Needt trial ends on ${day}`,
    preheader: "Nothing is charged, and what you made stays.",
    heading: `Your trial ends on ${day}`,
    paragraphs: [
      input.name ? `Hi ${input.name},` : "Hi,",
      `Your Needt Pro trial ends on ${day}. After that your account moves to Free by itself. Nothing is charged, and your tasks, pages and habits stay.`,
      `The main changes: Needt's built-in AI and Plan my day turn off, and Needt auto-schedules up to ${PLAN_LIMITS.FREE.autoScheduledTasks} tasks a month.`,
      "Questions? Just reply to this email.",
      "Needt",
    ],
    footerNote: "You get this once, because your Needt trial is ending.",
    unsubscribeUrl: input.unsubscribeUrl,
  });
}
