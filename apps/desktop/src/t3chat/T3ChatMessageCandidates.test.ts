import { describe, expect, it } from "vite-plus/test";

import {
  classifyT3ChatMessageCandidate,
  retainT3ChatMessageCandidates,
  type T3ChatMessageCandidateSignals,
} from "./T3ChatMessageCandidates.ts";

interface CandidateNode {
  readonly id: string;
  readonly role: "assistant" | "user" | null;
  readonly descendants: ReadonlyArray<string>;
}

const contains = (ancestor: CandidateNode, descendant: CandidateNode) =>
  ancestor.descendants.includes(descendant.id);

describe("retainT3ChatMessageCandidates", () => {
  it("keeps the outer role and id-bearing card when nested text is identical", () => {
    const outer = {
      id: "message-card-42",
      role: "assistant" as const,
      descendants: ["message-content-42"],
    };
    const inner = {
      id: "message-content-42",
      role: null,
      descendants: [],
    };

    const retained = retainT3ChatMessageCandidates(
      [
        {
          element: outer,
          text: "The clean assistant response.",
          content: "outer-preferred-content",
        },
        {
          element: inner,
          text: "The clean assistant response.",
          content: "inner-preferred-content",
        },
      ],
      {
        contains,
        isSemanticParent: (element) => element.role !== null,
      },
    );

    expect(retained).toEqual([
      {
        element: outer,
        text: "The clean assistant response.",
        content: "outer-preferred-content",
      },
    ]);
    expect(retained[0]?.element.id).toBe("message-card-42");
    expect(retained[0]?.element.role).toBe("assistant");
    expect(retained[0]?.content).toBe("outer-preferred-content");
  });

  it("retains a nested message when its preferred extracted text is distinct", () => {
    const outer = {
      id: "message-card-42",
      role: "assistant" as const,
      descendants: ["nested-message-43"],
    };
    const inner = {
      id: "nested-message-43",
      role: "user" as const,
      descendants: [],
    };

    const retained = retainT3ChatMessageCandidates(
      [
        { element: outer, text: "Outer assistant response." },
        { element: inner, text: "Nested user message." },
      ],
      {
        contains,
        isSemanticParent: (element) => element.role !== null,
      },
    );

    expect(retained).toEqual([
      { element: outer, text: "Outer assistant response." },
      { element: inner, text: "Nested user message." },
    ]);
  });

  it("drops distinct model and metrics chrome nested inside a semantic message", () => {
    const outer = {
      id: "message-card-42",
      role: null,
      descendants: ["message-model-42", "message-metrics-42"],
      signals: {
        text: "The clean assistant response.",
        isMainArticle: true,
        actionLabels: "Copy response",
      } satisfies T3ChatMessageCandidateSignals,
    };
    const model = {
      id: "message-model-42",
      role: null,
      descendants: [],
      signals: {
        text: "GPT OSS 120B (Low)",
        attributes: [
          "id=message-model-42",
          "data-id=42",
          "data-message-id=42",
          "data-testid=message-model",
        ],
        roleHints: ["model"],
      } satisfies T3ChatMessageCandidateSignals,
    };
    const metrics = {
      id: "message-metrics-42",
      role: null,
      descendants: [],
      signals: {
        text: "193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec",
        attributes: [
          "id=message-metrics-42",
          "data-id=43",
          "data-message-id=43",
          "data-testid=message-stats",
        ],
        roleHints: ["status"],
        labelHints: ["footer"],
      } satisfies T3ChatMessageCandidateSignals,
    };

    expect(classifyT3ChatMessageCandidate(outer.signals)).toBe("semantic");
    expect(classifyT3ChatMessageCandidate(model.signals)).toBe("chrome");
    expect(classifyT3ChatMessageCandidate(metrics.signals)).toBe("chrome");

    const retained = retainT3ChatMessageCandidates(
      [
        { element: outer, text: outer.signals.text },
        { element: model, text: model.signals.text },
        {
          element: metrics,
          text: metrics.signals.text,
        },
      ],
      {
        contains,
        isSemanticParent: (element) =>
          classifyT3ChatMessageCandidate(element.signals) === "semantic",
        isChromeCandidate: (element) =>
          classifyT3ChatMessageCandidate(element.signals) === "chrome",
      },
    );

    expect(retained).toEqual([{ element: outer, text: outer.signals.text }]);
  });
});

describe("classifyT3ChatMessageCandidate", () => {
  it.each([
    ["explicit assistant role", { roleHints: ["assistant"] }],
    ["explicit user role", { roleHints: ["user"] }],
    ["main article", { isMainArticle: true }],
    ["message content root", { hasMessageContent: true }],
    ["copy-response action parent", { actionLabels: "Copy response" }],
  ])("keeps model-looking semantic content for %s", (_name, signals) => {
    expect(
      classifyT3ChatMessageCandidate({
        text: "GPT OSS 120B (Low)",
        ...signals,
      }),
    ).toBe("semantic");
  });

  it.each([
    ["explicit assistant role", { roleHints: ["assistant"] }],
    ["explicit user role", { roleHints: ["user"] }],
    ["main article", { isMainArticle: true }],
    ["message content root", { hasMessageContent: true }],
    ["edit-message action parent", { actionLabels: "Edit message" }],
  ])("keeps stats-looking semantic content for %s", (_name, signals) => {
    expect(
      classifyT3ChatMessageCandidate({
        text: "193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec",
        ...signals,
      }),
    ).toBe("semantic");
  });

  it.each([
    ["model role hint", { roleHints: ["model"], isMainArticle: true }],
    ["footer identifier", { labelHints: ["footer"], hasMessageContent: true }],
    ["stats identifier", { attributes: ["data-testid=message-stats"], roleHints: ["assistant"] }],
    ["metrics identifier", { attributes: ["id=message-metrics-42"], isMainArticle: true }],
  ])("keeps explicit chrome precedence for %s", (_name, signals) => {
    expect(
      classifyT3ChatMessageCandidate({
        text: "193.91 tok/sec1713 tokensTime-to-First: 0.0080 sec",
        ...signals,
      }),
    ).toBe("chrome");
  });
});
