import type { V3Doc } from "@/lib/needt3/map";

import { inverseOps, sendChunks } from "../docs-bulk";

const doc = (id: string, extra: Partial<V3Doc> = {}): V3Doc => ({
  id,
  title: id,
  icon: null,
  coverUrl: null,
  isFavorite: false,
  trashedAt: null,
  projectId: null,
  style: null,
  createdAt: null,
  updatedAt: null,
  ...extra,
});

const cache = new Map<string, V3Doc>([
  ["a", doc("a")],
  ["b", doc("b", { isFavorite: true, projectId: "p1", position: 5 })],
  ["c", doc("c", { projectId: "p2", trashedAt: "2026-12-01T00:00:00Z" })],
]);
const read = (id: string) => cache.get(id);

describe("inverseOps", () => {
  it("unpins only the documents a pin changed", () => {
    expect(inverseOps({ action: "pin", ids: ["a", "b"] }, read)).toEqual([
      { action: "unpin", ids: ["a"] },
    ]);
    expect(inverseOps({ action: "pin", ids: ["b"] }, read)).toEqual([]);
  });
  it("restores what a trash sent away", () => {
    expect(inverseOps({ action: "trash", ids: ["a", "c"] }, read)).toEqual([
      { action: "restore", ids: ["a"] },
    ]);
  });
  it("moves each document back to its own project", () => {
    expect(
      inverseOps(
        { action: "move", ids: ["a", "b", "c"], projectId: "p2" },
        read
      )
    ).toEqual([
      { action: "move", ids: ["a"], projectId: null },
      { action: "move", ids: ["b"], projectId: "p1" },
    ]);
  });
  it("puts positions back", () => {
    expect(
      inverseOps(
        { action: "reorder", ids: ["a", "b"], positions: { a: 1, b: 2 } },
        read
      )
    ).toEqual([
      { action: "reorder", ids: ["a", "b"], positions: { a: 0, b: 5 } },
    ]);
  });
});

describe("sendChunks", () => {
  const ids = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => `d${from + i}`);

  it("keeps going after a failed chunk and counts its documents as failed", async () => {
    let call = 0;
    const out = await sendChunks(
      [{ action: "pin", ids: ids(250) }],
      async (op) => {
        call += 1;
        if (call === 2) throw new Error("boom");
        return { updated: op.ids, failed: [] };
      }
    );
    expect(call).toBe(3);
    expect(out.updated).toHaveLength(150);
    expect(out.failed).toHaveLength(100);
    expect(out.failed[0]).toEqual({ id: "d100", error: "boom" });
  });

  it("throws when nothing was written, so the change is reverted", async () => {
    await expect(
      sendChunks([{ action: "pin", ids: ids(3) }], async () => {
        throw new Error("down");
      })
    ).rejects.toThrow("down");
  });
});
