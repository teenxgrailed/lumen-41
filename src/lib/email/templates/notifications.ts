import { APP_NAME } from "@/lib/app-config";
import { isValidTimeZone } from "@/lib/needt3/locale-defaults";

import { renderEmail } from "./layout";

/** Sent once, right after the email is confirmed and the trial has started. */
export function getWelcomeTemplate(input: {
  name: string;
  appUrl: string;
  trialStarted: boolean;
}) {
  return renderEmail({
    subject: `Welcome to ${APP_NAME}`,
    preheader: input.trialStarted
      ? "Your email is confirmed and your 14 days of Pro have started."
      : "Your email is confirmed.",
    heading: "You are in",
    paragraphs: [
      `Hi ${input.name},`,
      input.trialStarted
        ? `Your email is confirmed and your 14 days of ${APP_NAME} Pro have started. No card was needed.`
        : `Your email is confirmed. ${APP_NAME} is ready.`,
      "Put your calendars, tasks and notes in one place and let Needt find the time.",
    ],
    button: { label: `Open ${APP_NAME}`, url: input.appUrl },
    kind: "notification",
  });
}

/**
 * "Friday, 30 October 2026 at 10:00 UTC", or in the zone the reader chose with
 * its name after it. An unparseable value is printed as is, and a zone this
 * runtime does not know reads as UTC.
 */
function readableStart(startIso: string, timeZone?: string): string {
  const date = new Date(startIso);
  if (Number.isNaN(date.getTime())) return startIso;
  const zone = timeZone && isValidTimeZone(timeZone) ? timeZone : "UTC";
  const text = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
    timeZoneName: "short",
  }).format(date);
  return zone === "UTC" ? text : `${text} (${zone})`;
}

export function getBookingConfirmationTemplate(input: {
  title: string;
  startIso: string;
  cancelUrl: string;
  /** The guest's zone, as they picked it on the booking page. */
  timeZone?: string;
}) {
  const when = readableStart(input.startIso, input.timeZone);
  return renderEmail({
    subject: `Confirmed: ${input.title}`,
    preheader: `Your booking is confirmed for ${when}.`,
    heading: "Your booking is confirmed",
    paragraphs: [`${input.title}: ${when}`],
    button: { label: "Cancel booking", url: input.cancelUrl },
    note: "Plans changed? Use the button to cancel.",
    kind: "security",
  });
}

export function getAccountExportTemplate(input: {
  link: string;
  ttlHours: number;
}) {
  return renderEmail({
    subject: `Your ${APP_NAME} data export is ready`,
    preheader: `The download link works once and expires in ${input.ttlHours} hours.`,
    heading: "Your data export is ready",
    paragraphs: ["Your account archive is ready to download."],
    button: { label: "Download your archive", url: input.link },
    note: `This one-use link expires in ${input.ttlHours} hours.`,
    kind: "security",
  });
}

/**
 * The daily digest the person asked for in Settings, Notifications. Not a
 * transactional mail, so it carries a one-click unsubscribe that turns the
 * digest off.
 */
export function getDigestTemplate(input: {
  title: string;
  body: string;
  openUrl: string;
  unsubscribeUrl: string;
}) {
  return renderEmail({
    subject: input.title,
    preheader: input.body,
    heading: input.title,
    paragraphs: [input.body],
    button: { label: `Open in ${APP_NAME}`, url: input.openUrl },
    kind: "notification",
    unsubscribeUrl: input.unsubscribeUrl,
  });
}
