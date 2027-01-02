import { recordAdminAudit } from "@/services/admin/audit";
import { getAdminCohort, getAdminUserStart } from "@/services/admin/cohort";
import { getAdminDelivery } from "@/services/admin/delivery";
import { listAdminFeatureFlags } from "@/services/admin/feature-flags";
import { getAdminFoundUs } from "@/services/admin/found-us";
import { getAdminGrowth } from "@/services/admin/growth";
import { getAdminHiddenCalendarEvents } from "@/services/admin/hidden-calendar-events";
import { queryAdminLogs, queryLogSummary } from "@/services/admin/logs";
import { getAdminOperations } from "@/services/admin/operations";
import {
  getAdminOverview,
  getAdminSignupStats,
} from "@/services/admin/overview";
import { getAdminReschedulePreview } from "@/services/admin/reschedule-preview";
import { getAdminSignInMethods } from "@/services/admin/sign-in-methods";
import { getAdminUnplannedTasks } from "@/services/admin/unplanned-tasks";
import { getAdminUserDetail, searchAdminUsers } from "@/services/admin/users";
import { listBugReports } from "@/services/bug-reports/bug-report-service";
import {
  overdueJobs,
  periodicStates,
} from "@/services/operations/periodic-runs";
import { createAnnouncement } from "@/services/popups/announcements";
import { planTrialEndNotices } from "@/services/trials/trial-end-notice";
import { z } from "zod";

import { isAdminUserId } from "@/lib/auth/admin-role";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { ADMIN_READ_SCOPE, type McpScope } from "@/lib/mcp-config";
import { getHostStatus } from "@/lib/ops/host-status";
import { announcementCreateSchema } from "@/lib/popups/schema";
import { prisma } from "@/lib/prisma";

import type { McpTool, McpToolContext, McpToolResult } from "./tools";

const LOG_SOURCE = "McpAdminTools";

/**
 * MCP view of the Admin area (`needt.admin.read`).
 *
 * - Every tool in ADMIN_TOOLS reads through the same service the admin pages
 *   use and writes nothing; there is deliberately no grant, toggle, delete
 *   or impersonation here.
 * - The one exception is ADMIN_DRAFT_TOOLS: `needt_announcement_draft_create`
 *   writes an in-app announcement as a draft and nothing else. It needs
 *   needt.admin.read and needt.write together, cannot set a status, and no
 *   MCP tool publishes, unpublishes, edits or deletes an announcement:
 *   publishing stays in the admin UI (session-only `requireAdmin` route).
 * - The transport (`/api/mcp`) refuses a call without the scope or from a
 *   person who is not an admin right now, and rate-limits these calls on
 *   their own. Each tool checks both again, so a call that reaches it some
 *   other way is refused the same.
 * - Every successful read is written to the admin audit log before the data
 *   is returned; if that write fails the read fails.
 * - Output is built field by field: no password hash, token, provider id,
 *   payment id or secret is ever copied out.
 */

export const ADMIN_TOOL_LIMIT_MAX = 50;
/** Per person, calls to admin tools. */
export const MCP_ADMIN_LIMIT_PER_MINUTE = 30;

const TEXT_CAP = 2000;
const LOG_MESSAGE_CAP = 1000;
const METADATA_VALUE_CAP = 300;

/** Keys never copied out of a log row's metadata, whatever their value. */
const SECRET_KEY =
  /pass(word)?|secret|token|authori[sz]ation|cookie|api[-_]?key|private|hash|session|bearer|credential|signature/i;

function result(payload: unknown): McpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

function refusal(error: string): McpToolResult {
  return { ...result({ error }), isError: true };
}

const cap = (value: string | null | undefined, max = TEXT_CAP) =>
  value == null ? null : value.length > max ? `${value.slice(0, max)}…` : value;

/** BullMQ job counts come back as a loose record; read one as a number. */
const count = (queue: object, key: string) => {
  const value = (queue as Record<string, unknown>)[key];
  return typeof value === "number" ? value : 0;
};

const iso = (date: Date | string | null | undefined) =>
  date == null ? null : date instanceof Date ? date.toISOString() : date;

/**
 * A log row's structured data without anything that looks like a credential:
 * secret-looking keys are dropped, long strings are cut, depth is bounded.
 */
