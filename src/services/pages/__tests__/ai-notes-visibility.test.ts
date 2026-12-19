import { listPages } from "@/services/pages/page-service";
import { WorkspaceRole } from "@prisma/client";

import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";

import {
  aiNotesHiddenFor,
  withoutAiCreated,
} from "../ai-notes-visibility";

const findMany = jest.fn();
const settingsFind = jest.fn();
const flagEnabled = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    page: { findMany: (...args: unknown[]) => findMany(...args) },
    userSettings: {
      findUnique: (...args: unknown[]) => settingsFind(...args),
    },
  },
}));
jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: (...args: unknown[]) => flagEnabled(...args),
}));

const page = (
  id: string,
  createdBy: "HUMAN" | "AI",
  parentId: string | null = null
) => ({
  id,
  userId: "me",
  parentId,
  createdBy,
  isPrivate: false,
  accessGrants: [],
});

const workspace = {
  workspaceId: "w1",
  role: WorkspaceRole.EDITOR,
  dataScope: { mode: "workspace", workspaceId: "w1" },
} as unknown as WorkspaceAccess;

beforeEach(() => {
  jest.clearAllMocks();
  settingsFind.mockResolvedValue(null);
  flagEnabled.mockResolvedValue(false);
  findMany.mockResolvedValue([
    page("mine", "HUMAN"),
    page("ai-note", "AI"),
    page("ai-parent", "AI"),
    page("mine-under-ai", "HUMAN", "ai-parent"),
  ]);
});

describe("aiNotesHiddenFor", () => {
  it("hides by default, for a person with no settings row", async () => {
    expect(await aiNotesHiddenFor("me")).toBe(true);
  });

  it("hides when the setting is off and shows when it is on", async () => {
    settingsFind.mockResolvedValue({ showAiNotes: false });
    expect(await aiNotesHiddenFor("me")).toBe(true);
    settingsFind.mockResolvedValue({ showAiNotes: true });
    expect(await aiNotesHiddenFor("me")).toBe(false);
  });

  it("the kill switch shows everything again", async () => {
    flagEnabled.mockResolvedValue(true);
    expect(await aiNotesHiddenFor("me")).toBe(false);
  });

  it("a failing flag read falls back to the person's own setting", async () => {
    flagEnabled.mockRejectedValue(new Error("db down"));
    expect(await aiNotesHiddenFor("me")).toBe(true);
  });
});

describe("withoutAiCreated", () => {
  it("drops AI pages and lifts a person's page out from under one", () => {
    const rows = [
      page("a", "HUMAN"),
      page("b", "AI", "a"),
      page("c", "HUMAN", "b"),
      page("d", "AI"),
      page("e", "HUMAN", "d"),
    ];
    const out = withoutAiCreated(rows);
    expect(out.map((r) => [r.id, r.parentId])).toEqual([
      ["a", null],
      ["c", "a"],
      ["e", null],
    ]);
  });

  it("returns the same rows when nothing is AI", () => {
    const rows = [page("a", "HUMAN"), page("b", "HUMAN", "a")];
    expect(withoutAiCreated(rows)).toEqual(rows);
  });
});

describe("listPages", () => {
  const person = { userId: "me", workspace };

  it("leaves AI-created pages out of a person's list by default", async () => {
    const pages = await listPages(person);
    expect(pages.map((p) => p.id)).toEqual(["mine", "mine-under-ai"]);
    expect(pages.find((p) => p.id === "mine-under-ai")?.parentId).toBeNull();
  });

  it("lists them, flagged, once Show AI notes and memory is on", async () => {
    settingsFind.mockResolvedValue({ showAiNotes: true });
    const pages = await listPages(person);
    expect(pages.map((p) => p.id)).toEqual([
      "mine",
      "ai-note",
      "ai-parent",
      "mine-under-ai",
    ]);
    expect(pages.find((p) => p.id === "ai-note")?.createdBy).toBe("AI");
  });

  it("never hides anything from an AI actor, so MCP and agents keep working", async () => {
    const pages = await listPages({ ...person, ai: true });
    expect(pages.map((p) => p.id)).toEqual([
      "mine",
      "ai-note",
      "ai-parent",
      "mine-under-ai",
    ]);
    expect(settingsFind).not.toHaveBeenCalled();
  });

  it("includeAi lists them for an explicit caller", async () => {
    const pages = await listPages(person, { includeAi: true });
    expect(pages).toHaveLength(4);
  });
});
