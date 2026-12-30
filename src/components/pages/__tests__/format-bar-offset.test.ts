import {
  type BarPlace,
  barOffset,
} from "@/components/pages/table/format-bar-offset";

// A table 632 wide with 34 px rows, its top at 300.
const row = (index: number, rows = 1) => ({
  left: 500,
  right: 700,
  top: 300 + 34 * index,
  bottom: 300 + 34 * (index + rows),
});
const place = (index: number, more: Partial<BarPlace> = {}): BarPlace => ({
  selection: row(index, 2),
  bar: { left: 480, width: 240, height: 38 },
  header: { left: 100, right: 732, top: 300, bottom: 334 },
  tableBar: { width: 355, height: 38 },
  viewTop: 60,
  ...more,
});
/** The bar's box after the distance is applied. */
const landed = (given: BarPlace) => {
  const by = barOffset(given);
  const { mainAxis, crossAxis } =
    typeof by === "number" ? { mainAxis: by, crossAxis: 0 } : by;
  const top = given.selection.top - given.bar.height - mainAxis;
  return {
    left: given.bar.left + crossAxis,
    top,
    bottom: top + given.bar.height,
  };
};

it("stands above the table, left of its bar, for the top rows", () => {
  for (const index of [0, 1, 2]) {
    expect(landed(place(index))).toEqual({ left: 100, top: 254, bottom: 292 });
  }
});

it("stays over the selection where the column names are clear of it", () => {
  expect(barOffset(place(3))).toBe(10);
  expect(barOffset(place(9))).toBe(10);
});

it("goes one row higher when the table is too narrow for both bars", () => {
  const header = { left: 100, right: 600, top: 300, bottom: 334 };
  expect(landed(place(1, { header }))).toEqual({
    left: 100,
    top: 208,
    bottom: 246,
  });
});

it("goes under the selection when there is no room above", () => {
  expect(landed(place(1, { viewTop: 280 }))).toEqual({
    left: 480,
    top: 412,
    bottom: 450,
  });
});