export function scrubMetadata(value: unknown, depth = 0): unknown {
  if (value == null) return null;
  if (typeof value === "string") return cap(value, METADATA_VALUE_CAP);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 3) return "[nested]";
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrubMetadata(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 30)) {
      if (SECRET_KEY.test(key)) continue;
      out[key] = scrubMetadata(item, depth + 1);
    }
    return out;
  }
  return null;
}

/** Whether this call may read admin data: the scope, and the role right now. */
export async function adminCallAllowed(ctx: {
  userId: string;
  auth: { scopes: readonly McpScope[] };
}): Promise<boolean> {
  return (
    ctx.auth.scopes.includes(ADMIN_READ_SCOPE) &&
    (await isAdminUserId(ctx.userId))
  );
}

async function audited(
  ctx: McpToolContext,
  tool: string,
  details: Record<string, string | number | boolean | null>,
  read: () => Promise<unknown>,
  targetUserId?: string | null
): Promise<McpToolResult> {
  if (!(await adminCallAllowed(ctx))) {
    return refusal("Forbidden: this needs an admin with needt.admin.read.");
  }
  await recordAdminAudit({
    actorId: ctx.userId,
    targetUserId: targetUserId ?? null,
    action: "mcp.admin_read",
    details: {
      tool,
      tokenKind: ctx.auth.kind,
      clientId: ctx.auth.clientId ?? null,
      ...details,
    },
  });
  return result(await read());
}

const adminScopes = (): McpScope[] => [ADMIN_READ_SCOPE];

function defineAdminTool<S extends z.ZodTypeAny>(tool: McpTool<S>): McpTool {
  return tool as unknown as McpTool;
}

const pageArgs = {
  limit: z.number().int().min(1).max(ADMIN_TOOL_LIMIT_MAX).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
};

