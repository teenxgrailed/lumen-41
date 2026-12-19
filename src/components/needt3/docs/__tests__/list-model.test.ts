import {
  DEFAULT_LIST_PREFS,
  clickSelection,
  filterDocs,
  gridKeyAction,
  parseListPrefs,
  pinnedFirst,
  reorderPositions,
} from "../list-model";
import { nextSort, sortDocs } from "../sort";

const doc = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  isFavorite: false,
  byAi: false,
  createdAt: null,
  updatedAt: null,
  ...extra,
});

describe("filterDocs / pinnedFirst", () => {
  const list = [
    doc("a"),
    doc("b", { isFavorite: true }),
    doc("c", { byAi: true }),
    doc("d", { isFavorite: true }),
  ];
  it("filters pinned and AI-written", () => {
    expect(filterDocs(list, "pinned").map((d) => d.id)).toEqual(["b", "d"]);
    expect(filterDocs(list, "ai").map((d) => d.id)).toEqual(["c"]);
    expect(filterDocs(list, "all")).toHaveLength(4);
  });
  it("puts pinned first and keeps each part's order", () => {
    expect(pinnedFirst(list).map((d) => d.id)).toEqual(["b", "d", "a", "c"]);
  });
});

describe("parseListPrefs", () => {
  it("defaults on missing or malformed values", () => {
    expect(parseListPrefs(null)).toEqual(DEFAULT_LIST_PREFS);
    expect(parseListPrefs("{bad")).toEqual(DEFAULT_LIST_PREFS);
    expect(parseListPrefs('{"filter":"nope","pinnedTop":"x"}')).toEqual(
      DEFAULT_LIST_PREFS
    );
  });
  it("reads a stored choice", () => {
    expect(parseListPrefs('{"filter":"pinned","pinnedTop":false}')).toEqual({
      filter: "pinned",
      pinnedTop: false,
    });
  });
});

describe("Manual sort", () => {
  it("orders by position and never flips direction", () => {
    const list = [
      doc("a", { position: 3 }),
      doc("b", { position: 1 }),
      doc("c", { position: 2 }),
    ];
    expect(
      sortDocs(list, { key: "manual", dir: "asc" }).map((d) => d.id)
    ).toEqual(["b", "c", "a"]);
    expect(nextSort({ key: "manual", dir: "asc" }, "manual")).toEqual({
      key: "manual",
      dir: "asc",
    });
    expect(nextSort({ key: "name", dir: "asc" }, "manual").dir).toBe("asc");
  });
});

describe("reorderPositions", () => {
  it("writes one midpoint when there is room", () => {
    const list = [
      { id: "a", position: 1024 },
      { id: "b", position: 2048 },
      { id: "c", position: 3072 },
    ];
    expect(reorderPositions(list, "c", 1)).toEqual({ c: 1536 });
    expect(reorderPositions(list, "a", 2)).toEqual({ a: 4096 });
    expect(reorderPositions(list, "c", 0)).toEqual({ c: 0 });
  });
  it("renumbers when positions tie", () => {
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(reorderPositions(list, "c", 1)).toEqual({
      a: 1024,
      c: 2048,
      b: 3072,
    });
  });
  it("ignores impossible moves", () => {
    expect(reorderPositions([{ id: "a" }], "a", 0)).toEqual({});
    expect(reorderPositions([{ id: "a" }], "zzz", 0)).toEqual({});
  });
});

describe("clickSelection", () => {
  const ids = ["a", "b", "c", "d"];
  it("toggles", () => {
    expect([...clickSelection(new Set(), ids, "b", null, false)]).toEqual([
      "b",
    ]);
    expect([...clickSelection(new Set(["b"]), ids, "b", "b", false)]).toEqual(
      []
    );
  });
  it("adds a range from the anchor with Shift", () => {
    expect(
      [...clickSelection(new Set(["d"]), ids, "a", "c", true)].sort()
    ).toEqual(["a", "b", "c", "d"]);
  });
});

describe("gridKeyAction", () => {
  const k = (key: string, mods: Record<string, boolean> = {}) => ({
    key,
    ...mods,
  });
  it("moves by one and by a row, clamped", () => {
    expect(gridKeyAction(k("ArrowRight"), 0, 10, 4, false)).toEqual({
      kind: "move",
      to: 1,
    });
    expect(gridKeyAction(k("ArrowDown"), 1, 10, 4, false)).toEqual({
      kind: "move",
      to: 5,
    });
    expect(gridKeyAction(k("ArrowLeft"), 0, 10, 4, false)).toBeNull();
    expect(gridKeyAction(k("End"), 2, 10, 4, false)).toEqual({
      kind: "move",
      to: 9,
    });
  });
  it("reorders with Alt only in Manual", () => {
    expect(
      gridKeyAction(k("ArrowRight", { altKey: true }), 0, 3, 3, true)
    ).toEqual({ kind: "reorder", to: 1 });
    expect(
      gridKeyAction(k("ArrowRight", { altKey: true }), 0, 3, 3, false)
    ).toBeNull();
  });
  it("maps the action keys", () => {
    const at = (e: ReturnType<typeof k>) => gridKeyAction(e, 0, 3, 3, false);
    expect(at(k("Enter"))).toEqual({ kind: "open", newTab: false });
    expect(at(k("Enter", { metaKey: true }))).toEqual({
      kind: "open",
      newTab: true,
    });
    expect(at(k("F2"))?.kind).toBe("rename");
    expect(at(k("p"))?.kind).toBe("pin");
    expect(at(k("d", { metaKey: true }))?.kind).toBe("duplicate");
    expect(at(k("d", { ctrlKey: true }))?.kind).toBe("duplicate");
    expect(at(k("Delete"))?.kind).toBe("trash");
    expect(at(k("Backspace", { metaKey: true }))?.kind).toBe("trash");
    expect(at(k("Backspace"))).toBeNull();
    expect(at(k("c", { metaKey: true }))?.kind).toBe("copy-link");
    expect(at(k("a", { metaKey: true }))?.kind).toBe("select-all");
    expect(at(k("x"))?.kind).toBe("toggle-select");
    expect(at(k(" "))?.kind).toBe("toggle-select");
    expect(at(k("Escape"))?.kind).toBe("clear");
    expect(at(k("n"))?.kind).toBe("new");
    expect(at(k("q"))).toBeNull();
    expect(at(k("p", { shiftKey: true }))).toBeNull();
  });
});
