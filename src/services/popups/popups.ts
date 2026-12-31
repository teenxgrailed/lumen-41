import {
  type Announcement,
  AnnouncementStatus,
  Prisma,
  SubscriptionPlan,
} from "@prisma/client";

import { newDate } from "@/lib/date-utils";
import { effectiveSubscriptionPlan } from "@/lib/entitlements";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { WHATS_NEW_V2 } from "@/lib/feature-flags-keys";
import { matchesAudience } from "@/lib/popups/audience";
import { limitMoment, trialMoments } from "@/lib/popups/moments";
import { isPopupLimit } from "@/lib/popups/moments";
import { pickPopup } from "@/lib/popups/pick";
import { LIMIT_REPEAT_MS } from "@/lib/popups/pick";
import {
  type PopupEventName,
  announcementCreateSchema,
} from "@/lib/popups/schema";
import {
  type PopupBullet,
  type PopupCandidate,
  type PopupContext,
  type PopupCta,
  type PopupHistoryEntry,
  type PopupLimit,
  type PopupPlan,
  type PopupPlatform,
  type PopupSource,
  type PopupUser,
  type PopupView,
  momentId,
  parseMomentId,
} from "@/lib/popups/types";
import { prisma } from "@/lib/prisma";
import {
  FEATURE_POPUPS,
  type FeaturePopupDef,
  type RemindChoice,
  WEEKLY_PACE_MS,
  type WhatsNewPrefs,
  featureBySlug,
  whatsNewPrefsFrom,
} from "@/lib/whats-new/features";
import {
  type NudgeState,
  featureOffers,
  snoozeUntil,
} from "@/lib/whats-new/nudges";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A claim younger than this that never reached the screen may be released. */
export const RELEASE_WINDOW_MS = 10 * 60 * 1000;

/**
 * A show that counts: drawn on screen, or claimed in the last 10 minutes and
 * maybe still on its way. A claim older than that which never reached the
 * screen (the app was killed, pagehide never fired, the popup waited out a
 * long focus session) is stale and treated as if it did not exist: it does
 * not count toward the cap, the once-ever rule or the 7-day repeat.
 */
export function countedShow(now: Date) {
  return {
    OR: [
      { seenAt: { not: null } },
      { shownAt: { gt: newDate(now.getTime() - RELEASE_WINDOW_MS) } },
    ],
  };
}

/** A claim that is stale by the rule above. */
function staleClaim(now: Date) {
  return {
    seenAt: null,
    shownAt: { lte: newDate(now.getTime() - RELEASE_WINDOW_MS) },
  };
}

/** The newest history rows read for the cap and once-per-limit rules. */
const HISTORY_DAYS = 30;

const bulletsSchema = announcementCreateSchema.shape.bullets;
const ctaSchema = announcementCreateSchema.shape.primaryCta;

/** What the person is on right now, with a trial told apart from a paid plan. */
export function popupPlanOf(
  subscription: Parameters<typeof effectiveSubscriptionPlan>[0],
  trial: { endsAt: Date } | null,
  now: Date
): PopupPlan {
  const paid = effectiveSubscriptionPlan(subscription, null, now);
  if (paid === SubscriptionPlan.LIFETIME) return "LIFETIME";
  if (paid === SubscriptionPlan.PRO) return "PRO";
  const withTrial = effectiveSubscriptionPlan(subscription, trial, now);
  return withTrial === SubscriptionPlan.FREE ? "FREE" : "TRIAL";
}

export interface PopupFacts {
  user: PopupUser;
  trialEndsAt: Date | null;
  /** The person's own clock, for "ends tomorrow". */
  timeZone: string | null;
  /** Days between signing up and the last time the app was used. */
  activeDays: number;
  /** Onboarding finished. Until then only a trial moment may show. */
  onboardingDone: boolean;
  /** How the person wants feature news ("What's new" in Settings). */
  whatsNew: WhatsNewPrefs;
}

/** The tables the shared popup history lives in: the client, or a transaction. */
type HistoryDb = Pick<
  Prisma.TransactionClient,
  "announcementView" | "popupMomentView"
>;

