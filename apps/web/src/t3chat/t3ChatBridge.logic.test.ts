import { describe, expect, it } from "vite-plus/test";

import {
  buildT3ChatLaunchUrl,
  canSendT3ChatMessage,
  dedupeT3ChatMessages,
  isBlankT3ChatUrl,
  isSameT3ChatLaunch,
  isSameT3ChatPage,
  isT3ChatConversationUrl,
  isT3ChatModelSettingsUrl,
  isT3ChatSettingsUrl,
  mergeT3ChatModelCatalog,
  resolveT3ChatWebviewPresentation,
} from "./t3ChatBridge.logic";

describe("buildT3ChatLaunchUrl", () => {
  it("encodes the documented launch parameters", () => {
    const url = new URL(
      buildT3ChatLaunchUrl({
        query: "how does photosynthesis work?",
        model: "claude-4.6-sonnet",
        effort: "high",
        search: true,
      }),
    );

    expect(url.origin).toBe("https://t3.chat");
    expect(url.pathname).toBe("/new");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "how does photosynthesis work?",
      model: "claude-4.6-sonnet",
      effort: "high",
      search: "true",
    });
  });

  it("omits blank model and default effort values", () => {
    const url = new URL(
      buildT3ChatLaunchUrl({
        query: "hello",
        model: " ",
        effort: "default",
        search: false,
      }),
    );

    expect(url.searchParams.has("model")).toBe(false);
    expect(url.searchParams.has("effort")).toBe(false);
  });
});

describe("dedupeT3ChatMessages", () => {
  it("removes duplicate ids, adjacent duplicate content, and empty messages", () => {
    expect(
      dedupeT3ChatMessages([
        { id: "user-1", role: "user", text: " Hello " },
        { id: "user-1", role: "user", text: "Hello" },
        { id: "assistant-1", role: "assistant", text: "Answer" },
        { id: "assistant-2", role: "assistant", text: "Answer" },
        { id: "empty", role: "unknown", text: " " },
      ]),
    ).toEqual([
      { id: "user-1", role: "user", text: "Hello" },
      { id: "assistant-1", role: "assistant", text: "Answer" },
    ]);
  });
});

describe("mergeT3ChatModelCatalog", () => {
  const fallback = [
    {
      id: "gpt-5.4",
      label: "GPT-5.4",
      provider: "OpenAI",
      openRouterId: null,
      shortcutUrl: "https://t3.chat/new?model=gpt-5.4",
      capabilities: ["reasoning"],
    },
    {
      id: "llama-4-scout",
      label: "llama-4-scout",
      provider: "Meta",
      openRouterId: null,
      shortcutUrl: "https://t3.chat/new?model=llama-4-scout",
      capabilities: [],
    },
  ];

  it("keeps the full catalog when a launch snapshot only reports the selected model", () => {
    const merged = mergeT3ChatModelCatalog(
      fallback,
      [
        {
          id: "llama-4-scout",
          label: "llama-4-scout",
          provider: "Meta",
          openRouterId: null,
          shortcutUrl: "https://t3.chat/new?model=llama-4-scout",
          capabilities: ["toolCalling"],
        },
      ],
      fallback,
    );

    expect(merged.map((model) => model.id).sort()).toEqual(["gpt-5.4", "llama-4-scout"]);
    expect(merged.find((model) => model.id === "llama-4-scout")?.capabilities).toEqual([
      "toolCalling",
    ]);
  });

  it("overlays synced models onto the fallback catalog", () => {
    const synced = [
      {
        id: "claude-fable-5",
        label: "Claude Fable 5",
        provider: "Anthropic",
        openRouterId: null,
        shortcutUrl: "https://t3.chat/new?model=claude-fable-5",
        capabilities: ["reasoning"],
      },
    ];
    const merged = mergeT3ChatModelCatalog([], synced, fallback);
    expect(merged.map((model) => model.id).sort()).toEqual([
      "claude-fable-5",
      "gpt-5.4",
      "llama-4-scout",
    ]);
  });

  it("falls back when both current and incoming catalogs are empty", () => {
    expect(mergeT3ChatModelCatalog([], [], fallback)).toEqual(fallback);
  });

  it("repairs a previously wiped single-model catalog", () => {
    const wiped = [fallback[1]!];
    expect(
      mergeT3ChatModelCatalog(wiped, wiped, fallback)
        .map((model) => model.id)
        .sort(),
    ).toEqual(["gpt-5.4", "llama-4-scout"]);
  });
});

