import { Children, createElement, isValidElement, type ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";

import {
  decorateMarkdownTableChildren,
  nextMarkdownTableSort,
  reactNodeText,
} from "./markdownTableSort";

function row(tag: "th" | "td", ...cells: string[]) {
  return createElement(
    "tr",
    null,
    cells.map((text, index) => createElement(tag, { key: index }, text)),
  );
}

function tableChildren(headers: string[], body: string[][]) {
  return [
    createElement("thead", { key: "head" }, row("th", ...headers)),
    createElement(
      "tbody",
      { key: "body" },
      body.map((cells) => row("td", ...cells)),
    ),
  ];
}

function bodyRowText(children: ReactNode): string[] {
  const tbody = Children.toArray(children).find(
    (node) => isValidElement(node) && node.type === "tbody",
  );
  if (!isValidElement<{ children?: ReactNode }>(tbody)) return [];
  return Children.toArray(tbody.props.children).map((rowNode) => {
    if (!isValidElement<{ children?: ReactNode }>(rowNode)) return "";
    return Children.toArray(rowNode.props.children)
      .map((cellNode) =>
        isValidElement<{ children?: ReactNode }>(cellNode)
          ? reactNodeText(cellNode.props.children)
          : "",
      )
      .join("|");
  });
}

const bodyRows = [row("td", "beta", "$2"), row("td", "alpha", "$10"), row("td", "gamma", "$3")];

describe("markdown table sort", () => {
  it("reorders body rows from a header click and restores the original order on the third click", () => {
    const children = tableChildren(
      ["Name", "Count"],
      [
        ["beta", "$2"],
        ["alpha", "$10"],
        ["gamma", "$3"],
      ],
    );

    const byName = nextMarkdownTableSort(null, 0, bodyRows);
    expect(byName).toEqual({ column: 0, dir: "asc" });
    expect(bodyRowText(decorateMarkdownTableChildren(children, byName, () => {}))).toEqual([
      "alpha|$10",
      "beta|$2",
      "gamma|$3",
    ]);

    const byCount = nextMarkdownTableSort(null, 1, bodyRows);
    expect(byCount).toEqual({ column: 1, dir: "desc" });
    expect(bodyRowText(decorateMarkdownTableChildren(children, byCount, () => {}))).toEqual([
      "alpha|$10",
      "gamma|$3",
      "beta|$2",
    ]);

    const flipped = nextMarkdownTableSort(byCount, 1, bodyRows);
    expect(flipped).toEqual({ column: 1, dir: "asc" });
    expect(nextMarkdownTableSort(flipped, 1, bodyRows)).toBeNull();
  });
});