export async function loadPopupFacts(
  userId: string,
  now: Date
): Promise<PopupFacts | null> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      createdAt: true,
      lastActiveAt: true,
      onboardingCompletedAt: true,
      subscription: {
        select: {
          plan: true,
          status: true,
          currentPeriodEnd: true,
          provider: true,
        },
      },
      trialGrant: { select: { endsAt: true } },
      userSettings: {
        select: {
          timeZone: true,
          productUpdates: true,
          whatsNewFeatures: true,
          whatsNewTips: true,
          whatsNewIntegrations: true,
          whatsNewFrequency: true,
          whatsNewRemindSkipped: true,
        },
      },
    },
  });
  if (!row) return null;
  const whatsNew = whatsNewPrefsFrom(row.userSettings);
  // Accounts from before createdAt was recorded count as long-standing.
  const signedUpAt = row.createdAt ?? newDate(0);
  const lastActive = row.lastActiveAt ?? signedUpAt;
  return {
    user: {
      id: row.id,
      plan: popupPlanOf(row.subscription, row.trialGrant, now),
      signedUpAt,
      productUpdates: row.userSettings?.productUpdates ?? true,
      ...(whatsNew.whatsNewFrequency === "weekly"
        ? { featureCapMs: WEEKLY_PACE_MS }
        : null),
    },
    whatsNew,
    trialEndsAt: row.trialGrant?.endsAt ?? null,
    timeZone: row.userSettings?.timeZone ?? null,
    onboardingDone: row.onboardingCompletedAt !== null,
    activeDays: Math.max(
      0,
      Math.floor((lastActive.getTime() - signedUpAt.getTime()) / DAY_MS)
    ),
  };
}

/**
 * Every popup shown to this person, whatever its source. Announcement views
 * and trial milestones are once-ever, so they are read in full (a handful of
 * rows); other moments only matter inside the history window.
 */
export async function loadPopupHistory(
  userId: string,
  now: Date,
  db: HistoryDb = prisma
): Promise<PopupHistoryEntry[]> {
  const since = newDate(now.getTime() - HISTORY_DAYS * DAY_MS);
  const [announcements, moments] = await Promise.all([
    db.announcementView.findMany({
      where: { userId, ...countedShow(now) },
      select: { announcementId: true, shownAt: true },
    }),
    db.popupMomentView.findMany({
      where: {
        userId,
        AND: [
          { OR: [{ shownAt: { gte: since } }, { source: "trial" }] },
          countedShow(now),
        ],
      },
      select: { source: true, key: true, shownAt: true },
    }),
  ]);
  return [
    ...announcements.map(
      (v): PopupHistoryEntry => ({
        source: "announcement",
        key: v.announcementId,
        shownAt: v.shownAt,
      })
    ),
    ...moments.map(
      (v): PopupHistoryEntry => ({
        source: v.source as PopupSource,
        key: v.key,
        shownAt: v.shownAt,
      })
    ),
  ];
}

