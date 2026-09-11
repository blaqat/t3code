import { describe, expect, it } from "vite-plus/test";

import {
  compareSortableText,
  initialDirForValues,
  nextColumnSort,
  nextKeyedTableSort,
  parseSortableNumber,
  sortIndicesByValues,
} from "./tableSort";

describe("sortable cell values", () => {
  it("reads currency, percents, and grouped numbers", () => {
    expect(parseSortableNumber("$1,234.50")).toBe(1234.5);
    expect(parseSortableNumber("12%")).toBe(12);
    expect(parseSortableNumber("gpt-4")).toBeNull();
    expect(parseSortableNumber("")).toBeNull();
  });

  it("compares numbers ahead of text and keeps empty cells last", () => {
    expect(compareSortableText("$10", "$2")).toBeGreaterThan(0);
    expect(compareSortableText("10", "alpha")).toBeLessThan(0);
    expect(compareSortableText("", "alpha")).toBeGreaterThan(0);
    expect(compareSortableText("file-10", "file-2")).toBeGreaterThan(0);
  });
});

describe("column sort cycling", () => {
  it("starts on the chosen column, flips, then restores the original order", () => {
    expect(nextColumnSort(null, 1, "desc")).toEqual({ column: 1, dir: "desc" });
    expect(nextColumnSort({ column: 1, dir: "desc" }, 1, "desc")).toEqual({
      column: 1,
      dir: "asc",
    });
    expect(nextColumnSort({ column: 1, dir: "asc" }, 1, "desc")).toBeNull();
    expect(nextColumnSort({ column: 1, dir: "desc" }, 0, "asc")).toEqual({
      column: 0,
      dir: "asc",
    });
  });

  it("flips an implicit keyed sort on the first click of that column", () => {
    expect(nextKeyedTableSort(null, "cost", { key: "cost", dir: "desc" }, "desc")).toEqual({
      key: "cost",
      dir: "asc",
    });
    expect(nextKeyedTableSort(null, "model", { key: "cost", dir: "desc" }, "asc")).toEqual({
      key: "model",
      dir: "asc",
    });
  });
});

describe("row order", () => {
  it("picks descending numbers and ascending text as the first click", () => {
    expect(initialDirForValues(["$2", "$10", ""])).toBe("desc");
    expect(initialDirForValues(["beta", "alpha"])).toBe("asc");
  });

  it("orders rows by the selected column without moving empty cells ahead", () => {
    expect(sortIndicesByValues(["b", "a", "c"], "asc")).toEqual([1, 0, 2]);
    expect(sortIndicesByValues(["$2", "$10", ""], "desc")).toEqual([1, 0, 2]);
  });
});
