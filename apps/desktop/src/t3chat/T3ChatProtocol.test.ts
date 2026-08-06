import { describe, expect, it } from "vite-plus/test";

import { isT3ChatBridgeCommand, isT3ChatModelShortcutActionLabel } from "./T3ChatProtocol.ts";

describe("isT3ChatBridgeCommand", () => {
  it("accepts inspect, interrupt, and non-empty send commands", () => {
    expect(isT3ChatBridgeCommand({ type: "inspect", requestId: "request-1" })).toBe(true);
    expect(isT3ChatBridgeCommand({ type: "interrupt", requestId: "request-stop" })).toBe(true);
    expect(isT3ChatBridgeCommand({ type: "discover-models", requestId: "request-models" })).toBe(
      true,
    );
    expect(
      isT3ChatBridgeCommand({ type: "capture-diagnostics", requestId: "request-diagnostics" }),
    ).toBe(true);
    expect(
      isT3ChatBridgeCommand({
        type: "set-model",
        requestId: "request-model",
        modelId: "claude-4.6-sonnet",
        modelLabel: "Claude Sonnet 4.6",
        provider: "Anthropic",
      }),
    ).toBe(true);
    expect(
      isT3ChatBridgeCommand({
        type: "send-message",
        requestId: "request-2",
        text: "Follow up",
      }),
    ).toBe(true);
  });

  it("rejects malformed or empty commands", () => {
    expect(isT3ChatBridgeCommand(null)).toBe(false);
    expect(isT3ChatBridgeCommand({ type: "inspect", requestId: "" })).toBe(false);
    expect(
      isT3ChatBridgeCommand({ type: "send-message", requestId: "request-3", text: "   " }),
    ).toBe(false);
    expect(
      isT3ChatBridgeCommand({
        type: "set-model",
        requestId: "request-model-bad",
        modelId: " ",
        modelLabel: "Claude",
        provider: "Anthropic",
      }),
    ).toBe(false);
    expect(isT3ChatBridgeCommand({ type: "unknown", requestId: "request-4" })).toBe(false);
  });
});

describe("isT3ChatModelShortcutActionLabel", () => {
  it("recognizes the model settings URL actions without matching ordinary search controls", () => {
    expect(isT3ChatModelShortcutActionLabel("Copy shortcut link")).toBe(true);
    expect(isT3ChatModelShortcutActionLabel("Search URL")).toBe(true);
    expect(isT3ChatModelShortcutActionLabel("Share URL")).toBe(true);
    expect(isT3ChatModelShortcutActionLabel("Search models")).toBe(false);
  });
});
