import { DAILY_AGENT_PURPOSE } from "@/services/daily-agent/prompt";

import { prisma } from "@/lib/prisma";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETURN_DAYS = [7, 14] as const;
/** A split over fewer people than this would describe single persons. */
export const SMALLEST_GROUP = 3;

type Share = { people: number; outOf: number };
type CameBack = { day: number } & Share;

export interface CohortAssistant {
  /** Connected Claude, ChatGPT or another client to Needt, by sign-in or token. */
  connectedAssistant: Share;
  dailyAgentSetUp: Share;
  /**
   * In the last 7 days, of those connected. A visit is the person in the app;
   * a call is their AI. Neither counts as the other.
   */
  last7Days: { visited: number; called: number; calledOnly: number };
  /**
   * Latest visit at least `day` times 24 hours after signing up, out of those
   * who signed up that long ago. Null when either group is too small to split.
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
  const small =
    connected.length < SMALLEST_GROUP || others.length < SMALLEST_GROUP;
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
    cameBack: small
      ? null
      : { connected: cameBack(connected, now), others: cameBack(others, now) },
    warnings: [
      "Connecting happens inside the app, so whoever came back had more chances to connect: a difference here does not show that connecting made them come back.",
      "A sign-in connection that ended more than 30 days ago and never changed anything in Needt is no longer stored, so connectedAssistant can be too low.",
      ...(small && users.length > 0
        ? [
            `cameBack is not split: one of the groups has fewer than ${SMALLEST_GROUP} people.`,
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
      where: { userId, token: { lastUsedAt: { not: null } } },
      select: { userId: true, token: { select: { lastUsedAt: true } } },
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
  for (const row of agents) add(row.userId, row.token?.lastUsedAt);
  for (const row of changes) add(row.userId, row._max.createdAt);
  return { connected, dailyAgent: new Set(daily.map((row) => row.userId)) };
}
