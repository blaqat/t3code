import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/components/ChatMarkdown", () => ({
  default: ({ text, isStreaming }: { readonly text: string; readonly isStreaming?: boolean }) => (
    <div data-markdown-streaming={isStreaming ? "true" : "false"}>{text}</div>
  ),
}));

vi.mock("../chat/MessageCopyButton", () => ({
  MessageCopyButton: ({ text }: { readonly text: string }) => (
    <button data-copy-message={text} type="button">
      Copy
    </button>
  ),
}));

import {
  scrollT3ChatMessageToViewportOffset,
  T3ChatMessages,
  T3_CHAT_TIMELINE_HIT_STRIP_WIDTH,
  T3_CHAT_TIMELINE_RESERVED_RAIL,
  T3_CHAT_TIMELINE_VIEW_OFFSET,
} from "./T3ChatMessages";

const messages = [
  {
    id: "user-1",
    role: "user" as const,
    text: "Please keep the guest live.",
  },
  {
    id: "assistant-1",
    role: "assistant" as const,
    text: "The guest stays active while the transcript is native.",
    stats: {
      modelLabel: "Claude Sonnet 4.6",
      tokensPerSecond: 38.6,
      tokenCount: 1_842,
      timeToFirstSec: 0.47,
    },
  },
];

describe("T3ChatMessages", () => {
  it("jumps a selected user turn with the production 24px viewport-top offset", () => {
    const scrollTo = vi.fn();
    const scrollElement = {
      getBoundingClientRect: () => ({ top: 40 }),
      scrollTop: 100,
      scrollTo,
    } as unknown as HTMLDivElement;
    const messageElement = {
      getBoundingClientRect: () => ({ top: 300 }),
    } as unknown as HTMLElement;

    scrollT3ChatMessageToViewportOffset(scrollElement, messageElement);

    expect(T3_CHAT_TIMELINE_VIEW_OFFSET).toBe(24);
    expect(scrollTo).toHaveBeenCalledWith({ top: 336, behavior: "smooth" });
  });

  it("renders compact post-stream assistant metadata and copy affordances", () => {
    const markup = renderToStaticMarkup(<T3ChatMessages messages={messages} streaming={false} />);

    expect(markup).toContain('data-copy-message="Please keep the guest live."');
    expect(markup).toContain(
      'data-copy-message="The guest stays active while the transcript is native."',
    );
    expect(markup).toContain("Claude Sonnet 4.6");
    expect(markup).toContain("38.6 tok/sec");
    expect(markup).toContain("1,842 tokens");
    expect(markup).toContain("TTFT 0.47s");
    expect(markup).not.toContain("Working for");
  });

  it("uses the production timeline minimap with a reserved split-pane rail", () => {
    const timelineMessages = [
      ...messages,
      { id: "user-2", role: "user" as const, text: "Show me the shared timeline." },
      { id: "assistant-2", role: "assistant" as const, text: "This is the same component." },
    ];
    const markup = renderToStaticMarkup(
      <T3ChatMessages messages={timelineMessages} streaming={false} />,
    );
    const minimapMarkup = markup.slice(markup.indexOf('data-testid="timeline-minimap"'));

    expect(T3_CHAT_TIMELINE_RESERVED_RAIL).toBe(48);
    expect(T3_CHAT_TIMELINE_HIT_STRIP_WIDTH).toBe(36);
    expect(markup).toContain("pl-12");
    expect(minimapMarkup).toContain('data-testid="timeline-minimap"');
    expect(minimapMarkup).toContain('data-persistent-gutter="true"');
    expect(minimapMarkup).toContain('aria-label="Jump to message: User message"');
    expect(markup).toContain(
      `style="height:min(8px, calc(100vh - 18rem));width:${T3_CHAT_TIMELINE_HIT_STRIP_WIDTH}px"`,
    );
    expect(minimapMarkup.match(/data-minimap-strip/g)).toHaveLength(2);
  });

  it("hides the timeline minimap until there are at least two user turns", () => {
    const markup = renderToStaticMarkup(<T3ChatMessages messages={messages} streaming={false} />);

    expect(markup).not.toContain('data-testid="timeline-minimap"');
    expect(markup).toContain("pl-4");
    expect(markup).not.toContain("pl-12");
  });

  it("withholds assistant footer metadata until streaming ends", () => {
    const markup = renderToStaticMarkup(<T3ChatMessages messages={messages} streaming />);

    expect(markup).toContain('data-markdown-streaming="true"');
    expect(markup).not.toContain("Claude Sonnet 4.6");
    expect(markup).not.toContain("tok/sec");
    expect(markup).not.toContain(
      'data-copy-message="The guest stays active while the transcript is native."',
    );
  });

  it("keeps completed assistant footers while the active assistant streams", () => {
    const multiAssistantMessages = [
      {
        id: "user-1",
        role: "user" as const,
        text: "First prompt",
      },
      {
        id: "assistant-complete",
        role: "assistant" as const,
        text: "Completed answer",
        stats: {
          modelLabel: "Claude Sonnet 4.6",
          tokensPerSecond: 38.6,
          tokenCount: 1_842,
          timeToFirstSec: 0.47,
        },
      },
      {
        id: "user-2",
        role: "user" as const,
        text: "Second prompt",
      },
      {
        id: "assistant-streaming",
        role: "assistant" as const,
        text: "Streaming answer",
        stats: {
          modelLabel: "GPT-5.3 Codex",
          tokensPerSecond: 52.1,
          tokenCount: 700,
          timeToFirstSec: 0.32,
        },
      },
    ];
    const markup = renderToStaticMarkup(
      <T3ChatMessages messages={multiAssistantMessages} streaming />,
    );

    expect(markup).toContain('data-copy-message="Completed answer"');
    expect(markup).toContain("Claude Sonnet 4.6");
    expect(markup).toContain("38.6 tok/sec");
    expect(markup).not.toContain('data-copy-message="Streaming answer"');
    expect(markup).not.toContain("GPT-5.3 Codex");
    expect(markup).not.toContain("52.1 tok/sec");
  });

  it("does not mark an earlier assistant as streaming when the final row is a user message", () => {
    const messagesWithFinalUser = [
      {
        id: "user-1",
        role: "user" as const,
        text: "First prompt",
      },
      {
        id: "assistant-complete",
        role: "assistant" as const,
        text: "Completed answer",
        stats: {
          modelLabel: "Claude Sonnet 4.6",
          tokensPerSecond: 38.6,
          tokenCount: 1_842,
          timeToFirstSec: 0.47,
        },
      },
      {
        id: "user-newest",
        role: "user" as const,
        text: "A new prompt is queued.",
      },
    ];
    const markup = renderToStaticMarkup(
      <T3ChatMessages messages={messagesWithFinalUser} streaming />,
    );

    expect(markup).toContain('data-copy-message="Completed answer"');
    expect(markup).toContain("Claude Sonnet 4.6");
    expect(markup).toContain("38.6 tok/sec");
    expect(markup).not.toContain('data-markdown-streaming="true"');
  });
});
