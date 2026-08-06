import type { DesktopT3ChatMessage } from "@t3tools/contracts";
import { MessageCircleIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import {
  TIMELINE_MINIMAP_HIT_STRIP_LEFT,
  TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH,
  TIMELINE_MINIMAP_MIN_ITEMS,
} from "~/components/chat/MessagesTimeline.logic";
import { TimelineMinimap, type TimelineMinimapItem } from "~/components/chat/TimelineMinimap";
import { cn } from "~/lib/utils";

import { MessageCopyButton } from "../chat/MessageCopyButton";

interface T3ChatTimelineMinimapItem extends TimelineMinimapItem {
  readonly targetMessageId: string;
}

/**
 * T3 Chat's transcript lives in a split pane that almost never has a wide
 * centered content gutter. Reserve a left rail so the shared timeline minimap
 * stays visible and hoverable instead of collapsing to a 0-width hit strip.
 */
export const T3_CHAT_TIMELINE_RESERVED_RAIL = 48;
export const T3_CHAT_TIMELINE_HIT_STRIP_WIDTH = Math.min(
  TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH,
  T3_CHAT_TIMELINE_RESERVED_RAIL - TIMELINE_MINIMAP_HIT_STRIP_LEFT,
);

function compactMinimapPreview(text: string | null | undefined) {
  const compact = text?.replace(/\s+/g, " ").trim() ?? "";
  return compact.length > 0 ? compact : null;
}

function deriveT3ChatTimelineMinimapItems(
  messages: ReadonlyArray<DesktopT3ChatMessage>,
): T3ChatTimelineMinimapItem[] {
  const items: T3ChatTimelineMinimapItem[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role !== "user") continue;

    let assistantText: string | null = null;
    for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
      const nextMessage = messages[nextIndex];
      if (nextMessage?.role === "user") break;
      if (nextMessage?.role === "assistant") assistantText = nextMessage.text;
    }

    items.push({
      id: message.id,
      targetMessageId: message.id,
      userText: compactMinimapPreview(message.text),
      assistantText: compactMinimapPreview(assistantText),
    });
  }
  return items;
}

function isFiniteStat(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatStat(value: number, maximumFractionDigits = 2): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(value);
}

export const T3_CHAT_TIMELINE_VIEW_OFFSET = 24;

export function scrollT3ChatMessageToViewportOffset(
  scrollElement: Pick<HTMLDivElement, "getBoundingClientRect" | "scrollTop" | "scrollTo">,
  messageElement: Pick<HTMLElement, "getBoundingClientRect">,
): void {
  const scrollRect = scrollElement.getBoundingClientRect();
  const messageRect = messageElement.getBoundingClientRect();
  const targetTop = Math.max(
    0,
    scrollElement.scrollTop + messageRect.top - scrollRect.top - T3_CHAT_TIMELINE_VIEW_OFFSET,
  );
  scrollElement.scrollTo({ top: targetTop, behavior: "smooth" });
}

function T3ChatAssistantFooter({ message }: { readonly message: DesktopT3ChatMessage }) {
  const stats = message.stats;
  const modelLabel = stats?.modelLabel?.trim() || null;

  return (
    <div className="mt-1.5 flex min-h-5 items-center gap-2 text-xs tabular-nums opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/assistant:opacity-100">
      {message.text ? <MessageCopyButton text={message.text} variant="ghost" /> : null}
      {modelLabel ? <span className="truncate text-muted-foreground">{modelLabel}</span> : null}
      {isFiniteStat(stats?.tokensPerSecond) ? (
        <span className="shrink-0 text-muted-foreground">
          {formatStat(stats.tokensPerSecond)} tok/sec
        </span>
      ) : null}
      {isFiniteStat(stats?.tokenCount) ? (
        <span className="shrink-0 text-muted-foreground">
          {formatStat(stats.tokenCount, 0)} tokens
        </span>
      ) : null}
      {isFiniteStat(stats?.timeToFirstSec) ? (
        <span className="shrink-0 text-muted-foreground">
          TTFT {formatStat(stats.timeToFirstSec)}s
        </span>
      ) : null}
    </div>
  );
}

