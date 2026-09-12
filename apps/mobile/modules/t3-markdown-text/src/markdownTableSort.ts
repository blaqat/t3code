import type { MarkdownNode } from "react-native-nitro-markdown/headless";

import {
  initialDirForValues,
  nextColumnSort,
  sortIndicesByValues,
  type ColumnSort,
} from "@t3tools/shared/tableSort";

export function markdownTableCellText(cell: MarkdownNode | undefined): string {
  if (!cell) return "";
  if (cell.content !== undefined) return cell.content;
  return (cell.children ?? []).map(markdownTableCellText).join("");
}

export function nextMarkdownTableSort(
  current: ColumnSort | null,
  clicked: number,
  rows: readonly MarkdownNode[],
): ColumnSort | null {
  const values = rows.map((row) => markdownTableCellText(row.children?.[clicked]));
  return nextColumnSort(current, clicked, initialDirForValues(values));
}

export function sortMarkdownTableRows(
  rows: readonly MarkdownNode[],
  sort: ColumnSort,
): MarkdownNode[] {
  const values = rows.map((row) => markdownTableCellText(row.children?.[sort.column]));
  return sortIndicesByValues(values, sort.dir).flatMap((index) => {
    const row = rows[index];
    return row ? [row] : [];
  });
}
