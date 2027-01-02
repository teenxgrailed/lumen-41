import { NextRequest } from "next/server";

import { GET, PATCH } from "@/app/api/user-settings/route";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { PREFS_MAX_BYTES, PREFS_MAX_KEYS } from "@/lib/needt3/prefs-limits";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/prisma", () => {
  const prisma: Record<string, unknown> = {
    userSettings: {
      upsert: jest.fn(async () => ({})),
      findUnique: jest.fn(async () => ({ userId: "u1", prefs: { a: 1 } })),
    },
    // Rows the merge wrote: 1, or 0 when a cap stops it.
    $executeRaw: jest.fn(async () => 1),
  };
  // One transaction: the callback runs against the same client.
  prisma.$transaction = jest.fn(async (run: (tx: unknown) => unknown) =>
    run(prisma)
  );
  return { prisma };
});

const upsert = prisma.userSettings.upsert as jest.Mock;
const raw = prisma.$executeRaw as unknown as jest.Mock;

const patch = async (body: unknown) =>
  (await PATCH(
    new NextRequest("http://localhost/api/user-settings", {
      method: "PATCH",
      body: JSON.stringify(body),
    })
  ))!;

beforeEach(() => {
  jest.clearAllMocks();
  (authenticateRequest as jest.Mock).mockResolvedValue({ userId: "u1" });
});

