import { MCP_ANSWER_MAX_CHARS, answerText } from "../answer-size";

const rows = (n: number, size = 1_000) =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    text: "x".repeat(size),
  }));
const read = (payload: unknown) => {
  const text = answerText(payload);
  expect(text.length).toBeLessThanOrEqual(MCP_ANSWER_MAX_CHARS);
  return JSON.parse(text);
};

describe("the ceiling on a tool answer", () => {
  it("leaves an answer that fits exactly as it is", () => {
    const payload = { items: rows(20), nextCursor: "c", empty: null };
    expect(answerText(payload)).toBe(JSON.stringify(payload));
    expect(answerText(undefined)).toBeUndefined();
  });

  it("cuts the longest list, keeps the others and says how much is missing", () => {
    const out = read({ tasks: rows(280), projects: rows(3, 10) });
    expect(out.projects).toHaveLength(3);
    expect(out.truncated).toEqual([
      { list: "tasks", shown: out.tasks.length, total: 280 },
    ]);
    expect(out.tasks.length).toBeGreaterThan(60);
    expect(out.tasks[0].id).toBe("r0");
    expect(out.note).toMatch(/needt_list/);
  });

  it("drops a cursor that would skip the rows left out", () => {
    const out = read({ items: rows(50, 3_000), nextCursor: "after-50" });
    expect(out).not.toHaveProperty("nextCursor");
    expect(out.note).toContain(`limit ${out.items.length} or less`);
  });

  it("says where to read on in a page, also in its second part", () => {
    const first = read({ id: "p", blocks: rows(200) });
    expect(first.note).toContain(`blocksFrom: ${first.blocks.length}.`);
    const second = read({ id: "p", blocksFrom: 70, blocks: rows(130) });
    expect(second.note).toContain(`blocksFrom: ${70 + second.blocks.length}.`);
  });

  it("cuts inside a single row, and several lists when one is not enough", () => {
    const one = read({ items: [{ id: "a", subtasks: rows(200) }] });
    expect(one.items).toHaveLength(1);
    expect(one.truncated[0].list).toBe("items.0.subtasks");
    const two = read({ tasks: rows(150), events: rows(150) });
    expect(two.truncated.length).toBeGreaterThan(1);
  });

  it("does not loop or break a single long text", () => {
    const payload = { file: "x".repeat(MCP_ANSWER_MAX_CHARS + 5_000) };
    expect(answerText(payload)).toBe(JSON.stringify(payload));
  });
});
