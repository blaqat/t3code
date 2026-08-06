import type { DesktopT3ChatConversation } from "@t3tools/contracts";
import { MessageCircleIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { cn } from "~/lib/utils";

import { ScrollArea } from "../ui/scroll-area";

export function T3ChatConversationTabs(props: {
  readonly conversations: ReadonlyArray<DesktopT3ChatConversation>;
  readonly activeConversationId: string | null;
  readonly onActivate: (conversation: DesktopT3ChatConversation) => void;
  readonly onNewChat: () => void;
}) {
  const tabListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tabListRef.current
      ?.querySelector<HTMLElement>("[data-active-tab='true']")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [props.activeConversationId]);

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
      <ScrollArea
        ref={tabListRef}
        hideScrollbars
        scrollFade
        className="min-w-0 flex-1 rounded-none"
      >
        <div className="flex h-full w-max min-w-full items-center gap-1" role="tablist">
          {props.conversations.map((conversation) => {
            const active = conversation.id === props.activeConversationId;
            return (
              <button
                key={conversation.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-active-tab={active}
                className={cn(
                  "flex h-7 min-w-28 max-w-48 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm",
                  active
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
                onClick={() => props.onActivate(conversation)}
              >
                <MessageCircleIcon className="size-3.5 shrink-0" />
                <span className="truncate">{conversation.title}</span>
              </button>
            );
          })}
        </div>
      </ScrollArea>
      <button
        type="button"
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label="New T3 Chat"
        onClick={props.onNewChat}
      >
        <PlusIcon className="size-4" />
      </button>
    </div>
  );
}