export function T3ChatMessages({
  messages,
  streaming,
}: {
  readonly messages: ReadonlyArray<DesktopT3ChatMessage>;
  readonly streaming: boolean;
}) {
  const messageNodesRef = useRef(new Map<string, HTMLElement>());
  const scrollElementRef = useRef<HTMLDivElement>(null);
  const [minimapStripMap] = useState(() => new Map<string, HTMLSpanElement>());
  const minimapItems = useMemo(() => deriveT3ChatTimelineMinimapItems(messages), [messages]);
  const showTimelineMinimap = minimapItems.length >= TIMELINE_MINIMAP_MIN_ITEMS;
  const activeStreamingAssistantIndex =
    streaming && messages.at(-1)?.role === "assistant" ? messages.length - 1 : -1;

  const updateMinimapVisibility = useCallback(() => {
    const scrollElement = scrollElementRef.current;
    if (!scrollElement) return;
    const viewport = scrollElement.getBoundingClientRect();

    for (const item of minimapItems) {
      const strip = minimapStripMap.get(item.id);
      const messageNode = messageNodesRef.current.get(item.targetMessageId);
      if (!strip || !messageNode) continue;
      const messageRect = messageNode.getBoundingClientRect();
      strip.dataset.inView =
        messageRect.top < viewport.bottom && messageRect.bottom > viewport.top ? "true" : "false";
    }
  }, [minimapItems, minimapStripMap]);

  useEffect(() => {
    const frame = requestAnimationFrame(updateMinimapVisibility);
    return () => cancelAnimationFrame(frame);
  }, [messages.length, updateMinimapVisibility]);

  const selectMessage = useCallback((item: T3ChatTimelineMinimapItem) => {
    const messageNode = messageNodesRef.current.get(item.targetMessageId);
    const scrollElement = scrollElementRef.current;
    if (!messageNode || !scrollElement) return;
    scrollT3ChatMessageToViewportOffset(scrollElement, messageNode);
  }, []);

  return (
    <div className="relative min-h-0 flex-1" data-testid="t3chat-messages">
      <div
        ref={scrollElementRef}
        className={cn(
          "h-full min-h-0 overflow-y-auto py-5 pr-4",
          showTimelineMinimap ? "pl-12" : "pl-4",
        )}
        onScroll={updateMinimapVisibility}
      >
        {messages.length === 0 ? (
          <div className="grid h-full place-items-center text-center">
            <div className="max-w-sm">
              <MessageCircleIcon className="mx-auto mb-3 size-7 text-muted-foreground/60" />
              <p className="text-sm font-medium">Native transcript</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Log in on the right if needed, then send a prompt here. Hide the web session once
                the bridge is connected.
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            {messages.map((message, index) => {
              const isUser = message.role === "user";
              const isStreamingAssistant =
                streaming &&
                message.role === "assistant" &&
                index === activeStreamingAssistantIndex;
              return (
                <article
                  className={cn(
                    "min-w-0",
                    isUser
                      ? "group/user ml-auto flex max-w-[85%] flex-col items-end"
                      : "group/assistant max-w-[92%]",
                  )}
                  data-message-id={message.id}
                  key={message.id}
                  ref={(node) => {
                    if (node) messageNodesRef.current.set(message.id, node);
                    else messageNodesRef.current.delete(message.id);
                  }}
                >
                  {isUser ? (
                    <>
                      <div className="rounded-2xl bg-accent px-4 py-2.5 text-sm">
                        <ChatMarkdown cwd={undefined} lineBreaks text={message.text} />
                      </div>
                      {message.text ? (
                        <div className="mt-1 flex items-center opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/user:opacity-100">
                          <MessageCopyButton text={message.text} variant="ghost" />
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <div className="px-1 py-0.5 text-sm leading-relaxed">
                        <ChatMarkdown
                          cwd={undefined}
                          isStreaming={isStreamingAssistant}
                          text={message.text || (isStreamingAssistant ? "" : "(empty response)")}
                        />
                      </div>
                      {!isStreamingAssistant ? <T3ChatAssistantFooter message={message} /> : null}
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
      <TimelineMinimap
        bottomInset={0}
        hasPersistentGutter={showTimelineMinimap}
        hitStripWidth={showTimelineMinimap ? T3_CHAT_TIMELINE_HIT_STRIP_WIDTH : 0}
        items={minimapItems}
        onSelect={selectMessage}
        stripMap={minimapStripMap}
      />
    </div>
  );
}
