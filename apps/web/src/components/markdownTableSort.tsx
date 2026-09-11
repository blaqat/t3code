import { ChevronDownIcon, ChevronsUpDownIcon, ChevronUpIcon } from "lucide-react";
import {
  Children,
  cloneElement,
  isValidElement,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import {
  initialDirForValues,
  nextColumnSort,
  sortIndicesByValues,
  type ColumnSort,
} from "../lib/tableSort";

type TableSectionProps = {
  "aria-sort"?: "ascending" | "descending" | "none";
  children?: ReactNode;
  className?: string;
  key?: React.Key;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  tabIndex?: number;
};

function isHtmlTag(node: ReactNode, tag: string): node is ReactElement<TableSectionProps> {
  return isValidElement(node) && node.type === tag;
}

function sectionChildren(node: ReactElement<TableSectionProps>): ReactNode[] {
  return Children.toArray(node.props.children);
}

export function reactNodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(reactNodeText).join("");
  if (!isValidElement(node)) return "";
  const props = node.props as { children?: ReactNode; "aria-hidden"?: string | boolean };
  if (props["aria-hidden"] === true || props["aria-hidden"] === "true") return "";
  return reactNodeText(props.children);
}

function rowCells(row: ReactElement<TableSectionProps>): ReactElement<TableSectionProps>[] {
  return sectionChildren(row).filter(
    (child): child is ReactElement<TableSectionProps> =>
      isHtmlTag(child, "th") || isHtmlTag(child, "td"),
  );
}

function cellTextAt(row: ReactElement<TableSectionProps>, column: number): string {
  const cell = rowCells(row)[column];
  return cell ? reactNodeText(cell.props.children) : "";
}

function bodyRowsFrom(children: readonly ReactNode[]): ReactElement<TableSectionProps>[] {
  const tbody = children.find((child) => isHtmlTag(child, "tbody"));
  const rows = tbody
    ? sectionChildren(tbody).filter((child) => isHtmlTag(child, "tr"))
    : children.filter((child) => isHtmlTag(child, "tr"));
  return rows.filter((row) => rowCells(row).some((cell) => cell.type === "td"));
}

function decorateHeadRow(
  row: ReactElement<TableSectionProps>,
  sort: ColumnSort | null,
  onSort: (column: number) => void,
): ReactElement<TableSectionProps> {
  let columnIndex = 0;
  return cloneElement(
    row,
    undefined,
    sectionChildren(row).map((child) => {
      if (!isHtmlTag(child, "th")) return child;
      const thisColumn = columnIndex;
      columnIndex += 1;
      const activeDir = sort?.column === thisColumn ? sort.dir : null;
      const previousOnClick = child.props.onClick;
      const previousOnKeyDown = child.props.onKeyDown;
      const SortIcon =
        activeDir === "asc"
          ? ChevronUpIcon
          : activeDir === "desc"
            ? ChevronDownIcon
            : ChevronsUpDownIcon;
      return cloneElement(child, {
        "aria-sort":
          activeDir === "asc" ? "ascending" : activeDir === "desc" ? "descending" : "none",
        className: [child.props.className, "chat-markdown-sortable-head"].filter(Boolean).join(" "),
        tabIndex: 0,
        onClick: (event: MouseEvent<HTMLElement>) => {
          previousOnClick?.(event);
          if (event.defaultPrevented) return;
          onSort(thisColumn);
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
          previousOnKeyDown?.(event);
          if (event.defaultPrevented) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSort(thisColumn);
          }
        },
        children: (
          <>
            <span className="chat-markdown-sort-label">{child.props.children}</span>
            <SortIcon className="chat-markdown-sort-icon size-3" aria-hidden />
          </>
        ),
      });
    }),
  );
}

function reorderBody(
  tbody: ReactElement<TableSectionProps>,
  rows: readonly ReactElement<TableSectionProps>[],
  sort: ColumnSort,
): ReactElement<TableSectionProps> {
  const values = rows.map((row) => cellTextAt(row, sort.column));
  const order = sortIndicesByValues(values, sort.dir);
  const sorted = order.flatMap((index) => {
    const row = rows[index];
    return row ? [cloneElement(row, { key: row.key ?? index })] : [];
  });
  return cloneElement(tbody, undefined, sorted);
}

export function nextMarkdownTableSort(
  current: ColumnSort | null,
  clicked: number,
  rows: readonly ReactElement[],
): ColumnSort | null {
  const values = rows.map((row) => cellTextAt(row as ReactElement<TableSectionProps>, clicked));
  return nextColumnSort(current, clicked, initialDirForValues(values));
}

export function markdownTableBodyRows(children: ReactNode): ReactElement[] {
  return bodyRowsFrom(Children.toArray(children));
}

export function decorateMarkdownTableChildren(
  children: ReactNode,
  sort: ColumnSort | null,
  onSort: (column: number) => void,
): ReactNode {
  const nodes = Children.toArray(children);
  const rows = bodyRowsFrom(nodes);
  if (rows.length < 2) return children;

  return nodes.map((node, index) => {
    if (isHtmlTag(node, "thead")) {
      return cloneElement(
        node,
        { key: node.key ?? index },
        sectionChildren(node).map((child) =>
          isHtmlTag(child, "tr") ? decorateHeadRow(child, sort, onSort) : child,
        ),
      );
    }
    if (isHtmlTag(node, "tbody") && sort) {
      return cloneElement(reorderBody(node, rows, sort), { key: node.key ?? index });
    }
    return node;
  });
}
