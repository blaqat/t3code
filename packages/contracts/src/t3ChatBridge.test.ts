import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { DesktopT3ChatBridgeSnapshot } from "./t3ChatBridge.ts";

const decodeSnapshot = Schema.decodeUnknownSync(DesktopT3ChatBridgeSnapshot);

const snapshot = {
  status: "ready",
  url: "https://t3.chat/chat/example",
  title: "Example · T3 Chat",
  composerAvailable: true,
  streaming: false,
  diagnostic: null,
  messages: [
    {
      id: "assistant-1",
      role: "assistant",
      text: "A clean native transcript response.",
    },
  ],
  models: [],
  conversations: [],
  activeConversationId: null,
} as const;

describe("DesktopT3ChatBridgeSnapshot", () => {
  it("decodes legacy messages without stats", () => {
    const decoded = decodeSnapshot(snapshot);

    expect(decoded.messages[0]?.stats).toBeUndefined();
  });

  it("decodes enriched structured message stats", () => {
    const decoded = decodeSnapshot({
      ...snapshot,
      messages: [
        {
          ...snapshot.messages[0],
          stats: {
            modelLabel: "Claude Sonnet 4.6",
            tokensPerSecond: 38.6,
            tokenCount: 1_842,
            timeToFirstSec: 0.47,
          },
        },
      ],
    });

    expect(decoded.messages[0]?.stats).toEqual({
      modelLabel: "Claude Sonnet 4.6",
      tokensPerSecond: 38.6,
      tokenCount: 1_842,
      timeToFirstSec: 0.47,
    });
  });

  it("accepts an explicitly unavailable stats payload", () => {
    const decoded = decodeSnapshot({
      ...snapshot,
      messages: [{ ...snapshot.messages[0], stats: null }],
    });

    expect(decoded.messages[0]?.stats).toBeNull();
  });
});
