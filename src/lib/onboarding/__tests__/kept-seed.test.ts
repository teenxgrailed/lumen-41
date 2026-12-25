/**
 * "Plan it differently" is part of the answers, so the commit (which plans
 * again from them) writes the days the week step showed.
 */
import { startingAnswers } from "../answers";
import { planWeek } from "../plan";
import { previewWeek } from "../server";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const now = new Date("2026-10-21T10:00:00Z");
const days = (p: ReturnType<typeof planWeek>) =>
  p.tasks.map((t) => [t.id, t.targets]);

it("plans from the answers' seed when the caller names none", async () => {
  const answers = { ...startingAnswers(), seed: 3 };
  const shown = planWeek({
    answers,
    events: null,
    timeZone: "UTC",
    now,
    seed: 3,
  });
  const written = await previewWeek({
    answers,
    userId: null,
    timeZone: "UTC",
    now,
  });
  expect(days(written)).toEqual(days(shown));
  const unshuffled = planWeek({
    answers,
    events: null,
    timeZone: "UTC",
    now,
    seed: 0,
  });
  expect(days(written)).not.toEqual(days(unshuffled));
});
