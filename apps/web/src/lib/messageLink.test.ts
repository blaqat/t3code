import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";

import {
  buildMessageLink,
  collectMessageLinks,
  expandMessageReferences,
  formatMessageReferenceChipLabel,
  formatMessageReferenceQuote,
  isSameOriginMessageLink,
  parseMessageLink,
  resolveMessageLinkOrigin,
  type MessageLinkRef,
  type MessageReferenceSnapshot,
} from "./messageLink";

const ORIGIN = "http://localhost:4773";
const REF: MessageLinkRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
  messageId: MessageId.make("msg-1"),
};
const SNAPSHOT: MessageReferenceSnapshot = {
  threadTitle: "Fix auth token refresh",
  role: "assistant",
  createdAt: "2026-08-06T14:14:00.000Z",
  text: "The refresh race is gone once concurrent 401s queue behind one promise.",
};

afterEach(() => vi.unstubAllGlobals());

describe("message links", () => {
  it("builds and parses encoded message links", () => {
    expect(parseMessageLink(buildMessageLink(REF, ORIGIN))).toEqual(REF);
    const encoded = {
      environmentId: EnvironmentId.make("env with spaces"),
      threadId: ThreadId.make("thread/1"),
      messageId: MessageId.make("msg?1"),
    };
    expect(parseMessageLink(buildMessageLink(encoded, ORIGIN))).toEqual(encoded);
  });

  it("rejects non-http, malformed, and reserved paths", () => {
    expect(parseMessageLink("t3://env-1/thread-1?message=msg-1")).toBeNull();
    expect(parseMessageLink(`${ORIGIN}/env-1?message=msg-1`)).toBeNull();
    expect(parseMessageLink(`${ORIGIN}/env-1/thread-1/extra?message=msg-1`)).toBeNull();
    expect(parseMessageLink(`${ORIGIN}/settings/providers?message=msg-1`)).toBeNull();
    expect(parseMessageLink(`${ORIGIN}/env-1/thread-1`)).toBeNull();
  });

  it("only recognizes the current or desktop-local origin", () => {
    const link = buildMessageLink(REF, ORIGIN);
    expect(isSameOriginMessageLink(link, ORIGIN)).toBe(true);
    expect(isSameOriginMessageLink(link, "https://app.t3.codes")).toBe(false);
    vi.stubGlobal("window", {
      location: { origin: "t3code://app" },
      desktopBridge: {
        getLocalEnvironmentBootstraps: () => [{ id: "primary", httpBaseUrl: `${ORIGIN}/` }],
      },
    });
    expect(isSameOriginMessageLink(link)).toBe(true);
  });

  it("collects links from prose without trailing punctuation", () => {
    const link = buildMessageLink(REF, ORIGIN);
    const matches = collectMessageLinks(`See ${link}, then continue.`);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.source).toBe(link);
  });
});

describe("message references", () => {
  it("formats compact labels and previews", () => {
    expect(formatMessageReferenceChipLabel({ text: "Keep the quote short." })).toBe(
      "Keep the quote short.",
    );
    expect(formatMessageReferenceChipLabel(SNAPSHOT)).toBe(
      "The refresh race is gone once concurrent 401s queue behind one p…",
    );
    expect(formatMessageReferenceChipLabel({ unavailable: true })).toBe("Message unavailable");
    expect(formatMessageReferenceChipLabel({ text: `${"word ".repeat(20)}tail` }).length).toBe(65);
  });

  it("formats bounded quoted blocks with provenance", () => {
    const sourceUrl = buildMessageLink(REF, ORIGIN);
    const quote = formatMessageReferenceQuote({ sourceUrl, ...SNAPSHOT, text: "x".repeat(5000) });
    expect(quote).toContain('> **Quoted Assistant message** from thread "Fix auth token refresh"');
    expect(quote).toContain(`> Source: ${sourceUrl}`);
    expect(quote.length).toBeLessThan(2500);
  });

  it("expands resolvable references and preserves unresolved links", () => {
    const link = buildMessageLink(REF, ORIGIN);
    const lookup = (ref: MessageLinkRef) => (ref.messageId === REF.messageId ? SNAPSHOT : null);
    expect(expandMessageReferences(`Build on this: ${link} please`, lookup)).toContain(
      "> **Quoted Assistant message**",
    );
    const missing = buildMessageLink({ ...REF, messageId: MessageId.make("missing") }, ORIGIN);
    expect(expandMessageReferences(`See ${missing}`, lookup)).toBe(`See ${missing}`);
  });
});

describe("resolveMessageLinkOrigin", () => {
  it("accepts only HTTP(S) origins and desktop HTTP fallback", () => {
    expect(resolveMessageLinkOrigin(ORIGIN)).toBe(ORIGIN);
    expect(resolveMessageLinkOrigin("https://app.t3.codes")).toBe("https://app.t3.codes");
    expect(resolveMessageLinkOrigin("t3code://app", `${ORIGIN}/`)).toBe(ORIGIN);
    expect(resolveMessageLinkOrigin("file:///Applications/T3.app")).toBe("");
  });
});
