import { describe, expect, it } from "vite-plus/test";

import {
  extractT3ChatMessageContent,
  foldLooseCodeLanguageLabels,
  formatFencedCodeBlock,
  isCodeFenceLanguageLabel,
  normalizeFenceLanguage,
  resolveCodeFenceLanguage,
} from "./T3ChatMarkdown.ts";

describe("extractT3ChatMessageContent", () => {
  it("removes a leading assistant label and multiline trailing terminal stats", () => {
    const extracted = extractT3ChatMessageContent(
      [
        "Assistant",
        "",
        "Here is the focused change:",
        "",
        "- keep the hidden guest live",
        "- render only the response markdown",
        "",
        "Claude Sonnet 4.6",
        "38.6 tok/sec",
        "1,842 tokens",
        "Time-to-First: 0.47s",
      ].join("\n"),
    );

    expect(extracted.text).toBe(
      [
        "Here is the focused change:",
        "",
        "- keep the hidden guest live",
        "- render only the response markdown",
      ].join("\n"),
    );
    expect(extracted.stats).toEqual({
      modelLabel: "Claude Sonnet 4.6",
      tokensPerSecond: 38.6,
      tokenCount: 1_842,
      timeToFirstSec: 0.47,
    });
  });

  it("removes the screenshot assistant reply prefixes without touching body prose", () => {
    expect(
      extractT3ChatMessageContent("Assistant Reply: No problem—here is the answer.").text,
    ).toBe("No problem—here is the answer.");
    expect(
      extractT3ChatMessageContent("**Assistant Reply:** No problem—here is the answer.").text,
    ).toBe("No problem—here is the answer.");
    expect(
      extractT3ChatMessageContent("The body mentions Assistant Reply: as quoted text.").text,
    ).toBe("The body mentions Assistant Reply: as quoted text.");
  });

  it.each([
    [
      "DeepSeek V4 Flash (Low)",
      "DeepSeek V4 Flash (Low)DeepSeek V4 Flash (Low)6.74 tok/sec182 tokensTime-to-First: 0.011 sec",
      6.74,
      182,
      0.011,
    ],
    [
      "GPT OSS 120B (Low)",
      "GPT OSS 120B (Low)GPT OSS 120B (Low)193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec",
      193.91,
      1713,
      0.008,
    ],
  ])(
    "extracts flattened terminal stats for %s",
    (modelLabel, flattened, tokensPerSecond, tokenCount, timeToFirstSec) => {
      const extracted = extractT3ChatMessageContent(`No problem—${flattened}`);

      expect(extracted.text).toBe("No problem—");
      expect(extracted.stats).toEqual({
        modelLabel,
        tokensPerSecond,
        tokenCount,
        timeToFirstSec,
      });
    },
  );

  it("strips repeated flattened terminal chrome as one structured footer", () => {
    const flattened =
      "DeepSeek V4 Flash (Low)DeepSeek V4 Flash (Low)6.74 tok/sec182 tokensTime-to-First: 0.011 sec";
    const extracted = extractT3ChatMessageContent(`No problem—${flattened}${flattened}`);

    expect(extracted.text).toBe("No problem—");
    expect(extracted.stats).toEqual({
      modelLabel: "DeepSeek V4 Flash (Low)",
      tokensPerSecond: 6.74,
      tokenCount: 182,
      timeToFirstSec: 0.011,
    });
  });

  it("keeps telemetry-looking code fences intact", () => {
    const flattened =
      "DeepSeek V4 Flash (Low)DeepSeek V4 Flash (Low)6.74 tok/sec182 tokensTime-to-First: 0.011 sec";
    const source = ["Example output:", "```text", flattened, "```"].join("\n");

    const extracted = extractT3ChatMessageContent(source);

    expect(extracted.text).toBe(source);
    expect(extracted.stats).toBeNull();
  });

  it("keeps unavailable terminal values null instead of inventing zeros", () => {
    const extracted = extractT3ChatMessageContent(
      [
        "Assistant:",
        "The response text remains copyable.",
        "",
        "GPT-5.3 Codex",
        "tok/sec",
        "1,024 tokens",
        "TTFT: n/a",
      ].join("\n"),
    );

    expect(extracted.text).toBe("The response text remains copyable.");
    expect(extracted.stats).toEqual({
      modelLabel: "GPT-5.3 Codex",
      tokensPerSecond: null,
      tokenCount: 1_024,
      timeToFirstSec: null,
    });
  });

  it("consumes adjacent duplicate model-label lines before terminal stats", () => {
    const extracted = extractT3ChatMessageContent(
      [
        "Body",
        "GPT OSS 120B (Low)",
        "GPT OSS 120B (Low)",
        "193.91 tok/sec",
        "1713 tokens",
        "Time-to-First: 0.0080 sec",
      ].join("\n"),
    );

    expect(extracted.text).toBe("Body");
    expect(extracted.stats).toEqual({
      modelLabel: "GPT OSS 120B (Low)",
      tokensPerSecond: 193.91,
      tokenCount: 1713,
      timeToFirstSec: 0.008,
    });
  });

  it("does not strip ordinary prose that merely mentions telemetry words", () => {
    const extracted = extractT3ChatMessageContent(
      [
        "Assistant",
        "",
        "Keep the model label, tok/sec, tokens, and Time-to-First (TTFT) in the report prose.",
      ].join("\n"),
    );

    expect(extracted.text).toBe(
      "Keep the model label, tok/sec, tokens, and Time-to-First (TTFT) in the report prose.",
    );
    expect(extracted.stats).toBeNull();
  });

  it.each(["GPT OSS 120B (Low)", "193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec"])(
    "keeps an exact semantic body that resembles terminal chrome: %s",
    (body) => {
      expect(extractT3ChatMessageContent(body)).toEqual({ text: body, stats: null });
    },
  );

  it("keeps a flattened terminal-looking preferred body when a broader card has sibling stats", () => {
    const preferredBody =
      "GPT OSS 120B (Low)GPT OSS 120B (Low)193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec";
    const broaderCard = [
      preferredBody,
      "",
      "Claude Sonnet 4.6",
      "38.6 tok/sec",
      "1,842 tokens",
      "Time-to-First: 0.47s",
    ].join("\n");

    expect(extractT3ChatMessageContent(preferredBody, broaderCard)).toEqual({
      text: preferredBody,
      stats: {
        modelLabel: "Claude Sonnet 4.6",
        tokensPerSecond: 38.6,
        tokenCount: 1_842,
        timeToFirstSec: 0.47,
      },
    });
  });

  it.each([
    ["an explicit unavailable value", "tok/sec"],
    ["an omitted metric", null],
  ])(
    "does not backfill %s from a terminal-shaped preferred body",
    (_description, tokenRateLine) => {
      const preferredBody =
        "GPT OSS 120B (Low)GPT OSS 120B (Low)193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec";
      const siblingFooter = [
        "Claude Sonnet 4.6",
        ...(tokenRateLine ? [tokenRateLine] : []),
        "1,842 tokens",
        "Time-to-First: 0.47s",
      ];
      const broaderCard = [preferredBody, "", ...siblingFooter].join("\n");

      expect(extractT3ChatMessageContent(preferredBody, broaderCard)).toEqual({
        text: preferredBody,
        stats: {
          modelLabel: "Claude Sonnet 4.6",
          tokensPerSecond: null,
          tokenCount: 1_842,
          timeToFirstSec: 0.47,
        },
      });
    },
  );

  it("keeps preferred message markdown while recovering sibling card stats", () => {
    const preferredContent = [
      "Assistant",
      "",
      "The `.prose` root is the only body we should render.",
    ].join("\n");
    const broadCard = [
      "Assistant",
      "The `.prose` root is the only body we should render.",
      "",
      "Claude Sonnet 4.6",
      "38.6 tok/sec",
      "1,842 tokens",
      "Time-to-First: 0.47s",
    ].join("\n");

    const extracted = extractT3ChatMessageContent(preferredContent, broadCard);

    expect(extracted.text).toBe("The `.prose` root is the only body we should render.");
    expect(extracted.stats).toEqual({
      modelLabel: "Claude Sonnet 4.6",
      tokensPerSecond: 38.6,
      tokenCount: 1_842,
      timeToFirstSec: 0.47,
    });
  });

  it("ignores broader stats when the broader source does not contain the preferred body", () => {
    const preferredContent = "The preferred response remains authoritative.";
    const unrelatedBroaderCard = [
      "A different response body.",
      "",
      "Claude Sonnet 4.6",
      "38.6 tok/sec",
      "1,842 tokens",
      "Time-to-First: 0.47s",
    ].join("\n");

    expect(extractT3ChatMessageContent(preferredContent, unrelatedBroaderCard)).toEqual({
      text: preferredContent,
      stats: null,
    });
  });
});

