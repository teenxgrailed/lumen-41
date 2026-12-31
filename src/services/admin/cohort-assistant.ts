import { DAILY_AGENT_PURPOSE } from "@/services/daily-agent/prompt";

import { prisma } from "@/lib/prisma";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETURN_DAYS = [7, 14] as const;
/**
 * A sign-in that was revoked is deleted 30 days later, so for older accounts
 * "never connected" is not known. Only sign-ups this recent are compared.
 */
export const COMPARED_DAYS = 30;
/** A split over fewer people than this would describe single persons. */
export const SMALLEST_GROUP = 3;

type Share = { people: number; outOf: number };
type CameBack = { day: number } & Share;

export interface CohortAssistant {
  /** Connected Claude, ChatGPT or any other client to Needt, by sign-in or token. */
  connectedAssistant: Share;
  dailyAgentSetUp: Share;
  /**
   * In the last 7 days, of those connected. A visit is the person in the app;
   * a call is their AI. Neither counts as the other.
   */
  last7Days: { visited: number; called: number; calledOnly: number };
  /**
   * Latest visit at least `day` times 24 hours after signing up, out of those
   * who signed up that long ago. Both groups hold only people who finished
   * onboarding (the others never had the chance to connect) and signed up in
   * the last `COMPARED_DAYS` days. A day where either group has fewer than
   * three people is left out; null when no day is left.
   */
  cameBack: { connected: CameBack[]; others: CameBack[] } | null;
  warnings: string[];
}

export interface AssistantFacts {
  /** Everyone who ever connected a client, with its latest call when known. */
  connected: ReadonlyMap<string, Date | null>;
  dailyAgent: ReadonlySet<string>;
}

type Visitor = {
  id: string;
  createdAt: Date | null;
  lastActiveAt: Date | null;
  onboardingCompletedAt: Date | null;
};

function cameBack(users: readonly Visitor[], now: Date): CameBack[] {
  return RETURN_DAYS.map((day) => {
    const old = users.filter(
      ({ createdAt }) =>
        createdAt && now.getTime() - createdAt.getTime() >= day * DAY_MS
    );
    return {
      day,
      people: old.filter(
        ({ createdAt, lastActiveAt }) =>
          lastActiveAt &&
          lastActiveAt.getTime() - createdAt!.getTime() >= day * DAY_MS
      ).length,
      outOf: old.length,
    };
  });
}

/** The sums for one cohort; no account leaves this function. */
export function computeAssistant(
  users: readonly Visitor[],
  facts: AssistantFacts,
  now: Date
): CohortAssistant {
  const connected = users.filter(({ id }) => facts.connected.has(id));
  const others = users.filter(({ id }) => !facts.connected.has(id));
  const recent = (at: Date | null | undefined) =>
    Boolean(at && now.getTime() - at.getTime() < 7 * DAY_MS);
  const visited = connected.filter((user) => recent(user.lastActiveAt));
  const called = connected.filter(({ id }) => recent(facts.connected.get(id)));
  const compared = (group: readonly Visitor[]) =>
    cameBack(
      group.filter(
        (user) =>
          user.onboardingCompletedAt &&
          user.createdAt &&
          now.getTime() - user.createdAt.getTime() <= COMPARED_DAYS * DAY_MS
      ),
      now
    );
  const rows = { connected: compared(connected), others: compared(others) };
  const shown = RETURN_DAYS.filter((day) =>
    [rows.connected, rows.others].every(
      (group) => group.find((row) => row.day === day)!.outOf >= SMALLEST_GROUP
    )
  );
  const keep = (group: CameBack[]) =>
    group.filter((row) => (shown as readonly number[]).includes(row.day));
  return {
    connectedAssistant: { people: connected.length, outOf: users.length },
    dailyAgentSetUp: {
      people: users.filter(({ id }) => facts.dailyAgent.has(id)).length,
      outOf: users.length,
    },
    last7Days: {
      visited: visited.length,
      called: called.length,
      calledOnly: called.filter((user) => !recent(user.lastActiveAt)).length,
    },
    cameBack: shown.length
      ? { connected: keep(rows.connected), others: keep(rows.others) }
      : null,
    warnings: [
      "Connecting happens inside the app, so whoever came back had more chances to connect: a difference here does not show that connecting made them come back.",
      `cameBack compares only people who finished onboarding and signed up in the last ${COMPARED_DAYS} days: ended connections are deleted after that, so for older accounts connectedAssistant is too low. A revoked Default token is forgotten at once, whatever the age.`,
      "Somebody whose AI works in Needt while they never open the app counts as not back: see calledOnly.",
      "Connected means any client: a script or the browser extension with a token counts like Claude. A call can be a scheduled run.",
      ...(shown.length < RETURN_DAYS.length && users.length > 0
        ? [
            `cameBack leaves out a day when either group has fewer than ${SMALLEST_GROUP} people.`,
          ]
        : []),
    ],
  };
}

/**
 * Who connected an AI, from what is already stored: sign-ins that carry Needt
 * scopes (Needt Budget signs in through the same door with none), tokens that
 * were used, and changes an outside client made.
 */
export async function assistantFacts(ids: string[]): Promise<AssistantFacts> {
  const connected = new Map<string, Date | null>();
  if (!ids.length) return { connected, dailyAgent: new Set() };
  const userId = { in: ids };
  const [signIns, named, legacy, agents, changes, daily] = await Promise.all([
    prisma.oAuthToken.groupBy({
      by: ["userId"],
      where: { userId, scope: { contains: "needt." } },
      _max: { lastUsedAt: true },
    }),
    prisma.personalApiToken.groupBy({
      by: ["userId"],
      where: { userId, lastUsedAt: { not: null } },
      _max: { lastUsedAt: true },
    }),
    prisma.connectorSettings.findMany({
      where: { userId, tokenLastUsedAt: { not: null } },
      select: { userId: true, tokenLastUsedAt: true },
    }),
    prisma.hubAgent.findMany({
      // An agent row outlives the sign-in it came with.
      where: {
        userId,
        OR: [
          { token: { lastUsedAt: { not: null } } },
          { connectionKey: { startsWith: "oauth:" } },
        ],
      },
      select: {
        userId: true,
        lastSeenAt: true,
        token: { select: { lastUsedAt: true } },
      },
    }),
    prisma.agentAction.groupBy({
      by: ["userId"],
      where: { userId, actor: "mcp" },
      _max: { createdAt: true },
    }),
    prisma.hubRecurrence.findMany({
      where: { userId, purpose: DAILY_AGENT_PURPOSE },
      select: { userId: true },
    }),
  ]);
  const add = (id: string, at: Date | null | undefined) => {
    const known = connected.get(id);
    if (!known || (at && at > known)) connected.set(id, at ?? known ?? null);
  };
  for (const row of signIns) add(row.userId, row._max.lastUsedAt);
  for (const row of named) add(row.userId, row._max.lastUsedAt);
  for (const row of legacy) add(row.userId, row.tokenLastUsedAt);
  for (const row of agents) {
    add(row.userId, row.token?.lastUsedAt ?? row.lastSeenAt);
  }
  for (const row of changes) add(row.userId, row._max.createdAt);
  return { connected, dailyAgent: new Set(daily.map((row) => row.userId)) };
}
