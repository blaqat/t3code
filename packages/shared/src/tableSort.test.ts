import { describe, expect, it } from "vite-plus/test";

import {
  initialDirForValues,
  nextColumnSort,
  nextKeyedTableSort,
  sortIndicesByValues,
} from "./tableSort.ts";

describe("table sort", () => {
  it("infers numeric columns and keeps empty values last", () => {
    expect(initialDirForValues(["$2.00", "", "$10.00"])).toBe("desc");
    expect(sortIndicesByValues(["$2.00", "", "$10.00"], "desc")).toEqual([2, 0, 1]);
  });

  it("toggles a markdown column through its default and cleared states", () => {
    expect(nextColumnSort(null, 0, "asc")).toEqual({ column: 0, dir: "asc" });
    expect(nextColumnSort({ column: 0, dir: "asc" }, 0, "asc")).toEqual({
      column: 0,
      dir: "desc",
    });
    expect(nextColumnSort({ column: 0, dir: "desc" }, 0, "asc")).toBeNull();
  });

  it("uses the implicit keyed sort as the first toggle state", () => {
    expect(nextKeyedTableSort(null, "cost", { key: "cost", dir: "desc" }, "desc")).toEqual({
      key: "cost",
      dir: "asc",
    });
  });
});
