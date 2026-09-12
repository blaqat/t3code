import { APP_REBUILD_COMPLETION_MARKER } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import remarkParse from "remark-parse";
import { unified } from "unified";

import {
  remarkCodexDirectives,
  renderCodexDirectivesForCopy,
  renderCodexFileCitationsAsMarkdown,
  splitCodexArtifactTemplateMarkdown,
} from "./codexMarkdownDirectives.js";

interface TestNode {
  readonly type: string;
  readonly value?: string;
  readonly url?: string;
  readonly position?: {
    readonly start: { readonly offset?: number };
    readonly end: { readonly offset?: number };
  };
  readonly data?: {
    readonly hName?: string;
    readonly hProperties?: Readonly<Record<string, unknown>>;
  };
  readonly children?: readonly TestNode[];
}

const FILE_CITATION = ':codex-file-citation{path="outputs/report.xlsx" purpose="output"}';
const ARTIFACT_TEMPLATE =
  '::artifact-template{skill_name="artifact-template-hello-world" skill_directory="/Users/test/.codex/skills/artifact-template-hello-world" display_name="Hello World" artifact_kind="document"}';

function parse(markdown: string): TestNode {
  const processor = unified().use(remarkParse).use(remarkCodexDirectives);
  return processor.runSync(processor.parse(markdown), { value: markdown }) as TestNode;
}

function parseOrdinaryMarkdown(markdown: string): TestNode {
  return unified().use(remarkParse).parse(markdown) as TestNode;
}

function collectText(node: TestNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(collectText).join("");
}

describe("remarkCodexDirectives", () => {
  it("renders a file citation as a link without changing its source position", () => {
    const markdown = `Created ${FILE_CITATION}.`;
    const link = parse(markdown).children?.[0]?.children?.[1];

    expect(link).toMatchObject({
      type: "link",
      url: "outputs/report.xlsx",
      children: [{ type: "text", value: "report.xlsx" }],
      position: {
        start: { offset: markdown.indexOf(FILE_CITATION) },
        end: { offset: markdown.indexOf(FILE_CITATION) + FILE_CITATION.length },
      },
    });
  });

  it("renders an artifact template as semantic block metadata", () => {
    expect(parse(ARTIFACT_TEMPLATE).children?.[0]).toMatchObject({
      type: "paragraph",
      children: [],
      data: {
        hName: "div",
        hProperties: {
          dataCodexArtifactTemplate: "true",
          dataArtifactKind: "document",
          dataDisplayName: "Hello World",
          dataSkillName: "artifact-template-hello-world",
        },
      },
    });
  });

  it.each([
    "Meeting at 10:30",
    "Open src/main.ts:42",
    "Use :hover and :tada:",
    "::note",
    ":::note\ncontent\n:::",
    ':codex-file-citation-extra{path="outputs/report.xlsx"}',
    "::artifact-template-extra",
  ])("does not change unrelated colon syntax: %s", (markdown) => {
    expect(parse(markdown)).toEqual(parseOrdinaryMarkdown(markdown));
  });

  it.each([
    ':codex-file-citation{purpose="output"}',
    '::artifact-template{skill_name="artifact-template-hello-world"}',
  ])("keeps malformed supported directives literal: %s", (markdown) => {
    expect(parse(markdown)).toEqual(parseOrdinaryMarkdown(markdown));
  });

  it("turns the exact rebuild marker into a card node and strips the raw text", () => {
    const markdown = `Done.\n\n${APP_REBUILD_COMPLETION_MARKER}`;
    const tree = parse(markdown);
    const card = tree.children?.[1];

    expect(collectText(tree)).toBe("Done.");
    expect(JSON.stringify(tree)).not.toContain(APP_REBUILD_COMPLETION_MARKER);
    expect(card).toMatchObject({
      type: "paragraph",
      children: [],
      data: {
        hName: "div",
        hProperties: {
          dataAppRebuildOption: "true",
        },
      },
      position: {
        start: { offset: markdown.indexOf(APP_REBUILD_COMPLETION_MARKER) },
        end: {
          offset:
            markdown.indexOf(APP_REBUILD_COMPLETION_MARKER) + APP_REBUILD_COMPLETION_MARKER.length,
        },
      },
    });
  });

  it("strips an inline rebuild marker so surrounding prose stays", () => {
    const tree = parse(`Ready ${APP_REBUILD_COMPLETION_MARKER} now.`);

    expect(collectText(tree)).toBe("Ready  now.");
    expect(JSON.stringify(tree)).not.toContain(APP_REBUILD_COMPLETION_MARKER);
    expect(tree.children?.[1]).toMatchObject({
      data: {
        hName: "div",
        hProperties: { dataAppRebuildOption: "true" },
      },
    });
  });

  it.each([
    ":give-rebuild-option",
    ":give-rebuild-options:",
    ":give-rebuild-option-extra:",
    `\`${APP_REBUILD_COMPLETION_MARKER}\``,
    `\`\`\`text\n${APP_REBUILD_COMPLETION_MARKER}\n\`\`\``,
  ])("does not turn rebuild-marker lookalikes into a card: %s", (markdown) => {
    expect(parse(markdown)).toEqual(parseOrdinaryMarkdown(markdown));
  });
});

