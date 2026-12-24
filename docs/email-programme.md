# Email programme

Spec: `openspec/changes/add-email-program/`. Code: `src/services/email-lifecycle/`,
`src/services/email-broadcasts/`, `src/services/gifts/`, `src/lib/email/`.

## What the owner sets

System Settings, "Email programme" (columns in brackets):

| Key                    | Column                | Effect                                                                                                 |
| ---------------------- | --------------------- | ------------------------------------------------------------------------------------------------------ |
| `email.footerName`     | `emailFooterName`     | Footer name. Until both footer fields are set, only transactional mail goes out.                       |
| `email.footerAddress`  | `emailFooterAddress`  | Footer postal address.                                                                                 |
| `email.trialPromoCode` | `emailTrialPromoCode` | Creem code for 20% off the first year, shown in the trial-ending-today mail. Empty: the early-$7 line. |
| `email.trackingEndsAt` | `emailTrackingEndsAt` | Opens and clicks are counted until this date, then not. Empty: not counted.                            |

Environment: `RESEND_WEBHOOK_SECRET` (Svix signing secret of the Resend webhook),
`RESEND_FROM_EMAIL=hello@needt.app`, optionally `RESEND_DOMAIN_ID`. Optional
`EMAIL_PROGRAM_DRY_RUN=1` makes the engine write `dry` ledger rows and send nothing.

The flag `email_program` (src/lib/feature-flags.ts) gates everything optional.

## The trial-ending reminder on its own

The flag `trial_ending_email` (off, no row) sends the trial-ending reminder and
no other optional mail, while `email_program` stays off. One mail per person:
`trial-ending-3d`, three days before the end. The subject says "in 3 days" only
when the end is three calendar days away for that person, otherwise it names the
date. The price line states the two published prices and tax, without the
programme's early-price sentence. No "ends today" and no "has ended" mail.

- **Age limit.** Only trials that started at or after the moment the flag was
  last turned on; older accounts get nothing. That moment is read from the flag
  history the admin feature-flag API writes. No record (for example
  `set-flag.cjs`, which writes none) means nobody gets a mail. So with 14-day
  trials the first reminder goes out about 11 days after turning it on.
  Turning it off and on again moves the cut-off forward.
- Only trials that are still running. Never a second trial mail, from this
  engine or from the older sender (`src/services/trials/`), which leaves people
  alone while the flag is on for them. A sent reminder marks both older
  milestones on the grant.
- It is selling mail: the footer name and postal address above are required,
  and it carries the one-click unsubscribe (category Offers). Suppression, the
  person's categories and the email switch apply, as for the whole programme.
- Turn it on: admin feature flags, `trial_ending_email`, enabled, 100% (not
  by script, see the age limit).
- Count first (read only, counts only):
  `node scripts/trial-mail-dry-run.cjs` in the production web image, or
  `npm run build:scripts && node dist/scripts/trial-mail-dry-run.cjs`.

## How a decision is made

`decide()` in `src/services/email-lifecycle/decide.ts` is pure. Order: flag,
recipient, operator footer, the person's choices, stale, the rule's own skip,
the cap (3 days, 7 with "Fewer emails"), the send window (09:00 to 19:00 in the
person's zone on weekdays; trial-ending mail also on weekends). The ledger
`EmailSend` is unique on (user, rule, key); a row is claimed before sending.

## Broadcasts

Created and scheduled in Admin, Email. A schedule needs a test sent to the
owner after the last edit, the operator footer, and a time 15 minutes to 30
days ahead; "all" needs the typed recipient count. Cancel works until it
starts. One broadcast per person per 7 days. The sender runs every minute on
the `email-lifecycle` queue.

## Not done in v1

Broadcast write tools in the MCP server (the MCP scope is read-only by design).
