const CONVERSATION_TITLE_PLACEHOLDER =
  /^(?:double[- ]?click|click|tap)\s+to\s+(?:edit|rename)|^(?:edit|rename)\s+(?:chat|conversation|title)$/i;
const CONVERSATION_ACTION_LABEL =
  /^(?:delete|archive|share|copy link|open menu|more|pin|unpin|new chat)$/i;

function cleanCandidate(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function isConversationTitlePlaceholder(value: string | null | undefined): boolean {
  const candidate = cleanCandidate(value);
  return !candidate || CONVERSATION_TITLE_PLACEHOLDER.test(candidate);
}

export function pickConversationTitleCandidate(
  candidates: ReadonlyArray<string | null | undefined>,
): string | null {
  for (const value of candidates) {
    const candidate = cleanCandidate(value);
    if (
      candidate.length > 0 &&
      candidate.length <= 160 &&
      !isConversationTitlePlaceholder(candidate) &&
      !CONVERSATION_ACTION_LABEL.test(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

export function pickConversationTitle(
  candidates: ReadonlyArray<string | null | undefined>,
  fallback: string,
): string {
  return (pickConversationTitleCandidate(candidates) ?? cleanCandidate(fallback)) || "T3 Chat";
}
