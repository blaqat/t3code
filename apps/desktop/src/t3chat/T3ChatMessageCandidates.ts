export interface T3ChatMessageCandidate<TElement> {
  readonly element: TElement;
  readonly text: string;
}

export type T3ChatMessageCandidateKind = "semantic" | "chrome" | "unknown";

/**
 * The DOM metadata used to decide whether a selector match owns a transcript
 * message. Keeping this input serializable makes the production decision easy
 * to regression-test without importing the Electron preload.
 */
export interface T3ChatMessageCandidateSignals {
  readonly text: string;
  readonly attributes?: ReadonlyArray<string | null | undefined>;
  readonly roleHints?: ReadonlyArray<string | null | undefined>;
  readonly labelHints?: ReadonlyArray<string | null | undefined>;
  readonly actionLabels?: string | null;
  readonly isMainArticle?: boolean;
  readonly hasMessageContent?: boolean;
  readonly isInteractiveElement?: boolean;
}

const CHROME_HINT_PATTERN =
  /\b(?:model|stats?|metrics?|footer|meta(?:data)?|telemetry|ttft|time\s*[-_ ]?\s*to\s*[-_ ]?\s*first)\b/i;
const STAT_TEXT_PATTERN =
  /\b(?:tok(?:en)?s?\s*\/\s*(?:sec(?:ond)?s?|s)|tokens?\s+per\s+sec(?:ond)?s?|time\s*[-_ ]?\s*to\s*[-_ ]?\s*first|ttft)\b/i;
const MODEL_LABEL_PATTERN =
  /\b(?:claude|gpt|chatgpt|gemini|grok|deepseek|kimi|llama|mistral|qwen|sonar|command|glm|minimax|mimo|nova|perplexity|cohere|openai|anthropic)\b/i;

function compactCandidateText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function looksLikeModelChrome(text: string): boolean {
  const compact = compactCandidateText(text);
  if (!compact || compact.length > 120 || /[.!?]\s/.test(compact)) return false;
  if (/^model(?:\s+(?:name|used))?\s*:/i.test(compact)) return true;
  const firstToken = compact.split(/\s+/)[0] ?? "";
  return (
    MODEL_LABEL_PATTERN.test(firstToken) && !/\b(?:response|answer|message|prompt)\b/i.test(compact)
  );
}

/**
 * Classify selector matches before nesting ownership is resolved. Chrome wins
 * over generic IDs and role-like hints so a model/stats/footer node cannot
 * become a second transcript message merely because it happens to carry a
 * message-shaped attribute.
 */
export function classifyT3ChatMessageCandidate(
  signals: T3ChatMessageCandidateSignals,
): T3ChatMessageCandidateKind {
  const text = compactCandidateText(signals.text);
  const attributes = signals.attributes?.filter((value): value is string => Boolean(value)) ?? [];
  const roleHints = signals.roleHints?.filter((value): value is string => Boolean(value)) ?? [];
  const labelHints = signals.labelHints?.filter((value): value is string => Boolean(value)) ?? [];
  // Keep semantic role hints separate from chrome metadata. A message can
  // legitimately contain a model name or metric-looking body; those signals
  // only describe chrome when they come from an explicit chrome identifier.
  const chromeMetadata = [...attributes, ...labelHints].join(" ");
  const actionLabels = compactCandidateText(signals.actionLabels);
  const hasChromeMetadata =
    CHROME_HINT_PATTERN.test(chromeMetadata) ||
    roleHints.some((hint) => CHROME_HINT_PATTERN.test(hint));
  const startsLikeStats = /^(?:[-+]?\d|tok(?:en)?s?\b|time\b|ttft\b)/i.test(text);
  const hasStatsText =
    STAT_TEXT_PATTERN.test(text) &&
    text.length <= 160 &&
    (startsLikeStats || !signals.isMainArticle);
  const hasModelChrome = looksLikeModelChrome(text);
  const hasSemanticRole = roleHints.some((hint) =>
    /\b(?:user|human|you|assistant|ai)\b/i.test(hint),
  );
  const hasSemanticAction =
    /\b(?:copy\s+response|regenerate|retry\s+response|edit\s+(?:message|prompt))\b/i.test(
      actionLabels,
    );
  const hasMessageIdentity = attributes.some((attribute) => /\bmessage\b/i.test(attribute));
  const hasSemanticOwnership =
    hasSemanticRole ||
    hasSemanticAction ||
    Boolean(signals.isMainArticle) ||
    Boolean(signals.hasMessageContent) ||
    hasMessageIdentity ||
    attributes.length > 0;
  const isInteractiveAction =
    Boolean(signals.isInteractiveElement) &&
    /\b(?:copy|regenerate|retry|edit)\b/i.test(`${text} ${actionLabels}`);

  if (
    hasChromeMetadata ||
    (hasStatsText && !hasSemanticOwnership) ||
    (hasModelChrome && !hasSemanticOwnership) ||
    isInteractiveAction
  ) {
    return "chrome";
  }

  if (
    hasSemanticRole ||
    hasSemanticAction ||
    signals.isMainArticle ||
    signals.hasMessageContent ||
    hasMessageIdentity ||
    attributes.length > 0
  ) {
    return "semantic";
  }

  return "unknown";
}

/**
 * Preserve semantic message cards while discarding selector matches for chrome
 * nested inside them. A nested semantic message remains independently
 * extractable, even when its text differs from the outer card.
 */
export function retainT3ChatMessageCandidates<TCandidate extends T3ChatMessageCandidate<unknown>>(
  candidates: ReadonlyArray<TCandidate>,
  input: {
    readonly contains: (
      ancestor: TCandidate["element"],
      descendant: TCandidate["element"],
    ) => boolean;
    readonly isSemanticParent: (element: TCandidate["element"]) => boolean;
    readonly isChromeCandidate?: (element: TCandidate["element"]) => boolean;
  },
): ReadonlyArray<TCandidate> {
  return candidates.filter(
    (candidate) =>
      !input.isChromeCandidate?.(candidate.element) &&
      !candidates.some(
        (parent) =>
          parent !== candidate &&
          input.isSemanticParent(parent.element) &&
          input.contains(parent.element, candidate.element) &&
          (parent.text === candidate.text || !input.isSemanticParent(candidate.element)),
      ),
  );
}
