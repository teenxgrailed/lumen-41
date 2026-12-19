import { fallbackToolFromMessage } from "../chat-fallback";

const name = (message: string) =>
  fallbackToolFromMessage(message)?.name ?? null;

describe("fallbackToolFromMessage", () => {
  it.each([
    "reschedule my tasks",
    "Please reschedule everything after lunch",
    "schedule my day",
    "schedule my tasks for tomorrow",
    "replan the week",
    "can you reschedule my afternoon?",
    "Schedule it",
  ])("runs auto_schedule for the order %j", (message) => {
    expect(name(message)).toBe("auto_schedule");
  });

  it.each([
    "what's my schedule?",
    "What is on my schedule today",
    "show schedule",
    "show me my schedule for Friday",
    "is my schedule full tomorrow?",
    "my schedule",
    "when is my next meeting scheduled?",
    "what should I reschedule?",
  ])("only reads for the question %j", (message) => {
    expect(name(message)).toBe("query_schedule");
  });

  it.each([
    "what's next",
    "What should I work on?",
    "what should i do next",
    "what next",
  ])("reads for %j", (message) => {
    expect(name(message)).toBe("query_schedule");
  });

  it("does not treat the word next inside other text as a question about the plan", () => {
    expect(name("remind me about my next dentist visit")).toBeNull();
    expect(name("next week I travel")).toBeNull();
  });

  it("still creates a task", () => {
    expect(fallbackToolFromMessage("create a task called Buy milk.")).toEqual({
      name: "create_task",
      arguments: { title: "Buy milk", autoSchedule: true },
    });
  });

  it("returns nothing for small talk", () => {
    expect(name("thanks")).toBeNull();
  });
});