describe("PATCH /api/user-settings prefs", () => {
  it("never replaces the stored map: prefs is merged by Postgres in one statement", async () => {
    const res = await patch({ theme: "dark", prefs: { b: 2, gone: null } });
    expect(res.status).toBe(200);
    // The plain update carries every field but prefs.
    const args = upsert.mock.calls[0][0];
    expect(args.update).toEqual({ theme: "dark" });
    // A new row starts empty; the capped merge below fills it.
    expect(args.create.prefs).toEqual({});
    // One `prefs || patch - removed` statement, scoped to the person.
    expect(raw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = raw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('"prefs" = (COALESCE("prefs", \'{}\'::jsonb) ||');
    expect(sql).toContain(") - ?::text[]");
    // The caps are checked on the merged value, in the same statement.
    expect(sql).toContain("octet_length(");
    expect(sql).toContain("jsonb_object_keys(");
    // A map stored past a cap is never locked: the bound is the larger of
    // the cap and what is stored now.
    expect(sql).toContain(
      "<= GREATEST(?, octet_length(COALESCE(\"prefs\", '{}'::jsonb)::text))"
    );
    expect(sql).toContain(
      "<= GREATEST(?, (SELECT count(*) FROM jsonb_object_keys(COALESCE(\"prefs\", '{}'::jsonb))))"
    );
    const patchJson = JSON.stringify({ b: 2 });
    expect(values).toEqual([
      patchJson,
      ["gone"],
      "u1",
      patchJson,
      ["gone"],
      PREFS_MAX_BYTES,
      patchJson,
      ["gone"],
      PREFS_MAX_KEYS,
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // The answer is the row as stored after the merge.
    expect(await res.json()).toEqual({ userId: "u1", prefs: { a: 1 } });
  });

  it("leaves prefs alone when a write does not send them", async () => {
    await patch({ theme: "light" });
    expect(raw).not.toHaveBeenCalled();
    expect(upsert.mock.calls[0][0].update).toEqual({ theme: "light" });
  });

  it("saves the feedback-prompt switch as a boolean and refuses anything else", async () => {
    expect((await patch({ feedbackPrompts: false })).status).toBe(200);
    expect(upsert.mock.calls[0][0].update).toEqual({ feedbackPrompts: false });
    upsert.mockClear();
    expect((await patch({ feedbackPrompts: "off" })).status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("a merge past the size or key cap writes nothing and answers 413", async () => {
    raw.mockResolvedValueOnce(0);
    const res = await patch({ theme: "dark", prefs: { big: "x" } });
    expect(res.status).toBe(413);
    // Nothing comes back as saved: the transaction (theme included) failed.
    expect(prisma.userSettings.findUnique).not.toHaveBeenCalled();
  });

  it("rejects keys that could reach a prototype", async () => {
    for (const key of ["__proto__", "constructor", "prototype"]) {
      const res = await PATCH(
        new NextRequest("http://localhost/api/user-settings", {
          method: "PATCH",
          body: `{"prefs":{"${key}":{"polluted":true}}}`,
        })
      );
      expect(res!.status).toBe(400);
    }
    expect(raw).not.toHaveBeenCalled();
  });

  it("stores Always easy start's mode and excluded projects as typed columns", async () => {
    const res = await patch({
      easyStartMode: "suggest",
      easyStartExcludedProjectIds: ["p1", "p2"],
    });
    expect(res.status).toBe(200);
    expect(upsert.mock.calls[0][0].update).toEqual({
      easyStartMode: "suggest",
      easyStartExcludedProjectIds: ["p1", "p2"],
    });
    // typed columns, so no prefs merge ran
    expect(raw).not.toHaveBeenCalled();
  });

  it("stores the Idea cards switch as a typed column", async () => {
    for (const ideaCardsEnabled of [false, true]) {
      upsert.mockClear();
      const res = await patch({ ideaCardsEnabled });
      expect(res.status).toBe(200);
      expect(upsert.mock.calls[0][0].update).toEqual({ ideaCardsEnabled });
    }
    // typed column, so no prefs merge ran
    expect(raw).not.toHaveBeenCalled();
  });

  it("refuses an Idea cards value that is not a boolean", async () => {
    expect((await patch({ ideaCardsEnabled: "off" })).status).toBe(400);
    expect((await patch({ ideaCardsEnabled: null })).status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("accepts each mode and an empty exclusion list", async () => {
    for (const easyStartMode of ["auto", "suggest", "off"]) {
      expect((await patch({ easyStartMode })).status).toBe(200);
    }
    expect((await patch({ easyStartExcludedProjectIds: [] })).status).toBe(200);
  });

  it("refuses an unknown mode, a non-list, and a list that is too long", async () => {
    expect((await patch({ easyStartMode: "always" })).status).toBe(400);
    expect((await patch({ easyStartMode: true })).status).toBe(400);
    expect((await patch({ easyStartExcludedProjectIds: "p1" })).status).toBe(
      400
    );
    expect((await patch({ easyStartExcludedProjectIds: [""] })).status).toBe(
      400
    );
    expect(
      (
        await patch({
          easyStartExcludedProjectIds: Array.from(
            { length: 201 },
            (_, i) => `p${i}`
          ),
        })
      ).status
    ).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("accepts null for a checked key (removal), still rejects a bad value", async () => {
    expect((await patch({ prefs: { taskView: null } })).status).toBe(200);
    expect((await patch({ prefs: { taskView: "nonsense" } })).status).toBe(400);
  });
});

describe("PATCH /api/user-settings prefs.showAgentHubTasks", () => {
  it.each([true, false, null])("accepts %s", async (value) => {
    expect((await patch({ prefs: { showAgentHubTasks: value } })).status).toBe(
      200
    );
  });

  it.each(["yes", 1, {}])("rejects %p", async (value) => {
    expect((await patch({ prefs: { showAgentHubTasks: value } })).status).toBe(
      400
    );
  });
});

describe("PATCH /api/user-settings prefs.sheetStyle", () => {
  it.each(["popup", "classic", "white"])("stores %s", async (value) => {
    const res = await patch({ prefs: { sheetStyle: value } });
    expect(res.status).toBe(200);
    expect(raw).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(raw.mock.calls[0])).toContain(value);
  });
  it("refuses a value that is not one of the three, writing nothing", async () => {
    const res = await patch({ prefs: { sheetStyle: "glass" } });
    expect(res.status).toBe(400);
    expect(raw).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
  it("lets the key be removed (back to the default)", async () => {
    const res = await patch({ prefs: { sheetStyle: null } });
    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/user-settings prefs.startScreen", () => {
  it.each(["last", "home", "tasks", "calendar"])("stores %s", async (value) => {
    const res = await patch({ prefs: { startScreen: value } });
    expect(res.status).toBe(200);
    expect(raw).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(raw.mock.calls[0])).toContain(value);
  });
  it("refuses anything else, writing nothing", async () => {
    for (const value of ["Last", "settings", "", 3, true, {}]) {
      expect((await patch({ prefs: { startScreen: value } })).status).toBe(400);
    }
    expect(raw).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
  it("lets the key be removed (back to Last screen)", async () => {
    expect((await patch({ prefs: { startScreen: null } })).status).toBe(200);
  });
});

describe("PATCH /api/user-settings prefs.lastScreen", () => {
  const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it("stores the screen stamped with the server's clock, not the sender's", async () => {
    const res = await patch({
      prefs: { lastScreen: { path: "/pages/abc?tab=x", at: 1 } },
    });
    expect(res.status).toBe(200);
    expect(raw).toHaveBeenCalledTimes(1);
    const values = raw.mock.calls[0].slice(1);
    expect(values[0]).toBe(
      JSON.stringify({ lastScreen: { path: "/pages/abc?tab=x", at: NOW } })
    );
  });

  it("stores a path with only a path sent", async () => {
    expect(
      (await patch({ prefs: { lastScreen: { path: "/mail" } } })).status
    ).toBe(200);
  });

  it("drops the parameters of one-off flows from the stored path", async () => {
    await patch({ prefs: { lastScreen: { path: "/today?launch=new-task" } } });
    expect(raw.mock.calls[0][1]).toBe(
      JSON.stringify({ lastScreen: { path: "/today", at: NOW } })
    );
  });

  it("refuses screens that are never remembered or are not local, writing nothing", async () => {
    for (const lastScreen of [
      { path: "/settings" },
      { path: "/auth/signin" },
      { path: "/setup" },
      { path: "https://evil.example/tasks" },
      { path: "//evil.example" },
      { path: 5 },
      {},
      "/tasks",
      5,
    ]) {
      expect((await patch({ prefs: { lastScreen } })).status).toBe(400);
    }
    expect(raw).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it("lets the key be removed", async () => {
    expect((await patch({ prefs: { lastScreen: null } })).status).toBe(200);
  });
});

describe("GET /api/user-settings", () => {
  const get = async () =>
    (await GET(new NextRequest("http://localhost/api/user-settings")))!;

  it("says when onboarding finished, without the account itself", async () => {
    upsert.mockResolvedValueOnce({
      userId: "u1",
      user: { onboardingCompletedAt: new Date("2027-01-01T10:00:00Z") },
    });
    expect(await (await get()).json()).toEqual({
      userId: "u1",
      onboardingCompletedAt: "2027-01-01T10:00:00.000Z",
    });
    expect(upsert.mock.calls[0][0].include).toEqual({
      user: { select: { onboardingCompletedAt: true } },
    });
  });

  it("says null while onboarding is not finished", async () => {
    upsert.mockResolvedValueOnce({
      userId: "u1",
      user: { onboardingCompletedAt: null },
    });
    expect((await (await get()).json()).onboardingCompletedAt).toBeNull();
  });
});
