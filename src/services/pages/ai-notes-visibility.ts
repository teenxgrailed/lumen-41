import { PageAuthor } from "@prisma/client";

import { AI_NOTES_VISIBLE } from "@/lib/feature-flags-keys";

/**
 * Which pages a person sees in their own lists (owner decision, 19.12.26).
 *
 * A page an assistant created (`Page.createdBy = AI`: Needt Ask, MCP and
 * connect agents, the daily agent) stays out of the person's Docs, sidebar,
 * search and Home until they turn on "Show AI notes and memory" in Settings
 * (`UserSettings.showAiNotes`, off by default). The page flips to HUMAN the
 * moment a person writes to it or renames it (see `page-write-path.ts` and
 * `updatePage`), so a page the person edited is theirs and never hidden.
 *
 * This only decides what a person's lists show. Agents (`ai: true` actors) and
 * every direct read by id are untouched, so MCP and the API keep working.
 * `AI_NOTES_VISIBLE` is the kill switch that turns the hiding off per account
 * or for everybody without a deploy.
 */

/** True when AI-created pages must be left out of this person's lists. */
export async function aiNotesHiddenFor(userId: string): Promise<boolean> {
  const { prisma } = await import("@/lib/prisma");
  const [settings, everywhere] = await Promise.all([
    prisma.userSettings.findUnique({
      where: { userId },
      select: { showAiNotes: true },
    }),
    // Loaded on use: the flags module pulls the entitlement code, which the
    // page service should not drag into every importer.
    import("@/lib/feature-flags")
      .then((flags) => flags.isFeatureEnabled(AI_NOTES_VISIBLE, userId))
      .catch(() => false),
  ]);
  if (everywhere) return false;
  return settings?.showAiNotes !== true;
}

export async function setShowAiNotes(userId: string, show: boolean) {
  const { prisma } = await import("@/lib/prisma");
  await prisma.userSettings.upsert({
    where: { userId },
    update: { showAiNotes: show },
    create: {
      userId,
      showAiNotes: show,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
}

export async function isShowingAiNotes(userId: string) {
  const { prisma } = await import("@/lib/prisma");
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: { showAiNotes: true },
  });
  return row?.showAiNotes === true;
}

type Hideable = {
  id: string;
  parentId: string | null;
  createdBy: PageAuthor;
};

/**
 * Drops the AI-created pages. A page a person wrote that sits under a hidden
 * one moves up to its nearest page that stays (or to the top), so nothing is
 * orphaned under a parent the list no longer shows.
 */
export function withoutAiCreated<T extends Hideable>(rows: readonly T[]): T[] {
  const hidden = new Map<string, string | null>();
  for (const row of rows) {
    if (row.createdBy === PageAuthor.AI) hidden.set(row.id, row.parentId);
  }
  if (hidden.size === 0) return [...rows];
  const lift = (parentId: string | null): string | null => {
    const seen = new Set<string>();
    let cursor = parentId;
    while (cursor && hidden.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = hidden.get(cursor) ?? null;
    }
    return cursor;
  };
  return rows
    .filter((row) => !hidden.has(row.id))
    .map((row) =>
      row.parentId && hidden.has(row.parentId)
        ? { ...row, parentId: lift(row.parentId) }
        : row
    );
}
