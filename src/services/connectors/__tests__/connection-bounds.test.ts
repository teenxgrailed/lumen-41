/**
 * What a connection made for one workspace reaches in data that belongs to a
 * person: the real routes, with the token and the workspace given.
 */
import { NextRequest } from "next/server";

import { POST as undoAction } from "@/app/api/agent/actions/[id]/undo/route";
import { GET as listActions } from "@/app/api/agent/actions/route";
import { POST as undoRun } from "@/app/api/agent/runs/[id]/undo/route";
import { POST as cancelImport } from "@/app/api/connect/imports/[id]/cancel/route";
import { GET as listImports } from "@/app/api/connect/imports/route";
import { GET as listNotifications } from "@/app/api/connect/notifications/route";
import { POST as runOperation } from "@/app/api/connect/ops/[name]/route";
import {
  DELETE as deleteReminder,
  GET as getReminder,
} from "@/app/api/connect/reminders/[id]/route";
import {
  POST as createReminder,
  GET as listReminders,
} from "@/app/api/connect/reminders/route";
import { GET as listProposals } from "@/app/api/easy-start/proposals/route";
import { authenticateBlockingRequest } from "@/services/blocking/auth";
import {
  type BearerAuth,
  authenticateBearer,
} from "@/services/connectors/bearer";
import { listImportRuns } from "@/services/imports/service";
import { getNotificationFeed } from "@/services/notifications/feed";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { prisma } from "@/lib/prisma";