describe("foldLooseCodeLanguageLabels", () => {
  it("repairs the exact T3 Chat output shape with chrome before a bare fence", () => {
    const markdown = [
      "## Loop Syntax Across Languages",
      "",
      "python",
      "",
      "",
      "```",
      "for i in range(5):",
      "    print(i)",
      "```",
      "",
      "rust",
      "",
      "```",
      "fn main() {}",
      "```",
    ].join("\n");

    expect(foldLooseCodeLanguageLabels(markdown)).toContain(
      "```python\nfor i in range(5):\n    print(i)\n```",
    );
    expect(foldLooseCodeLanguageLabels(markdown)).toContain("```rust\nfn main() {}\n```");
    expect(foldLooseCodeLanguageLabels(markdown)).not.toMatch(/^(?:python|rust)\n+```/m);
  });

  it("does not consume capitalized prose or code before a closing fence", () => {
    expect(foldLooseCodeLanguageLabels(["Go", "", "```", "value", "```"].join("\n"))).toBe(
      ["Go", "", "```", "value", "```"].join("\n"),
    );
    expect(foldLooseCodeLanguageLabels(["```", "zig", "```"].join("\n"))).toBe(
      ["```", "zig", "```"].join("\n"),
    );
  });
});

describe("normalizeFenceLanguage", () => {
  it("accepts short language identifiers", () => {
    expect(normalizeFenceLanguage("svelte")).toBe("svelte");
    expect(normalizeFenceLanguage("JSON")).toBe("json");
    expect(normalizeFenceLanguage("c++")).toBe("c++");
  });

  it("rejects chrome labels and prose", () => {
    expect(normalizeFenceLanguage("copy")).toBeNull();
    expect(normalizeFenceLanguage("text")).toBeNull();
    expect(normalizeFenceLanguage("Cleanup Functions")).toBeNull();
    expect(normalizeFenceLanguage("")).toBeNull();
  });
});

describe("resolveCodeFenceLanguage", () => {
  it("prefers class language over header labels", () => {
    expect(
      resolveCodeFenceLanguage({
        classNames: ["language-python"],
        headerLabel: "svelte",
      }),
    ).toBe("python");
  });

  it("uses data attributes and header labels when class is missing", () => {
    expect(
      resolveCodeFenceLanguage({
        dataLanguage: "typescript",
      }),
    ).toBe("typescript");
    expect(
      resolveCodeFenceLanguage({
        dataLang: "go",
      }),
    ).toBe("go");
    expect(
      resolveCodeFenceLanguage({
        headerLabel: "svelte",
      }),
    ).toBe("svelte");
  });
});

describe("formatFencedCodeBlock", () => {
  it("emits language on the opening fence instead of a leaked label line", () => {
    const code = "<script>\n  const value = 1;\n</script>";
    const markdown = formatFencedCodeBlock(
      resolveCodeFenceLanguage({ headerLabel: "svelte" }),
      code,
    ).trim();

    expect(markdown.startsWith("```svelte\n")).toBe(true);
    expect(markdown).not.toMatch(/^svelte\n```/m);
    expect(markdown).toContain(code);
    expect(isCodeFenceLanguageLabel("svelte")).toBe(true);
  });

  it("lengthens fences when the code contains triple backticks", () => {
    expect(formatFencedCodeBlock("md", "Use ```js fences").trim()).toBe(
      "````md\nUse ```js fences\n````",
    );
  });
});
