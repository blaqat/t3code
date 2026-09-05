import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useNavigate } from "@tanstack/react-router";
import { $getNodeByKey, type NodeKey } from "lexical";
import { ArrowUpRightIcon } from "lucide-react";
import { useMemo } from "react";

import {
  clampMessageReferencePreviewText,
  formatMessageReferenceChipLabel,
  formatMessageReferenceRoleLabel,
  parseMessageLink,
} from "~/lib/messageLink";
import { useClientSettings } from "~/hooks/useSettings";
import { useThreadProjection, useThreadShell, useThreadStatus } from "~/state/entities";
import { formatChatTimestampTooltip } from "~/timestampFormat";
import { cn } from "~/lib/utils";
import {
  COMPOSER_INLINE_CHIP_CLASS_NAME,
  COMPOSER_INLINE_CHIP_ICON_CLASS_NAME,
  COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME,
} from "../composerInlineChip";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Button } from "../ui/button";

export function ComposerMessageReferenceChip({
  sourceUrl,
  nodeKey,
}: {
  readonly sourceUrl: string;
  readonly nodeKey: NodeKey;
}) {
  const [editor] = useLexicalComposerContext();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const ref = useMemo(() => parseMessageLink(sourceUrl), [sourceUrl]);
  const threadRef = ref ? { environmentId: ref.environmentId, threadId: ref.threadId } : null;
  const projection = useThreadProjection(threadRef)?.projection ?? null;
  const shell = useThreadShell(threadRef);
  const status = useThreadStatus(threadRef);
  const message = projection?.messages.find((candidate) => candidate.id === ref?.messageId) ?? null;
  const threadTitle = projection?.thread.title ?? shell?.title ?? null;
  const detailResolved = projection !== null || status === "deleted" || status === "live";
  const unavailable = ref === null || (detailResolved && message === null);
  const label = formatMessageReferenceChipLabel({
    threadTitle,
    role: message?.role ?? null,
    unavailable,
  });
  const roleLabel = formatMessageReferenceRoleLabel(message?.role ?? null);
  const timestampLabel = message
    ? formatChatTimestampTooltip(String(message.createdAt), timestampFormat)
    : "";
  const previewBody = message ? clampMessageReferencePreviewText(message.text) : null;

  const removeReference = () => {
    editor.update(() => {
      $getNodeByKey(nodeKey)?.remove();
    });
  };

  const openInThread = () => {
    if (ref === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: ref.environmentId,
        threadId: ref.threadId,
      },
      search: { message: ref.messageId },
    });
  };

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={300}
        closeDelay={100}
        render={
          <button
            type="button"
            contentEditable={false}
            spellCheck={false}
            data-composer-message-reference-chip="true"
            className={cn(
              COMPOSER_INLINE_CHIP_CLASS_NAME,
              "cursor-default",
              unavailable && "border-destructive/35 bg-destructive/8 text-destructive",
            )}
            aria-label={`Message reference: ${label}`}
          />
        }
      >
        <ArrowUpRightIcon className={COMPOSER_INLINE_CHIP_ICON_CLASS_NAME} aria-hidden="true" />
        <span className={COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME}>{label}</span>
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        tooltipStyle
        className="w-80 max-w-[min(20rem,var(--available-width))] whitespace-normal motion-reduce:transition-none"
        viewportClassName="p-0"
      >
        {unavailable || previewBody === null ? (
          <div className="flex flex-col gap-2 p-2.5">
            <p className="font-medium text-foreground">Message unavailable</p>
            <p className="text-muted-foreground">
              This reference could not be resolved in the current environment.
            </p>
            <Button type="button" size="xs" variant="outline" onClick={removeReference}>
              Remove reference
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 p-2.5">
            <p className="text-muted-foreground text-[11px] leading-snug">
              {[threadTitle, roleLabel, timestampLabel].filter(Boolean).join(" · ")}
            </p>
            <p className="max-h-36 overflow-hidden whitespace-pre-wrap text-foreground leading-snug">
              {previewBody}
            </p>
            <button
              type="button"
              className="self-start text-left text-primary text-xs hover:underline"
              onClick={openInThread}
            >
              Open in thread →
            </button>
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}