describe("native Markdown adapters", () => {
  it("uses the same parser to render file citations as portable links", () => {
    expect(renderCodexFileCitationsAsMarkdown(`Created ${FILE_CITATION}.`)).toBe(
      "Created [report.xlsx](<outputs/report.xlsx>).",
    );
  });

  it.each([
    `\\${FILE_CITATION}`,
    `\`${FILE_CITATION}\``,
    `\`\`\`text\n${FILE_CITATION}\n\`\`\``,
    `[See ${FILE_CITATION}](https://example.com)`,
  ])("does not render excluded citation syntax: %s", (markdown) => {
    expect(renderCodexFileCitationsAsMarkdown(markdown)).toBe(markdown);
  });

  it("splits artifact cards from surrounding native Markdown", () => {
    expect(splitCodexArtifactTemplateMarkdown(`Before\n\n${ARTIFACT_TEMPLATE}\n\nAfter`)).toEqual([
      { kind: "markdown", markdown: "Before\n\n", sourceOffset: 0 },
      {
        kind: "artifact-template",
        sourceOffset: 8,
        template: {
          artifactKind: "document",
          displayName: "Hello World",
          skillDirectory: "/Users/test/.codex/skills/artifact-template-hello-world",
          skillName: "artifact-template-hello-world",
        },
      },
      {
        kind: "markdown",
        markdown: "\n\nAfter",
        sourceOffset: 8 + ARTIFACT_TEMPLATE.length,
      },
    ]);
  });

  it("splits rebuild options even when there are no artifact cards", () => {
    expect(
      splitCodexArtifactTemplateMarkdown(`Before\n\n${APP_REBUILD_COMPLETION_MARKER}\n\nAfter`),
    ).toEqual([
      { kind: "markdown", markdown: "Before\n\n", sourceOffset: 0 },
      { kind: "app-rebuild", sourceOffset: 8 },
      {
        kind: "markdown",
        markdown: "\n\nAfter",
        sourceOffset: 8 + APP_REBUILD_COMPLETION_MARKER.length,
      },
    ]);
  });

  it("strips a recognized rebuild option when its thread has no resolvable tag", () => {
    expect(splitCodexArtifactTemplateMarkdown(APP_REBUILD_COMPLETION_MARKER)).toEqual([
      { kind: "app-rebuild", sourceOffset: 0 },
    ]);
  });

  it("leaves malformed and code artifact-template examples in Markdown", () => {
    const malformed = '::artifact-template{display_name="Hello World"}';
    const code = `\`${ARTIFACT_TEMPLATE}\``;
    expect(splitCodexArtifactTemplateMarkdown(malformed)).toEqual([
      { kind: "markdown", markdown: malformed, sourceOffset: 0 },
    ]);
    expect(splitCodexArtifactTemplateMarkdown(code)).toEqual([
      { kind: "markdown", markdown: code, sourceOffset: 0 },
    ]);
  });
});

describe("directive copy adapter", () => {
  it("copies the Markdown representations shown by citation chips and template cards", () => {
    expect(renderCodexDirectivesForCopy(`Created ${FILE_CITATION}.\n\n${ARTIFACT_TEMPLATE}`)).toBe(
      "Created [report.xlsx](<outputs/report.xlsx>).\n\nHello World (Document template)",
    );
  });

  it("strips the rebuild marker from copied Markdown", () => {
    expect(renderCodexDirectivesForCopy(`Done.\n\n${APP_REBUILD_COMPLETION_MARKER}`)).toBe(
      "Done.\n\n",
    );
  });

  it("leaves excluded and malformed directive source unchanged", () => {
    const markdown = [
      `\`${FILE_CITATION}\``,
      '::artifact-template{display_name="Hello World"}',
    ].join("\n\n");

    expect(renderCodexDirectivesForCopy(markdown)).toBe(markdown);
  });
});
