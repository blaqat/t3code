import { describe, expect, it } from "vite-plus/test";
import type { MarkdownNode } from "react-native-nitro-markdown/headless";

import { nextMarkdownTableSort, sortMarkdownTableRows } from "./markdownTableSort";

function row(...values: string[]): MarkdownNode {
  return {
    type: "table_row",
    children: values.map((content) => ({
      type: "table_cell",
      children: [{ type: "text", content }],
    })),
  };
}

describe("markdown table sort", () => {
  it("sorts rows from a tapped numeric header and cycles direction", () => {
    const rows = [row("alpha", "$2"), row("beta", "$10"), row("gamma", "")];
    const descending = nextMarkdownTableSort(null, 1, rows);

    expect(descending).toEqual({ column: 1, dir: "desc" });
    expect(sortMarkdownTableRows(rows, descending!)).toEqual([rows[1], rows[0], rows[2]]);
    expect(nextMarkdownTableSort(descending, 1, rows)).toEqual({ column: 1, dir: "asc" });
  });
});
