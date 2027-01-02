import { getAdminFoundUs } from "@/services/admin/found-us";

import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findMany: jest.fn() } },
}));

const row = (over: Record<string, unknown> = {}) => ({
  email: "a@gmail.com",
  role: "user",
  internal: false,
  sandboxKind: null,
  sourceShownAt: null,
  sourceChoice: null,
  sourceText: null,
  sourceAnsweredAt: null,
  ...over,
});
const at = new Date("2027-01-03T00:00:00Z");

it("counts choices, skips and silence, and lists texts without who wrote them", async () => {
  jest.mocked(prisma.user.findMany).mockResolvedValue([
    row({ sourceChoice: "reddit", sourceAnsweredAt: at }),
    row({
      sourceChoice: "other",
      sourceText: "zine, ask me at me@x.com",
      sourceAnsweredAt: at,
    }),
    row({
      sourceChoice: "other",
      sourceText: "a podcast",
      sourceAnsweredAt: at,
    }),
    row({ sourceAnsweredAt: at }),
    row({ sourceShownAt: at }),
    row(),
    row({ internal: true, sourceChoice: "x", sourceAnsweredAt: at }),
  ] as never);

  const result = await getAdminFoundUs("2027-01-01", ["tester"]);

  expect(result).toMatchObject({
    accounts: 6,
    skipped: 1,
    notAnswered: 2,
    notAnsweredSeen: 1,
    texts: ["a podcast", "zine, ask me at [address]"],
  });
  expect(result.choices).toMatchObject({ reddit: 1, other: 2, x: 0 });
  expect(JSON.stringify(result)).not.toContain("@");
  expect(jest.mocked(prisma.user.findMany).mock.calls[0][0]!.where).toEqual({
    sourceAsk: true,
    onboardingCompletedAt: { not: null },
    createdAt: { gte: new Date("2027-01-01T00:00:00.000Z") },
    id: { notIn: ["tester"] },
  });
});