describe("bridge send readiness", () => {
  const snapshot = {
    status: "ready" as const,
    url: "https://t3.chat/",
    title: "T3 Chat",
    composerAvailable: true,
    streaming: false,
    diagnostic: null,
    messages: [],
    models: [],
    conversations: [],
    activeConversationId: null,
  };

  it("does not block sends merely because the page reports streaming", () => {
    expect(
      canSendT3ChatMessage({
        prompt: "Follow up",
        sending: false,
        authenticated: true,
        snapshot: { ...snapshot, streaming: true },
        activeConversationUrl: null,
      }),
    ).toBe(true);
  });

  it("allows a hidden conversation to be reopened before sending", () => {
    expect(
      canSendT3ChatMessage({
        prompt: "Follow up",
        sending: false,
        authenticated: true,
        snapshot: { ...snapshot, status: "unsupported", composerAvailable: false },
        activeConversationUrl: "https://t3.chat/chat/conversation-1",
      }),
    ).toBe(true);
  });

  it("still blocks logged-out and empty sends", () => {
    expect(
      canSendT3ChatMessage({
        prompt: "Hello",
        sending: false,
        authenticated: false,
        snapshot,
        activeConversationUrl: null,
      }),
    ).toBe(false);
    expect(
      canSendT3ChatMessage({
        prompt: " ",
        sending: false,
        authenticated: true,
        snapshot,
        activeConversationUrl: null,
      }),
    ).toBe(false);
  });
});

describe("isT3ChatConversationUrl", () => {
  it("accepts T3 Chat conversation routes only", () => {
    expect(isT3ChatConversationUrl("https://t3.chat/chat/conversation-1")).toBe(true);
    expect(isT3ChatConversationUrl("https://t3.chat/settings/models")).toBe(false);
    expect(isT3ChatConversationUrl("https://example.com/chat/conversation-1")).toBe(false);
  });

  it("recognizes settings routes separately", () => {
    expect(isT3ChatSettingsUrl("https://t3.chat/settings/models")).toBe(true);
    expect(isT3ChatSettingsUrl("https://t3.chat/chat/conversation-1")).toBe(false);
    expect(isT3ChatModelSettingsUrl("https://t3.chat/settings/models")).toBe(true);
    expect(isT3ChatModelSettingsUrl("https://t3.chat/settings/account")).toBe(false);
  });

  it("compares SPA destinations and distinguishes blank chats", () => {
    expect(
      isSameT3ChatPage(
        "https://t3.chat/chat/conversation-1?view=compact",
        "https://t3.chat/chat/conversation-1",
      ),
    ).toBe(true);
    expect(isSameT3ChatPage("https://t3.chat/chat/one", "https://t3.chat/chat/two")).toBe(false);
    expect(
      isSameT3ChatLaunch(
        "https://t3.chat/new?q=hello&model=claude&search=true",
        "https://t3.chat/new?search=true&model=claude&q=hello",
      ),
    ).toBe(true);
    expect(isSameT3ChatLaunch("https://t3.chat/new", "https://t3.chat/new?q=hello")).toBe(false);
    expect(isBlankT3ChatUrl("https://t3.chat/new")).toBe(true);
    expect(isBlankT3ChatUrl("https://t3.chat/new?q=hello")).toBe(false);
  });
});

describe("resolveT3ChatWebviewPresentation", () => {
  it("keeps a hidden guest paintable in the lab panel", () => {
    expect(resolveT3ChatWebviewPresentation(false)).toEqual({
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      visibility: "visible",
      opacity: 0,
      zIndex: 0,
    });
  });

  it("fills and accepts input in the visible lab panel", () => {
    expect(resolveT3ChatWebviewPresentation(true)).toEqual({
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      pointerEvents: "auto",
      visibility: "visible",
      opacity: 1,
      zIndex: 10,
    });
  });
});
