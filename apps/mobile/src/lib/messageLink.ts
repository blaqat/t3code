import { EnvironmentId, MessageId, ThreadId, type OrchestrationMessage } from "@t3tools/contracts";

export interface MessageLinkRef {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
}

export interface MessageReferenceChip {
  readonly sourceUrl: string;
  readonly role: OrchestrationMessage["role"];
  readonly threadTitle: string;
}

const MOBILE_MESSAGE_LINK_PROTOCOLS = new Set(["t3code:", "t3code-dev:", "t3code-preview:"]);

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

/** Builds an app link so opening it routes through the paired mobile environment. */
export function buildMessageLink(ref: MessageLinkRef): string {
  return `t3code://threads/${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.threadId)}?message=${encodeURIComponent(ref.messageId)}`;
}

export function parseMessageLink(candidate: string): MessageLinkRef | null {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!MOBILE_MESSAGE_LINK_PROTOCOLS.has(url.protocol)) return null;

  // URL treats the first path segment after a custom scheme as the hostname,
  // so support both t3code://threads/env/thread and t3code:///threads/env/thread.
  const pathSegments = url.pathname.split("/").filter(Boolean);
  const segments = url.hostname === "threads" ? pathSegments : pathSegments.slice(1);
  if (segments.length !== 2) return null;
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

export function formatMessageReferenceRoleLabel(
  role: OrchestrationMessage["role"] | null | undefined,
): string {
  if (role === "assistant") return "assistant";
  if (role === "user") return "user";
  if (role === "system") return "system";
  return "message";
}

export function formatMessageReferenceChipLabel(input: {
  readonly role?: OrchestrationMessage["role"] | null;
  readonly threadTitle?: string | null;
}): string {
  const role = formatMessageReferenceRoleLabel(input.role);
  const title = input.threadTitle?.trim();
  return title ? `⊗ ${role} · ${title}` : `⊗ ${role}`;
}

export function collectMessageLinks(text: string): string[] {
  const links: string[] = [];
  for (const candidate of text.split(/\s+/)) {
    if (parseMessageLink(candidate)) links.push(candidate);
  }
  return links;
}
