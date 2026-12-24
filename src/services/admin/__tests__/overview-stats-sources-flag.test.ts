/** `signup_source` off: the overview reads and answers what it did before. */
import { withoutEmptySignupSource } from "@/services/account/account-export";

import { isFeatureEnabledForEveryone } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

import {
  getOverviewStats,
  getSignupSourceCounts,
} from "../overview-stats-data";

jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabledForEveryone: jest.fn(),
}));
jest.mock("@/lib/prisma", () => {
  const table = () => ({
    findMany: jest.fn().mockResolvedValue([]),
    groupBy: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
  });
  const tables: Record<string, ReturnType<typeof table>> = {};
  return {
    prisma: new Proxy(
      {},
      { get: (_, name: string) => (tables[name] ??= table()) }
    ),
  };
});

const flag = isFeatureEnabledForEveryone as jest.Mock;
const read = prisma.signupSource.findMany as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("off: no sign-up source query and no key in the answer", async () => {
  flag.mockResolvedValue(false);
  expect(await getOverviewStats()).not.toHaveProperty("signupSources");
  expect(await getSignupSourceCounts()).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

it("on: reads the table and answers per source", async () => {
  flag.mockResolvedValue(true);
  expect(await getSignupSourceCounts()).toEqual([]);
  expect(read).toHaveBeenCalled();
});

it("an export has no sign-up source key unless something is stored", () => {
  expect(withoutEmptySignupSource({ id: "u", signupSource: null })).toEqual({
    id: "u",
  });
  const stored = { id: "u", signupSource: { source: "tiktok" } };
  expect(withoutEmptySignupSource(stored)).toBe(stored);
});