function parseBullets(value: Prisma.JsonValue): PopupBullet[] {
  const parsed = bulletsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

function parseCta(value: Prisma.JsonValue | null): PopupCta | null {
  if (value === null) return null;
  const parsed = ctaSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What the host draws for one announcement. */
export function announcementView(row: Announcement): PopupView {
  return {
    id: row.id,
    source: "announcement",
    key: row.id,
    kind: row.kind,
    badge: row.badge,
    title: row.title,
    body: row.body,
    bullets: parseBullets(row.bullets),
    imageUrl: row.imageUrl,
    primary: parseCta(row.primaryCta),
    secondary: row.secondaryLabel,
    cards: [],
    feature: null,
  };
}

/** Published, inside its window, not yet shown to this person, and for them. */
async function announcementCandidates(
  facts: PopupFacts,
  platform: PopupPlatform,
  appVersion: string | null,
  now: Date
): Promise<PopupCandidate[]> {
  const rows = await prisma.announcement.findMany({
    where: {
      status: AnnouncementStatus.published,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
      views: { none: { userId: facts.user.id, ...countedShow(now) } },
    },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    take: 50,
  });
  return rows
    .filter((row) =>
      matchesAudience(row, {
        plan: facts.user.plan,
        platform,
        appVersion,
        signedUpAt: facts.user.signedUpAt,
        activeDays: facts.activeDays,
      })
    )
    .map((row) => ({
      source: "announcement" as const,
      key: row.id,
      priority: row.priority,
      view: announcementView(row),
    }));
}

/** What the host draws for one feature pop-up, as a dialog or a corner card. */
export function featureView(
  feature: FeaturePopupDef,
  delivery: "popup" | "notification"
): PopupView {
  return {
    id: momentId("feature", feature.slug),
    source: "feature",
    key: feature.slug,
    kind: "update",
    badge: "New feature",
    title: feature.title,
    body: feature.line,
    bullets: [],
    imageUrl: null,
    primary: {
      label: feature.primary.label,
      ...(feature.primary.href ? { href: feature.primary.href } : null),
      ...(feature.primary.action ? { action: feature.primary.action } : null),
    },
    secondary: feature.secondary,
    cards: [],
    feature: null,
    delivery,
  };
}

/**
 * The feature pop-ups that may be offered now (behind `whats_new_v2`): the
 * person's per-kind choice, their snoozes and skips, and the registry's
 * order. The shared coordinator applies the cap and the quiet rules after.
 */
async function featureCandidates(
  facts: PopupFacts,
  now: Date
): Promise<PopupCandidate[]> {
  // A flag that cannot be read is a flag that is off: the other popups go on.
  const on = await isFeatureEnabled(WHATS_NEW_V2, facts.user.id).catch(
    () => false
  );
  if (!on) return [];
  if (facts.whatsNew.whatsNewFrequency === "never") return [];
  const [nudges, shows] = await Promise.all([
    prisma.featureNudge.findMany({ where: { userId: facts.user.id } }),
    prisma.popupMomentView.findMany({
      where: { userId: facts.user.id, source: "feature", ...countedShow(now) },
      select: { key: true },
    }),
  ]);
  const states = new Map<string, NudgeState>(nudges.map((n) => [n.slug, n]));
  const offers = featureOffers({
    prefs: facts.whatsNew,
    states,
    shown: new Set(shows.map((s) => s.key)),
    now,
  });
  return offers.map(({ feature, delivery, reason }) => ({
    source: "feature" as const,
    key: feature.slug,
    // Registry order, earliest first.
    priority: FEATURE_POPUPS.length - FEATURE_POPUPS.indexOf(feature),
    view: featureView(feature, delivery),
    explicit: reason === "snoozed",
  }));
}

export interface NextPopupParams {
  platform: PopupPlatform;
  appVersion: string | null;
  /** Set when a limit has just blocked an action. */
  limit: PopupLimit | null;
  ctx: PopupContext;
  /** The device's zone, when it sent a real one; else the stored one is used. */
  timeZone?: string | null;
}

/** The advisory lock every popup source takes before it claims the slot. */
export function popupSlotLockSql(userId: string): Prisma.Sql {
  return Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`popup-slot:${userId}`}, 0))`;
}

/**
 * Inside `tx`, which already holds `popupSlotLockSql`: writes the show of the
 * winner so the next request (another tab, another device) sees it. Returns
 * false when this person already has that show (an announcement is once ever).
 */
async function writeShow(
  tx: Prisma.TransactionClient,
  userId: string,
  winner: PopupCandidate,
  now: Date
): Promise<boolean> {
  if (winner.source === "announcement") {
    const existing = await tx.announcementView.findUnique({
      where: {
        userId_announcementId: { userId, announcementId: winner.key },
      },
      select: { id: true, seenAt: true, shownAt: true },
    });
    if (!existing) {
      await tx.announcementView.create({
        data: { userId, announcementId: winner.key, shownAt: now },
      });
      return true;
    }
    const stale =
      existing.seenAt === null &&
      now.getTime() - existing.shownAt.getTime() >= RELEASE_WINDOW_MS;
    if (!stale) return false;
    // Re-claim the stale row: (userId, announcementId) is unique.
    await tx.announcementView.update({
      where: { id: existing.id },
      data: { shownAt: now, dismissedAt: null, clickedAt: null },
    });
    return true;
  }
  if (winner.source === "feature")
    return writeFeatureShow(tx, userId, winner.key, now);
  return (await recordPopupShown(userId, winner.source, winner.key, now, tx))
    .created;
}

/**
 * A feature may be shown more than once (a snooze comes due, a skipped one is
 * reminded), so unlike a moment it always gets a new row, except for a second
 * request inside the claim window (another tab). The snooze is spent and the
 * one reminder is counted here, in the same transaction as the claim.
 */
async function writeFeatureShow(
  tx: Prisma.TransactionClient,
  userId: string,
  slug: string,
  now: Date
): Promise<boolean> {
  const recent = await tx.popupMomentView.findFirst({
    where: {
      userId,
      source: "feature",
      key: slug,
      shownAt: { gt: newDate(now.getTime() - RELEASE_WINDOW_MS) },
    },
    select: { id: true },
  });
  if (recent) return false;
  const [state, before] = await Promise.all([
    tx.featureNudge.findUnique({
      where: { userId_slug: { userId, slug } },
      select: { snoozedUntil: true, skippedAt: true, remindedAt: true },
    }),
    tx.popupMomentView.count({
      where: { userId, source: "feature", key: slug, ...countedShow(now) },
    }),
  ]);
  await tx.popupMomentView.create({
    data: { userId, source: "feature", key: slug, shownAt: now },
  });
  if (state?.snoozedUntil) {
    await tx.featureNudge.update({
      where: { userId_slug: { userId, slug } },
      data: { snoozedUntil: null },
    });
  } else if (state?.skippedAt && !state.remindedAt && before > 0) {
    await tx.featureNudge.update({
      where: { userId_slug: { userId, slug } },
      data: { remindedAt: now },
    });
  }
  return true;
}

/**
 * The popup to show this person now, or null. Claims the slot on the server:
 * the pick and the write of the show happen in one transaction under a
 * per-person advisory lock, so two tabs or two devices asking at once get
 * one popup between them, not two. The later `shown` event is idempotent.
 */
export async function getNextPopup(
  userId: string,
  params: NextPopupParams,
  now: Date = newDate()
): Promise<PopupView | null> {
  const facts = await loadPopupFacts(userId, now);
  if (!facts) return null;

  const candidates: PopupCandidate[] = [
    ...trialMoments(
      facts.user.plan,
      facts.trialEndsAt,
      now,
      params.timeZone ?? facts.timeZone
    ),
  ];
  // Until onboarding is done, only a trial moment may show (review L7).
  if (facts.onboardingDone) {
    if (params.limit) {
      const moment = limitMoment(params.limit, facts.user.plan);
      if (moment) candidates.push(moment);
    }
    if (facts.user.productUpdates) {
      candidates.push(...(await featureCandidates(facts, now)));
      candidates.push(
        ...(await announcementCandidates(
          facts,
          params.platform,
          params.appVersion,
          now
        ))
      );
    }
  }
  if (candidates.length === 0) return null;

  // A cheap look first, without the lock: most requests end here.
  const outside = await loadPopupHistory(userId, now);
  if (!pickPopup(facts.user, candidates, outside, now, params.ctx)) {
    return null;
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(popupSlotLockSql(userId));
    // Re-read inside the lock: another request may have claimed the slot.
    const history = await loadPopupHistory(userId, now, tx);
    const winner = pickPopup(facts.user, candidates, history, now, params.ctx);
    if (!winner) return null;
    return (await writeShow(tx, userId, winner, now)) ? winner.view : null;
  });
}

/** The moment keys the event endpoint accepts for each source. */
function momentKeyValid(source: PopupSource, key: string): boolean {
  if (source === "limit") {
    return key.startsWith("limit:") && isPopupLimit(key.slice("limit:".length));
  }
  if (source === "trial") {
    return key === "trial:3d" || key === "trial:1d" || key === "trial:ended";
  }
  if (source === "feature") return featureBySlug(key) !== null;
  return /^[a-z0-9:_-]{1,64}$/.test(key);
}

/**
 * How far back a show of the same moment makes a new show a repeat. A limit
 * may come back after 7 days; a trial moment and a feedback prompt (keyed by
 * its own id) are once ever.
 */
function repeatSince(source: PopupSource, now: Date): Date | null {
  return source === "limit" ? newDate(now.getTime() - LIMIT_REPEAT_MS) : null;
}

/**
 * Writes one show to the shared history, once per moment: a second call for
 * the same moment (the client's `shown` after the server already claimed it,
 * a retry, another tab) writes nothing. The feedback prompt's show goes
 * through here (`source: "feedback"`) so it counts against the same cap.
 */
export async function recordPopupShown(
  userId: string,
  source: PopupSource,
  key: string,
  now: Date = newDate(),
  db: Pick<Prisma.TransactionClient, "popupMomentView"> = prisma
): Promise<{ id: string; created: boolean }> {
  const since = repeatSince(source, now);
  const existing = await db.popupMomentView.findFirst({
    where: {
      userId,
      source,
      key,
      ...(since ? { shownAt: { gt: since } } : {}),
      ...countedShow(now),
    },
    orderBy: { shownAt: "desc" },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };
  // A stale claim of the same moment is reused, not left beside a new one.
  const stale = await db.popupMomentView.findFirst({
    where: { userId, source, key, ...staleClaim(now) },
    orderBy: { shownAt: "desc" },
    select: { id: true },
  });
  if (stale) {
    await db.popupMomentView.update({
      where: { id: stale.id },
      data: { shownAt: now, dismissedAt: null, clickedAt: null },
    });
    return { id: stale.id, created: true };
  }
  const row = await db.popupMomentView.create({
    data: { userId, source, key, shownAt: now },
    select: { id: true },
  });
  return { id: row.id, created: true };
}

export type RecordEventResult = "ok" | "not_found";

/** Applies a `shown`, `dismiss` or `click` event for one popup the person was shown. */
export async function recordPopupEvent(
  userId: string,
  id: string,
  event: PopupEventName,
  now: Date = newDate(),
  remind?: RemindChoice
): Promise<RecordEventResult> {
  const moment = parseMomentId(id);
  if (moment) {
    if (!momentKeyValid(moment.source, moment.key)) return "not_found";
    // "Remind me" and "Don't remind me" belong to feature pop-ups only.
    if ((event === "snooze" || event === "mute") && moment.source !== "feature")
      return "not_found";
    if (event === "release") {
      await releaseMoment(userId, moment.source, moment.key, now);
      return "ok";
    }
    if (event === "shown") {
      // The server claimed the show in /next; this marks it drawn on screen.
      const { id: rowId } = await recordPopupShown(
        userId,
        moment.source,
        moment.key,
        now
      );
      await prisma.popupMomentView.update({
        where: { id: rowId },
        data: { seenAt: now },
      });
      return "ok";
    }
    if (moment.source === "feature") {
      await recordFeatureEvent(userId, moment.key, event, now, remind);
      return "ok";
    }
    const latest = await prisma.popupMomentView.findFirst({
      where: { userId, source: moment.source, key: moment.key },
      orderBy: { shownAt: "desc" },
      select: { id: true },
    });
    const stamp = event === "click" ? { clickedAt: now } : { dismissedAt: now };
    if (latest) {
      await prisma.popupMomentView.update({
        where: { id: latest.id },
        data: stamp,
      });
    } else {
      await prisma.popupMomentView.create({
        data: { userId, source: moment.source, key: moment.key, ...stamp },
      });
    }
    return "ok";
  }

  // Only a published announcement can have been shown (review L6).
  const exists = await prisma.announcement.findFirst({
    where: { id, status: AnnouncementStatus.published },
    select: { id: true },
  });
  if (!exists) return "not_found";
  if (event === "release") {
    await prisma.announcementView.deleteMany({
      where: releasable({ userId, announcementId: id }, now),
    });
    return "ok";
  }
  const stamp =
    event === "click"
      ? { clickedAt: now }
      : event === "dismiss"
        ? { dismissedAt: now }
        : { seenAt: now };
  await prisma.announcementView.upsert({
    where: { userId_announcementId: { userId, announcementId: id } },
    create: { userId, announcementId: id, shownAt: now, ...stamp },
    update: stamp,
  });
  return "ok";
}

/**
 * A feature pop-up's answer: the light dismiss (skipped), the primary button
 * (acted), "Remind me" (snoozed) or "Don't remind me" (muted). The show row
 * gets its stamp too, so the history says what happened.
 */
async function recordFeatureEvent(
  userId: string,
  slug: string,
  event: PopupEventName,
  now: Date,
  remind: RemindChoice | undefined
): Promise<void> {
  const latest = await prisma.popupMomentView.findFirst({
    where: { userId, source: "feature", key: slug },
    orderBy: { shownAt: "desc" },
    select: { id: true },
  });
  const stamp = event === "click" ? { clickedAt: now } : { dismissedAt: now };
  if (latest) {
    await prisma.popupMomentView.update({
      where: { id: latest.id },
      data: stamp,
    });
  } else {
    await prisma.popupMomentView.create({
      data: { userId, source: "feature", key: slug, ...stamp },
    });
  }
  const state =
    event === "click"
      ? { actedAt: now }
      : event === "snooze" && remind
        ? { snoozedUntil: snoozeUntil(remind, now) }
        : event === "mute"
          ? { muted: true }
          : { skippedAt: now };
  await prisma.featureNudge.upsert({
    where: { userId_slug: { userId, slug } },
    create: { userId, slug, ...state },
    update: state,
  });
}

/** Claimed in the last 10 minutes and never drawn: the only rows a release removes. */
function releasable<T extends object>(where: T, now: Date) {
  return {
    ...where,
    seenAt: null,
    shownAt: { gt: newDate(now.getTime() - RELEASE_WINDOW_MS) },
  };
}

/**
 * Gives back a slot the server claimed (in /next) but the browser never drew:
 * the page closed while the popup waited for a dialog or focus to end. Only
 * the newest claim of that moment, only if it is under 10 minutes old and was
 * never seen, so a release can never erase a popup the person saw.
 */
async function releaseMoment(
  userId: string,
  source: PopupSource,
  key: string,
  now: Date
): Promise<void> {
  const latest = await prisma.popupMomentView.findFirst({
    where: { userId, source, key },
    orderBy: { shownAt: "desc" },
    select: { id: true },
  });
  if (!latest) return;
  await prisma.popupMomentView.deleteMany({
    where: releasable({ id: latest.id }, now),
  });
}

function slotCandidate(
  source: Extract<PopupSource, "feedback">,
  key: string
): PopupCandidate {
  return {
    source,
    key,
    priority: 0,
    view: {
      id: momentId(source, key),
      source,
      key,
      kind: "update",
      badge: null,
      title: "",
      body: "",
      bullets: [],
      imageUrl: null,
      primary: null,
      secondary: null,
      cards: [],
      feature: null,
    },
  };
}

/**
 * For the feedback prompt (and any later popup source): may a popup from
 * `source` show to this person now under the shared rules (3-day cap, quiet
 * first days, not during onboarding)? A read without the lock, for a cheap
 * early "no". To actually show, claim with `claimPopupSlot` inside the
 * caller's transaction. The browser half is `usePopupSlot`.
 */
export async function popupSlotOpen(
  userId: string,
  source: Extract<PopupSource, "feedback">,
  key: string,
  ctx: PopupContext = {},
  now: Date = newDate()
): Promise<boolean> {
  const facts = await loadPopupFacts(userId, now);
  if (!facts || !facts.onboardingDone) return false;
  const history = await loadPopupHistory(userId, now);
  return (
    pickPopup(facts.user, [slotCandidate(source, key)], history, now, ctx) !==
    null
  );
}

/**
 * Claims the shared popup slot for `source`/`key` inside `tx`: takes the
 * per-person popup lock, re-checks the rules against the history as `tx`
 * sees it, and writes the show. True when this caller won the slot; then the
 * popup may show. The feedback prompt calls it in the same transaction that
 * creates its own row, so a lost race creates neither.
 */
export async function claimPopupSlot(
  tx: Prisma.TransactionClient,
  userId: string,
  source: Extract<PopupSource, "feedback">,
  key: string,
  now: Date = newDate()
): Promise<boolean> {
  await tx.$executeRaw(popupSlotLockSql(userId));
  const facts = await loadPopupFacts(userId, now);
  if (!facts || !facts.onboardingDone) return false;
  const history = await loadPopupHistory(userId, now, tx);
  const winner = pickPopup(
    facts.user,
    [slotCandidate(source, key)],
    history,
    now
  );
  if (!winner) return false;
  return (await recordPopupShown(userId, source, key, now, tx)).created;
}