jest.mock("@/services/connectors/bearer", () => ({
  ...jest.requireActual("@/services/connectors/bearer"),
  authenticateBearer: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn(),
}));
jest.mock("@/lib/auth/email-verification-access", () => ({
  getEmailVerificationStatus: jest
    .fn()
    .mockResolvedValue({ required: false, verified: true }),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  accountRule: jest.fn(),
  enforceRateLimits: jest.fn(async () => null),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock("@/services/notifications/feed", () => ({
  ...jest.requireActual("@/services/notifications/feed"),
  getNotificationFeed: jest.fn(async () => ({ items: [] })),
}));
jest.mock("@/services/imports/service", () => ({
  ...jest.requireActual("@/services/imports/service"),
  importsEnabled: jest.fn(async () => true),
  listImportRuns: jest.fn(async () => []),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    agentAction: { findMany: jest.fn(), findFirst: jest.fn() },
    agentRun: { findFirst: jest.fn() },
    easyStartProposal: { findMany: jest.fn() },
    taskReminder: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    userSettings: { findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as {
  agentAction: { findMany: jest.Mock; findFirst: jest.Mock };
  agentRun: { findFirst: jest.Mock };
  easyStartProposal: { findMany: jest.Mock };
  taskReminder: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    updateMany: jest.Mock;
  };
};

const token = (workspaceId?: string): BearerAuth => ({
  userId: "user-1",
  kind: workspaceId ? "oauth" : "personal",
  scopes: ["needt.read", "needt.write"],
  ...(workspaceId ? { workspaceId } : {}),
});

function given(bearer: BearerAuth, id: string, kind: WorkspaceKind) {
  jest.mocked(authenticateBearer).mockResolvedValue(bearer);
  jest.mocked(resolveWorkspaceAccess).mockResolvedValue({
    enabled: true,
    workspaceId: id,
    workspaceKind: kind,
    role: WorkspaceRole.OWNER,
    dataScope: { mode: "workspace", workspaceId: id },
  });
}
const teamConnection = () => given(token("team"), "team", WorkspaceKind.SHARED);
const personalConnection = () =>
  given(token("personal"), "personal", WorkspaceKind.PERSONAL);
const personalToken = () => given(token(), "personal", WorkspaceKind.PERSONAL);

const req = (method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/any", {
    method,
    headers: { authorization: "Bearer t" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = { params: Promise.resolve({ id: "x1" }) };
const whereOf = (mock: jest.Mock) => mock.mock.calls[0][0].where;

beforeEach(() => {
  jest.clearAllMocks();
  for (const model of [db.agentAction, db.easyStartProposal, db.taskReminder])
    model.findMany.mockResolvedValue([]);
  for (const model of [db.agentAction, db.agentRun, db.taskReminder])
    model.findFirst.mockResolvedValue(null);
  db.taskReminder.updateMany.mockResolvedValue({ count: 0 });
});

describe("the action log", () => {
  it("lists and undoes the connection's workspace", async () => {
    teamConnection();
    await listActions(req());
    await undoAction(req("POST"), params);
    await undoRun(req("POST"), params);
    expect(whereOf(db.agentAction.findMany)).toMatchObject({
      workspaceId: "team",
    });
    expect(whereOf(db.agentAction.findFirst)).toMatchObject({
      id: "x1",
      workspaceId: "team",
    });
    expect(whereOf(db.agentRun.findFirst)).toMatchObject({
      id: "x1",
      workspaceId: "team",
    });
  });

  it("is the whole log for a personal token", async () => {
    personalToken();
    await listActions(req());
    await undoAction(req("POST"), params);
    expect(whereOf(db.agentAction.findMany)).toEqual({ userId: "user-1" });
    expect(whereOf(db.agentAction.findFirst)).toEqual({
      id: "x1",
      userId: "user-1",
    });
  });
});

describe("reminders", () => {
  const onTeamTasks = { task: { workspaceId: "team" } };

  it("are those on the workspace's tasks", async () => {
    teamConnection();
    await listReminders(req());
    await getReminder(req(), params);
    await deleteReminder(req("DELETE"), params);
    expect(whereOf(db.taskReminder.findMany)).toMatchObject(onTeamTasks);
    expect(whereOf(db.taskReminder.findFirst)).toMatchObject(onTeamTasks);
    expect(whereOf(db.taskReminder.updateMany)).toMatchObject(onTeamTasks);
  });

  it("without a task are set in the personal workspace", async () => {
    teamConnection();
    const response = await createReminder(
      req("POST", { title: "Call", at: "2027-01-02T10:00:00Z" })
    );
    expect(response.status).toBe(403);
  });

  it("include events and loose ones in the personal workspace", async () => {
    personalConnection();
    await listReminders(req());
    expect(whereOf(db.taskReminder.findMany)).toMatchObject({
      OR: [{ taskId: null }, { task: { workspaceId: "personal" } }],
    });
  });

  it("are all of the person's for a personal token", async () => {
    personalToken();
    await listReminders(req());
    expect(whereOf(db.taskReminder.findMany)).toEqual({
      userId: "user-1",
      canceledAt: null,
      deliveredAt: null,
    });
  });
});

it("easy start proposals are those of the workspace's tasks", async () => {
  teamConnection();
  await listProposals(req());
  expect(whereOf(db.easyStartProposal.findMany)).toMatchObject({
    task: { workspaceId: "team" },
  });
});

it("a connection whose workspace is not available is refused", async () => {
  given(token("team"), "personal", WorkspaceKind.PERSONAL);
  const response = await listReminders(req());
  expect(response.status).toBe(403);
  expect(db.taskReminder.findMany).not.toHaveBeenCalled();
});

it("cancelling an import needs the write scope", async () => {
  given(
    { ...token("personal"), scopes: ["needt.read"] },
    "personal",
    WorkspaceKind.PERSONAL
  );
  const response = await cancelImport(req("POST"), params);
  expect(response?.status).toBe(403);
});

describe("data about the person", () => {
  const operation = (name: string, body: unknown) =>
    runOperation(req("POST", body), { params: Promise.resolve({ name }) });

  it("is not for a connection made for a shared workspace", async () => {
    given(
      { ...token("team"), scopes: ["needt.read", "needt.write", "mail.read"] },
      "team",
      WorkspaceKind.SHARED
    );
    expect((await operation("personal.list", {})).status).toBe(403);
    expect((await operation("mail.to_task", { messageId: "m" })).status).toBe(
      403
    );
    const blocking = await authenticateBlockingRequest(
      req(),
      "test",
      WorkspaceRole.VIEWER
    );
    expect("response" in blocking && blocking.response.status).toBe(403);
  });

  it("gives the feed and the imports the connection's workspace", async () => {
    teamConnection();
    await listNotifications(req());
    await listImports(req());
    expect(getNotificationFeed).toHaveBeenCalledWith(
      expect.objectContaining({
        bounds: { workspaceId: "team", personal: false },
      })
    );
    expect(listImportRuns).toHaveBeenCalledWith("user-1", undefined, "team");
  });
});
