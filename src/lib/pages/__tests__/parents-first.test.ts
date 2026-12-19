import { parentsFirst } from "../parents-first";

describe("parentsFirst", () => {
  it("puts each page after its ancestors in the batch", () => {
    const rows = [
      { id: "c", parentId: "b" },
      { id: "b", parentId: "a" },
      { id: "a", parentId: null },
      { id: "x", parentId: "outside" },
    ];
    expect(parentsFirst(rows, ["c", "x", "b", "a"])).toEqual([
      "x",
      "a",
      "b",
      "c",
    ]);
  });
  it("survives a cycle and unknown ids", () => {
    const rows = [
      { id: "a", parentId: "b" },
      { id: "b", parentId: "a" },
    ];
    expect(parentsFirst(rows, ["a", "b", "zz"]).sort()).toEqual([
      "a",
      "b",
      "zz",
    ]);
  });
});
