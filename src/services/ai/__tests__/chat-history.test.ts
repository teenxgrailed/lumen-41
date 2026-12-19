import {
  CHAT_HISTORY_WINDOW,
  actionNote,
  toHistoryMessages,
} from "../chat-history";

const payload = (...labels: string[]) => ({
  runId: "run_abcdefghijklmnopqrstuvwx",
  actions: labels.map((label, i) => ({
    actionId: `act_${i}`,
    label,
    undoable: true,
  })),
  sources: [],
});

describe("chat history for the model", () => {
  it("window is 30 rows", () => {
    expect(CHAT_HISTORY_WINDOW).toBe(30);
  });

  it("appends what the assistant did to its reply, labels only", () => {
    const [user, assistant] = toHistoryMessages([
      {
        role: "assistant",
        content: "Done.",
        toolPayload: payload('Created task "X"', 'Moved "Y" to Fri'),
      },
      { role: "user", content: "add X and move Y" },
    ]);
    expect(user).toEqual({ role: "user", content: "add X and move Y" });
    expect(assistant.content).toBe(
      'Done.\n[Done earlier: Created task "X"; Moved "Y" to Fri]'
    );
    expect(assistant.content).not.toContain("act_");
    expect(assistant.content).not.toContain("run_abc");
  });

  it("keeps the order oldest first and skips other roles", () => {
    const out = toHistoryMessages([
      { role: "assistant", content: "c" },
      { role: "system", content: "x" },
      { role: "user", content: "b" },
      { role: "assistant", content: "a" },
    ]);
    expect(out.map((m) => m.content)).toEqual(["a", "b", "c"]);
  });

  it("leaves a reply without actions, or with a confirmation payload, unchanged", () => {
    expect(actionNote(null)).toBe("");
    expect(actionNote({ requestedTool: "delete_task", arguments: {} })).toBe(
      ""
    );
    expect(actionNote({ actions: [] })).toBe("");
    expect(actionNote({ actions: [{ label: "  " }, null, 3] })).toBe("");
  });

  it("caps the note at 300 characters and keeps it closed", () => {
    const note = actionNote(
      payload(
        ...Array.from(
          { length: 30 },
          (_, i) => `Created task "Task number ${i}"`
        )
      )
    );
    expect(note.length).toBeLessThanOrEqual(300);
    expect(note.startsWith("[Done earlier: ")).toBe(true);
    expect(note.endsWith("…]")).toBe(true);
  });

  it("strips ids from a label", () => {
    const note = actionNote(
      payload(
        "Moved cm1abcdefghijklmnopqrstuv to Fri",
        "Edited 123e4567-e89b-12d3-a456-426614174000 page"
      )
    );
    expect(note).not.toMatch(/cm1abc|123e4567/);
    expect(note).toContain("Moved");
  });
});
