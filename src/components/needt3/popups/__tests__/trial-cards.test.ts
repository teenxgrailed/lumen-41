import { PLAN_LIMITS } from "@/lib/plan-limits";

import { trialCards } from "../copy";

it("says what Free really changes, with the number the server enforces", () => {
  const { cards } = trialCards({
    daysLeft: 2,
    onKeep: () => undefined,
    onStayFree: () => undefined,
  });
  const free = cards[1].body;
  expect(free).toBe(
    `Your tasks, pages and habits stay. Needt's built-in AI turns off, and Needt auto-schedules up to ${PLAN_LIMITS.FREE.autoScheduledTasks} tasks a month.`
  );
  // Boards, goals and extra habits stay editable: nothing "pauses".
  expect(free).not.toMatch(/pause/i);
  expect(PLAN_LIMITS.FREE.aiAgent).toBe(false);
});