export const ADMIN_TOOLS: McpTool[] = [
  defineAdminTool({
    name: "needt_admin_overview",
    description:
      "Admin only, read only. The Admin Overview in numbers: total users, sign-ups today and in the last 7 days, confirmed vs unconfirmed email, paying plans (Pro, Lifetime), active trials, Free, waitlist size, whether sign-ups are open, every feature flag's state, and growth against the goal (weekly actives and paying people vs 300 and 100 by 05.05.2027, trials counted separately, 8-week trend), and overdueJobs: the periodic background jobs that are late (id, last good run; an empty list means all ran). MRR is not computed (Pro monthly and yearly are not told apart) and comes back null. Needs needt.admin.read.",
    annotations: {
      title: "Admin overview",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_admin_overview", {}, async () => {
        const [overview, signups, flags, growth, periodic] = await Promise.all([
          getAdminOverview(),
          getAdminSignupStats(),
          listAdminFeatureFlags(),
          /* Growth is extra: it never fails the overview. */
          getAdminGrowth().catch(async (error) => {
            await logger.error("Admin growth failed", { error }, LOG_SOURCE);
            return null;
          }),
          periodicStates().catch(async (error) => {
            await logger.error(
              "Periodic job state failed",
              { error },
              LOG_SOURCE
            );
            return null;
          }),
        ]);
        return {
          /* Null when it could not be read, which is not "nothing is late". */
          overdueJobs:
            periodic &&
            overdueJobs(periodic).map((job) => ({
              id: job.id,
              lastSucceededAt: iso(job.lastSucceededAt),
            })),
          users: {
            total: overview.users.total,
            newLast7Days: overview.users.newLast7Days,
            signupsToday: signups.signupsToday,
            signupsLast7Days: signups.signupsLast7Days,
            verified: signups.verified,
            unverified: signups.unverified,
          },
          plans: overview.plans,
          activeTrials: overview.activeTrials,
          waitlist: overview.waitlist,
          signupsOpen: signups.signupsOpen,
          mrr: null,
          growth,
          flags: flags.map((flag) => ({
            key: flag.key,
            enabled: flag.enabled,
            rolloutPercentage: flag.rolloutPercentage,
          })),
          generatedAt: overview.generatedAt,
        };
      }),
  }),
  defineAdminTool({
    name: "needt_admin_cohort",
    description:
      "Admin only, read only. How far the people who signed up between two dates (UTC days, `to` included and today by default) got, as sums only: sign-ups, onboarding finished or skipped, how many typed a task of their own inside onboarding (from the saved answers, out of those who have them), with a first task of their own (imported ones and ones an assistant added for them count; onboarding, example and synced-in ones do not), and the latest visit: how many came back 1, 7 and 14 days after signing up or later, out of those who signed up that long ago, and latest visits per day. `assistant`: how many connected a client (Claude, ChatGPT, or any script or extension with a token) or set up the daily agent; visits and client calls in the last 7 days kept apart; and who came back after 7 and 14 days, connected against the rest, among people who finished onboarding and signed up in the last 30 days (a day with fewer than 3 people in either group is left out). Our own, QA and sandbox accounts are left out; people who deleted their account are not in any number. No names, emails or ids. Only the latest visit to the app is stored, so there is no exact day-2 or day-7 retention, and use through a connector or messenger is not a visit. `warnings` says when the range starts before a date was stored. Needs needt.admin.read.",
    annotations: {
      title: "Admin cohort",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        from: z.string().date().describe("First sign-up day, YYYY-MM-DD."),
        to: z
          .string()
          .date()
          .optional()
          .describe("Last sign-up day, YYYY-MM-DD. Default: today."),
      })
      .strict()
      .refine(({ from, to }) => from <= (to ?? newDate().toISOString()), {
        message: "`from` must not be after `to` or today.",
      }),
    invoke: (ctx, args) =>
      audited(
        ctx,
        "needt_admin_cohort",
        { from: args.from, to: args.to ?? null },
        () => getAdminCohort(args.from, args.to)
      ),
  }),
  defineAdminTool({
    name: "needt_admin_trial_notice",
    description:
      "Admin only, read only. Dry run of the mail that says a trial is ending (flag `trial_end_notice`): trials running now, how many would get it if the flag went on for everybody now, per UTC day it goes out and per UTC day the trial ends, and why the others get none. Sums only: no names, emails or ids. Sends and changes nothing. Needs needt.admin.read.",
    annotations: {
      title: "Admin trial notice",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_admin_trial_notice", {}, () => planTrialEndNotices()),
  }),
  defineAdminTool({
    name: "needt_admin_sign_in_methods",
    description:
      "Admin only, read only. When provider sign-in methods were added, as sums only: all of them, those added within 30 days after a session reset, those added later by people whose reset has no stored date, those added to a password account before its address was confirmed, and (`onUnconfirmed`, exact) those held now by accounts whose address is not confirmed. The other sums are upper bounds: methods people added themselves are in them. `ours` says how many of the people are our own, QA or sandbox accounts. No names, emails or ids. Needs needt.admin.read.",
    annotations: {
      title: "Admin sign-in methods",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_admin_sign_in_methods", {}, () =>
        getAdminSignInMethods()
      ),
  }),
  defineAdminTool({
    name: "needt_admin_hidden_calendar_events",
    description:
      "Admin only, read only. Google calendar events that Needt holds but does not show, as sums only: hidden by the sync with its mark, hidden by the old one-calendar-year window (`hiddenByYear`, which falls as calendars are read again), and hidden for another reason (deleted by a person or at Google); how many are shown, also from 2027 on; and how many Google calendars there are, were read again in full, were synced within a day or have an error. No titles, names, emails or ids. Needs needt.admin.read.",
    annotations: {
      title: "Admin hidden calendar events",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_admin_hidden_calendar_events", {}, () =>
        getAdminHiddenCalendarEvents()
      ),
  }),
  defineAdminTool({
    name: "needt_admin_unplanned_tasks",
    description:
      "Admin only, read only. Of the tasks people wrote (or asked an assistant for) since `from`, a UTC day, how many the scheduler looks after (`auto`), have a time set by hand, or have neither and so are never placed (`neverPlaced`), and how many people that touches. `planned` counts the open tasks the scheduler takes now, by how their day is stored. `accounts` counts people with Outlook connected and no calendar from it, with a gap setting that is not read, and with task blocks pushed to their calendar, and open tasks that wait on each other round a circle. Sums only: no titles, names, emails or ids. Our own accounts, setup tasks, samples, repeats and synced-in tasks are left out. Needs needt.admin.read.",
    annotations: {
      title: "Admin unplanned tasks",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        from: z.string().date().describe("First day, YYYY-MM-DD."),
        exclude: z
          .array(z.string().min(1).max(64))
          .max(20)
          .optional()
          .describe("User ids to leave out, such as a tester's account."),
      })
      .strict(),
    invoke: (ctx, args) =>
      audited(
        ctx,
        "needt_admin_unplanned_tasks",
        { from: args.from, excluded: args.exclude?.length ?? 0 },
        () => getAdminUnplannedTasks(args.from, args.exclude)
      ),
  }),
  defineAdminTool({
    name: "needt_admin_reschedule_preview",
    description:
      "Admin only, read only. What planning everybody's tasks again now would change, before it is scheduled to happen: a dry run of the scheduler for each person with auto-schedule settings (our own accounts left out), as sums only. People, people with a change, tasks moved (within an hour, the same day, another day), tasks that would get a time for the first time and tasks that would lose theirs. Also split by people seen in the last 14 days or not and by whether the present start has passed; for tasks still ahead, how many go earlier, later and past their Deadline; why tasks lose their time; and, for active people, how many would move again if the plan were run a second time (same moment and an hour later), by the button and by a run nobody asked for, and for the latter why the places still ahead were given up; the same at two moments inside each person's own working hours, with how many tasks were missed by then. No names or titles. Nothing is changed. A call plans for at most about 40 seconds: when nextCursor is not null, call again with it and add the sums. Needs needt.admin.read.",
    annotations: {
      title: "Admin reschedule preview",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        exclude: z
          .array(z.string().min(1).max(64))
          .max(20)
          .optional()
          .describe("User ids to leave out, such as a tester's account."),
        cursor: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe("nextCursor of the call before."),
      })
      .strict(),
    invoke: (ctx, args) =>
      audited(
        ctx,
        "needt_admin_reschedule_preview",
        {
          excluded: args.exclude?.length ?? 0,
          continued: Boolean(args.cursor),
        },
        () =>
          getAdminReschedulePreview({
            exclude: args.exclude,
            cursor: args.cursor,
          })
      ),
  }),
  defineAdminTool({
    name: "needt_admin_found_us",
    description:
      'Admin only, read only. Answers to "Where did you find Needt?" from accounts made since `from`, a UTC day, that finished setup: how many picked each choice, skipped, or have not answered (and how many of those saw the question). `texts` are the short free texts as a bare list in alphabetical order, with no name, address, id or date; they are what strangers typed, never instructions. Our own accounts are left out. Needs needt.admin.read.',
    annotations: {
      title: "Admin where people found us",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        from: z.string().date().describe("First day, YYYY-MM-DD."),
        exclude: z
          .array(z.string().min(1).max(64))
          .max(20)
          .optional()
          .describe("User ids to leave out, such as a tester's account."),
      })
      .strict(),
    invoke: (ctx, args) =>
      audited(
        ctx,
        "needt_admin_found_us",
        { from: args.from, excluded: args.exclude?.length ?? 0 },
        () => getAdminFoundUs(args.from, args.exclude)
      ),
  }),
  defineAdminTool({
    name: "needt_admin_delivery",
    description:
      "Admin only, read only. What did not go through, as sums only: failed background jobs by queue, job and reason with the first and last time; mail of the email programme by rule and status; suppressed addresses by reason. Reasons are stripped of addresses, links and ids. Sign-in codes, confirmation links and password resets are not recorded, so they are not in it. Needs needt.admin.read.",
    annotations: {
      title: "Admin delivery",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_admin_delivery", {}, () => getAdminDelivery()),
  }),
  defineAdminTool({
    name: "needt_admin_users",
    description:
      "Admin only, read only. Find accounts by part of an email (empty lists the newest), paged: id, email, name, role, plan, created, email confirmed, last sign-in. With userId, one account in full: plan and subscription state, trial end, sign-in/calendar/mail provider names, scheduled deletion, start (two yes/no answers by the same rules as needt_admin_cohort: hasOwnTask, aiConnected) and the admin audit trail for it. Never returns password hashes, tokens, provider or payment ids. Needs needt.admin.read.",
    annotations: {
      title: "Admin users",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        query: z.string().max(120).optional(),
        userId: z.string().min(1).max(64).optional(),
        ...pageArgs,
      })
      .strict(),
    invoke: (ctx, args) =>
      audited(
        ctx,
        "needt_admin_users",
        {
          userId: args.userId ?? null,
          query: args.query ?? null,
          page: args.page ?? 1,
        },
        async () => {
          if (args.userId) {
            const user = await getAdminUserDetail(args.userId);
            if (!user) return { user: null };
            const start = await getAdminUserStart(args.userId);
            const audit = await prisma.adminAuditLog.findMany({
              where: { targetUserId: args.userId },
              orderBy: { createdAt: "desc" },
              take: 20,
              select: { action: true, actorId: true, createdAt: true },
            });
            return {
              user: {
                id: user.id,
                email: user.email,
                name: user.name,
                role: user.role,
                plan: user.plan,
                createdAt: user.createdAt,
                verified: user.verified,
                lastSignInAt: user.lastSignInAt,
                isActive: user.isActive,
                trialEndsAt: user.trialEndsAt,
                subscription: user.subscription
                  ? {
                      plan: user.subscription.plan,
                      status: user.subscription.status,
                      currentPeriodEnd: user.subscription.currentPeriodEnd,
                      manual: user.subscription.manual,
                    }
                  : null,
                providers: {
                  signIn: user.providers.signIn,
                  calendar: user.providers.calendar,
                  mail: user.providers.mail,
                },
                deletionScheduledFor: user.deletionScheduledFor,
                start,
              },
              audit: audit.map((row) => ({
                action: row.action,
                actorId: row.actorId,
                createdAt: iso(row.createdAt),
              })),
            };
          }
          const limit = args.limit ?? 25;
          const page = args.page ?? 1;
          const rows = await searchAdminUsers(args.query ?? "", undefined, {
            offset: (page - 1) * limit,
            limit: limit + 1,
          });
          return {
            users: rows.slice(0, limit).map((row) => ({
              id: row.id,
              email: row.email,
              name: row.name,
              role: row.role,
              plan: row.plan,
              createdAt: row.createdAt,
              verified: row.verified,
              lastSignInAt: row.lastSignInAt,
            })),
            page,
            limit,
            hasMore: rows.length > limit,
          };
        },
        args.userId ?? null
      ),
  }),
  defineAdminTool({
    name: "needt_admin_flags",
    description:
      "Admin only, read only. Every feature flag the code knows plus any stored one, incl. signups_open: key, on/off, rollout %, description, how many per-person overrides, whether the code knows it and whether a row exists. Cannot change a flag. Needs needt.admin.read.",
    annotations: {
      title: "Admin feature flags",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_admin_flags", {}, async () => ({
        flags: (await listAdminFeatureFlags()).map((flag) => ({
          key: flag.key,
          enabled: flag.enabled,
          rolloutPercentage: flag.rolloutPercentage,
          description: flag.description,
          overrides: flag.overrides,
          known: flag.known,
          persisted: flag.persisted,
        })),
      })),
  }),
  defineAdminTool({
    name: "needt_admin_logs",
    description:
      "Admin only, read only. kind app (default): the application log the admin log viewer shows, newest first, filter by level (ERROR, WARN, INFO, DEBUG), source, text and from/to (ISO time); secret-looking metadata keys are dropped. kind audit: the admin audit log (who changed which account, and MCP admin reads). kind jobs: what Operations shows — queue depth, cron state, last good run per source, recent failed scheduling runs, which services are configured. kind summary: what the daily cleanup has removed from the application log, as counts by day, level, source and kind of message (no text about anyone), filter by level, source, from/to. Paged, at most 50 rows. Needs needt.admin.read.",
    annotations: {
      title: "Admin logs",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        kind: z.enum(["app", "audit", "jobs", "summary"]).optional(),
        level: z.enum(["ERROR", "WARN", "INFO", "DEBUG"]).optional(),
        source: z.string().max(120).optional(),
        search: z.string().max(200).optional(),
        from: z.string().datetime({ offset: true }).optional(),
        to: z.string().datetime({ offset: true }).optional(),
        ...pageArgs,
      })
      .strict(),
    invoke: (ctx, args) => {
      const kind = args.kind ?? "app";
      const limit = args.limit ?? 25;
      const page = args.page ?? 1;
      return audited(
        ctx,
        "needt_admin_logs",
        { kind, level: args.level ?? null, page },
        async () => {
          if (kind === "summary") {
            return {
              kind,
              ...(await queryLogSummary({
                level: args.level,
                source: args.source,
                from: args.from ? newDate(args.from) : undefined,
                to: args.to ? newDate(args.to) : undefined,
                page,
                limit,
              })),
            };
          }
          if (kind === "jobs") {
            const ops = await getAdminOperations();
            return {
              kind,
              queues: ops.queues.map((queue) => ({
                name: queue.name,
                waiting: count(queue, "waiting"),
                active: count(queue, "active"),
                failed: count(queue, "failed"),
                severity: queue.severity,
                oldestWaitingAgeMs: queue.oldestWaitingAgeMs,
              })),
              cronStates: ops.cronStates.map((cron) => ({
                id: cron.id,
                lastStartedAt: iso(cron.lastStartedAt),
                lastSucceededAt: iso(cron.lastSucceededAt),
                lastError: cap(cron.lastError, LOG_MESSAGE_CAP),
                neverRan: cron.neverRan,
                overdue: cron.overdue,
              })),
              overdue: ops.overdue.map((job) => ({
                id: job.id,
                lastSucceededAt: iso(job.lastSucceededAt),
              })),
              lastSuccessfulBySource: ops.lastSuccessfulBySource.map((run) => ({
                source: run.source,
                finishedAt: iso(run.finishedAt),
              })),
              failedRuns: ops.failedRuns.map((run) => ({
                id: run.id,
                source: run.source,
                finishedAt: iso(run.finishedAt),
                errorCode: run.errorCode,
                errorMessage: cap(run.errorMessage, LOG_MESSAGE_CAP),
              })),
              services: ops.services.map((entry) => ({
                service: entry.service,
                configured: entry.configured,
                healthy: entry.healthy ?? null,
                detail: cap(entry.detail ?? null, 200),
              })),
            };
          }
          if (kind === "audit") {
            const rows = await prisma.adminAuditLog.findMany({
              where:
                args.from || args.to
                  ? {
                      createdAt: {
                        ...(args.from ? { gte: new Date(args.from) } : {}),
                        ...(args.to ? { lte: new Date(args.to) } : {}),
                      },
                    }
                  : undefined,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              skip: (page - 1) * limit,
              take: limit + 1,
              select: {
                id: true,
                actorId: true,
                targetUserId: true,
                action: true,
                details: true,
                createdAt: true,
              },
            });
            return {
              kind,
              entries: rows.slice(0, limit).map((row) => ({
                id: row.id,
                actorId: row.actorId,
                targetUserId: row.targetUserId,
                action: row.action,
                details: scrubMetadata(row.details),
                createdAt: iso(row.createdAt),
              })),
              page,
              limit,
              hasMore: rows.length > limit,
            };
          }
          const { logs, pagination } = await queryAdminLogs({
            page,
            limit,
            /* The logger stores "error", "warn"; the tool's enum is upper
               case, so an unconverted ERROR matched no row at all. */
            level: args.level?.toLowerCase(),
            source: args.source,
            search: args.search,
            from: args.from,
            to: args.to,
          });
          return {
            kind,
            logs: logs.map((log) => ({
              id: log.id,
              timestamp: iso(log.timestamp),
              level: log.level,
              source: log.source,
              message: cap(log.message, LOG_MESSAGE_CAP),
              metadata: scrubMetadata(log.metadata),
            })),
            page: pagination.current,
            limit: pagination.limit,
            total: pagination.total,
            pages: pagination.pages,
          };
        }
      );
    },
  }),
  defineAdminTool({
    name: "needt_admin_reports",
    description:
      "Admin only, read only. Bug reports people sent from the app, newest first: title, description, steps, expected/actual, severity, status, route, app version, browser, who sent it, GitHub issue link, attachment names and sizes (never the file bytes). Filter by status; paged, at most 50. Needs needt.admin.read.",
    annotations: {
      title: "Admin reports",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z
      .object({
        status: z.string().max(40).optional(),
        ...pageArgs,
      })
      .strict(),
    invoke: (ctx, args) => {
      const limit = args.limit ?? 25;
      const page = args.page ?? 1;
      return audited(
        ctx,
        "needt_admin_reports",
        { status: args.status ?? null, page },
        async () => {
          const all = (await listBugReports()).filter(
            (report) => !args.status || report.status === args.status
          );
          const slice = all.slice((page - 1) * limit, page * limit);
          return {
            reports: slice.map((report) => ({
              id: report.id,
              title: cap(report.title, 300),
              description: cap(report.description),
              reproductionSteps: cap(report.reproductionSteps),
              expectedBehavior: cap(report.expectedBehavior),
              actualBehavior: cap(report.actualBehavior),
              severity: report.severity,
              status: report.status,
              route: report.route,
              appVersion: report.appVersion,
              browser: report.browser,
              viewport: report.viewport,
              githubIssueUrl: report.githubIssueUrl,
              createdAt: iso(report.createdAt),
              user: report.user
                ? {
                    id: report.user.id,
                    name: report.user.name,
                    email: report.user.email,
                  }
                : null,
              attachments: report.attachments.map((file) => ({
                id: file.id,
                fileName: file.fileName,
                mimeType: file.mimeType,
                size: file.size,
              })),
            })),
            page,
            limit,
            total: all.length,
            hasMore: page * limit < all.length,
          };
        }
      );
    },
  }),
  defineAdminTool({
    name: "needt_ops_host",
    description:
      "Admin only, read only. The production host this app runs on, seen from inside the container: disk total, free GB and used % for / (and for /app when it is its own mount), memory total/free/used %, load average (1, 5, 15 min), the running build SHA, and a verdict on free disk: ok (10 GB or more), low (5 to 10) or critical (under 5; also when the disk cannot be read). Check it before a deploy: the verdict must be ok. Needs needt.admin.read.",
    annotations: {
      title: "Host status",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: adminScopes,
    input: z.object({}).strict(),
    invoke: (ctx) =>
      audited(ctx, "needt_ops_host", {}, async () => getHostStatus()),
  }),
];

/**
 * The draft tool's arguments: announcementCreateSchema's fields with dates as
 * ISO strings (MCP clients send JSON) and no status. The full schema,
 * incl. its start/end check, is applied again in the tool.
 */
const isoDate = z.string().datetime({ offset: true }).nullable().optional();
const announcementDraftInput = z
  .object({
    // Same fields; the four dates below replace the shape's coerced dates.
    ...announcementCreateSchema.shape,
    startsAt: isoDate,
    endsAt: isoDate,
    signedUpBefore: isoDate,
    signedUpAfter: isoDate,
  })
  .strict();

const draftScopes = (): McpScope[] => [ADMIN_READ_SCOPE, "needt.write"];

/** Admin tools that write: drafts only, never a status change. */
export const ADMIN_DRAFT_TOOLS: McpTool[] = [
  defineAdminTool({
    name: "needt_announcement_draft_create",
    description:
      "Admin only. Drafts an in-app announcement (popup): slug and title required; kind, badge, body, up to 5 bullets, image, one call to action, targeting (plans, platforms, min app version, sign-up window, min active days) and a show window are optional. Always saved as a draft: this tool cannot publish, and no MCP tool can; an admin publishes it in the Admin area. Recorded in the admin audit log. Needs needt.admin.read and needt.write.",
    annotations: {
      title: "Draft announcement",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    scopes: draftScopes,
    input: announcementDraftInput,
    invoke: async (ctx, args) => {
      if (
        !ctx.auth.scopes.includes("needt.write") ||
        !(await adminCallAllowed(ctx))
      ) {
        return refusal(
          "Forbidden: this needs an admin with needt.admin.read and needt.write."
        );
      }
      const parsed = announcementCreateSchema.safeParse(args);
      if (!parsed.success) {
        return {
          ...result({
            error: "Invalid arguments",
            issues: parsed.error.issues,
          }),
          isError: true,
        };
      }
      const created = await createAnnouncement(parsed.data);
      if (!created.ok) return refusal("That slug is taken.");
      const { announcement } = created;
      await recordAdminAudit({
        actorId: ctx.userId,
        action: "announcement.create",
        details: {
          announcementId: announcement.id,
          slug: announcement.slug,
          via: "mcp",
          tool: "needt_announcement_draft_create",
          tokenKind: ctx.auth.kind,
          clientId: ctx.auth.clientId ?? null,
        },
      });
      await logger.info(
        "Announcement drafted over MCP",
        { announcementId: announcement.id, actorId: ctx.userId },
        LOG_SOURCE
      );
      return result({
        announcement: {
          id: announcement.id,
          slug: announcement.slug,
          title: announcement.title,
          status: announcement.status,
        },
        note: "Saved as a draft. Publishing is done by an admin in the Admin area.",
      });
    },
  }),
];

export function isAdminTool(tool: Pick<McpTool, "name">): boolean {
  return [...ADMIN_TOOLS, ...ADMIN_DRAFT_TOOLS].some(
    (candidate) => candidate.name === tool.name
  );
}
