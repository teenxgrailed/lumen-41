/**
 * "Where did you find Needt?": the route and the service behind it, against an
 * in-memory user table that applies the same `where` filters as Prisma.
 */
import { NextRequest } from "next/server";

import { GET, POST } from "@/app/api/account/found-us/route";
import { readFileSync } from "node:fs";

import { authenticateRequest } from "@/lib/auth/api-auth";

type Row = Record<string, unknown> & { id: string };

const rows = new Map<string, Row>();
const matches = (row: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => row[k] === v);

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        rows.get(where.id) ?? null,
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const hit = [...rows.values()].filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
  },
}));
jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const fresh = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  email: `${id}@gmail.com`,
  role: "user",
  internal: false,
  sandboxKind: null,
  onboardingCompletedAt: new Date("2027-01-02T10:00:00Z"),
  sourceAsk: true,
  sourceShownAt: null,
  sourceChoice: null,
  sourceText: null,
  sourceAnsweredAt: null,
  ...over,
});

const signIn = (userId: string) =>
  jest.mocked(authenticateRequest).mockResolvedValue({ userId });
const url = "http://localhost/api/account/found-us";
const ask = async () =>
  (await (await GET(new NextRequest(url)))!.json()).ask as boolean;
const send = (body: unknown) =>
  POST(
    new NextRequest(url, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

beforeEach(() => {
  rows.clear();
  rows.set("me", fresh("me"));
  rows.set("them", fresh("them"));
  signIn("me");
});

it("asks a new account that finished setup", async () => {
  expect(await ask()).toBe(true);
});

it.each([
  ["made before the question shipped", { sourceAsk: false }],
  ["still in setup", { onboardingCompletedAt: null }],
  ["a sandbox (demo or reviewer) account", { sandboxKind: "REVIEWER" }],
  ["marked internal", { internal: true }],
  ["an admin", { role: "admin" }],
])("does not ask an account %s", async (_name, over) => {
  rows.set("me", fresh("me", over));
  expect(await ask()).toBe(false);
});

it("stays for three days from the first time on screen", async () => {
  expect((await send({ action: "seen" }))!.status).toBe(200);
  const first = rows.get("me")!.sourceShownAt as Date;
  expect(first).toBeInstanceOf(Date);
  expect(await ask()).toBe(true);
  // a later look does not restart the clock
  await send({ action: "seen" });
  expect(rows.get("me")!.sourceShownAt).toBe(first);
});

it.each([
  [71, true],
  [72, false],
])("%i hours after it was first shown, asks: %s", async (hours, expected) => {
  const shown = new Date(Date.now() - hours * 60 * 60 * 1000);
  rows.set("me", fresh("me", { sourceShownAt: shown }));
  expect(await ask()).toBe(expected);
});

it("never asks again after Skip, and Skip cannot be overwritten", async () => {
  await send({ action: "skip" });
  expect(await ask()).toBe(false);
  await send({ action: "answer", choice: "reddit" });
  expect(rows.get("me")!.sourceChoice).toBeNull();
});

it("stores the first answer only", async () => {
  await send({ action: "answer", choice: "other", text: "  a newsletter " });
  await send({ action: "answer", choice: "x" });
  expect(rows.get("me")).toMatchObject({
    sourceChoice: "other",
    sourceText: "a newsletter",
  });
  expect(rows.get("me")!.sourceAnsweredAt).toBeInstanceOf(Date);
  expect(await ask()).toBe(false);
});

it.each([
  ["an unknown choice", { action: "answer", choice: "tv" }],
  [
    "a text over 80 characters",
    { action: "answer", choice: "other", text: "a".repeat(81) },
  ],
  ["a text without Other", { action: "answer", choice: "x", text: "hi" }],
  ["somebody else's id", { action: "answer", choice: "x", userId: "them" }],
  ["a body that is not JSON", "nope"],
])("rejects %s and writes nothing", async (_name, body) => {
  expect((await send(body))!.status).toBe(400);
  expect(rows.get("me")).toEqual(fresh("me"));
  expect(rows.get("them")).toEqual(fresh("them"));
});

it("writes to the signed-in person's row only", async () => {
  await send({ action: "answer", choice: "github" });
  expect(rows.get("them")).toEqual(fresh("them"));
});

it("writes nothing for an account that is never asked", async () => {
  rows.set("me", fresh("me", { sourceAsk: false }));
  await send({ action: "answer", choice: "x" });
  expect(rows.get("me")!.sourceChoice).toBeNull();
});

it("leaves accounts that existed before the migration unasked", () => {
  const sql = readFileSync(
    "prisma/migrations/20270101120000_found_us/migration.sql",
    "utf8"
  );
  expect(sql).toMatch(/"sourceAsk" BOOLEAN NOT NULL DEFAULT false/);
  expect(sql).toMatch(/"sourceAsk" SET DEFAULT true/);
});
