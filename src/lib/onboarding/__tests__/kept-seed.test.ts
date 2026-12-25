/**
 * "Plan it differently" is part of the answers, so the commit (which plans
 * again from them) writes the days the week step showed.
 */
import { startingAnswers } from "../answers";
import { previewWeek } from "../server";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const answers = { ...startingAnswers(), seed: 3 };

const days = async (seed?: number) =>
  (
    await previewWeek({
      answers,
      userId: null,
      timeZone: "UTC",
      now: new Date("2026-10-21T10:00:00Z"),
      seed,
    })
  ).tasks.map((t) => [t.id, t.targets]);

it("plans from the answers' seed when the caller names none", async () => {
  expect(await days()).toEqual(await days(3));
  expect(await days()).not.toEqual(await days(0));
});
