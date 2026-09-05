import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type OrchestrationMessage,
  type ScopedThreadRef,
} from "@t3tools/contracts";

export interface MessageLinkRef extends ScopedThreadRef {
  readonly messageId: MessageId;
}

export interface MessageLinkMatch {
  readonly ref: MessageLinkRef;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

export interface MessageReferenceSnapshot {
  readonly threadTitle: string;
  readonly role: OrchestrationMessage["role"];
  readonly createdAt: string;
  readonly text: string;
}

export type MessageReferenceLookup = (ref: MessageLinkRef) => MessageReferenceSnapshot | null;

const MESSAGE_LINK_URL_CANDIDATE_REGEX = /https?:\/\/[^\s<>"'()[\]]+/g;
const TRAILING_PROSE_PUNCTUATION_REGEX = /[.,;:!?]+$/;
const MAX_QUOTED_MESSAGE_CHARS = 2000;
const MAX_PREVIEW_MESSAGE_CHARS = 480;
const MAX_PREVIEW_MESSAGE_LINES = 6;
const NON_THREAD_PATH_PREFIXES = new Set(["settings", "connect", "pair", "draft"]);

function httpOriginFromBaseUrl(baseUrl: string | null | undefined): string | null {
  if (!baseUrl) return null;
  try {
    const url = new URL(baseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

function desktopLocalHttpOrigins(): string[] {
  if (typeof window === "undefined") return [];
  const origins: string[] = [];
  for (const bootstrap of window.desktopBridge?.getLocalEnvironmentBootstraps() ?? []) {
    const origin = httpOriginFromBaseUrl(bootstrap.httpBaseUrl);
    if (origin && !origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

export function resolveMessageLinkOrigin(
  locationOrigin: string = typeof window !== "undefined" ? (window.location?.origin ?? "") : "",
  fallbackHttpBaseUrl?: string | null,
): string {
  return (
    httpOriginFromBaseUrl(locationOrigin) ??
    httpOriginFromBaseUrl(fallbackHttpBaseUrl) ??
    desktopLocalHttpOrigins()[0] ??
    ""
  );
}

export function isTrustedMessageLinkOrigin(candidateOrigin: string): boolean {
  if (!candidateOrigin) return false;
  if (candidateOrigin === resolveMessageLinkOrigin()) return true;
  const pageOrigin = httpOriginFromBaseUrl(
    typeof window !== "undefined" ? (window.location?.origin ?? "") : "",
  );
  return (
    (pageOrigin !== null && candidateOrigin === pageOrigin) ||
    desktopLocalHttpOrigins().includes(candidateOrigin)
  );
}

export function buildMessageLink(ref: MessageLinkRef, origin: string): string {
  const path = `${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.threadId)}`;
  return `${origin}/${path}?message=${encodeURIComponent(ref.messageId)}`;
}

export function formatMessageReferenceRoleLabel(
  role: OrchestrationMessage["role"] | null | undefined,
): string {
  if (role === "assistant") return "assistant";
  if (role === "user") return "user";
  if (role === "system") return "system";
  return "message";
}

export function formatMessageReferenceChipLabel(input: {
  readonly threadTitle?: string | null;
  readonly role?: OrchestrationMessage["role"] | null;
  readonly unavailable?: boolean;
}): string {
  if (input.unavailable) return "Message unavailable";
  const title = input.threadTitle?.trim();
  const role = formatMessageReferenceRoleLabel(input.role);
  return title ? `${title} · ${role}` : role;
}

export function clampMessageReferencePreviewText(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "(no text)";
  const lines = normalized.split("\n");
  const limitedLines =
    lines.length > MAX_PREVIEW_MESSAGE_LINES
      ? [...lines.slice(0, MAX_PREVIEW_MESSAGE_LINES), "…"]
      : lines;
  const joined = limitedLines.join("\n");
  return joined.length <= MAX_PREVIEW_MESSAGE_CHARS
    ? joined
    : `${joined.slice(0, MAX_PREVIEW_MESSAGE_CHARS - 1)}…`;
}

function makeMessageLinkRef(
  environmentId: string,
  threadId: string,
  messageId: string,
): MessageLinkRef | null {
  if (!environmentId.trim() || !threadId.trim() || !messageId.trim()) return null;
  return {
    environmentId: EnvironmentId.make(environmentId),
    threadId: ThreadId.make(threadId),
    messageId: MessageId.make(messageId),
  };
}

export function parseMessageLink(candidate: string): MessageLinkRef | null {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 2 || NON_THREAD_PATH_PREFIXES.has(segments[0]!)) return null;
  const messageId = url.searchParams.get("message");
  if (!messageId) return null;
  try {
    return makeMessageLinkRef(
      decodeURIComponent(segments[0]!),
      decodeURIComponent(segments[1]!),
      messageId,
    );
  } catch {
    return null;
  }
}

export function isSameOriginMessageLink(candidate: string, origin?: string): boolean {
  if (parseMessageLink(candidate) === null) return false;
  try {
    const candidateOrigin = new URL(candidate).origin;
    return (
      (origin !== undefined && candidateOrigin === origin) ||
      isTrustedMessageLinkOrigin(candidateOrigin)
    );
  } catch {
    return false;
  }
}

export function collectMessageLinks(text: string): MessageLinkMatch[] {
  const matches: MessageLinkMatch[] = [];
  for (const match of text.matchAll(MESSAGE_LINK_URL_CANDIDATE_REGEX)) {
    const source = match[0].replace(TRAILING_PROSE_PUNCTUATION_REGEX, "");
    const ref = parseMessageLink(source);
    if (ref === null) continue;
    const start = match.index ?? 0;
    matches.push({ ref, source, start, end: start + source.length });
  }
  return matches;
}

function normalizeQuotedMessageText(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  return normalized.length <= MAX_QUOTED_MESSAGE_CHARS
    ? normalized
    : `${normalized.slice(0, MAX_QUOTED_MESSAGE_CHARS - 1)}…`;
}

export function formatMessageReferenceQuote(input: {
  readonly sourceUrl: string;
  readonly threadTitle: string;
  readonly role: OrchestrationMessage["role"];
  readonly createdAt: string;
  readonly text: string;
}): string {
  const roleLabel =
    input.role === "assistant" ? "Assistant" : input.role === "user" ? "User" : "System";
  const lines = [
    `> **Quoted ${roleLabel} message** from thread "${input.threadTitle}" (${input.createdAt})`,
    `> Source: ${input.sourceUrl}`,
    ">",
  ];
  for (const line of (normalizeQuotedMessageText(input.text) || "(no text)").split("\n")) {
    lines.push(`> ${line}`);
  }
  return lines.join("\n");
}

export function expandMessageReferences(prompt: string, lookup: MessageReferenceLookup): string {
  const matches = collectMessageLinks(prompt);
  if (matches.length === 0) return prompt;
  let result = "";
  let cursor = 0;
  for (const match of matches) {
    if (match.start < cursor) continue;
    const snapshot = lookup(match.ref);
    if (snapshot === null) continue;
    result += prompt.slice(cursor, match.start);
    result += `\n${formatMessageReferenceQuote({ sourceUrl: match.source, ...snapshot })}\n`;
    cursor = match.end;
  }
  return result + prompt.slice(cursor);
}
