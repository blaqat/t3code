import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { Link, useNavigate } from "@tanstack/react-router";
import { $getNodeByKey, HISTORY_PUSH_TAG, type NodeKey } from "lexical";
import { LinkIcon, XIcon } from "lucide-react";
import { useMemo, type MouseEvent as ReactMouseEvent } from "react";

import { formatMessageReferenceChipLabel, parseMessageLink } from "~/lib/messageLink";
import { cn } from "~/lib/utils";
import { useThreadProjection, useThreadStatus } from "~/state/entities";
import {
  CHAT_INLINE_CHIP_CLASS_NAME,
  COMPOSER_INLINE_CHIP_CLASS_NAME,
  COMPOSER_INLINE_CHIP_DISMISS_BUTTON_CLASS_NAME,
  COMPOSER_INLINE_CHIP_ICON_CLASS_NAME,
  COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME,
} from "../composerInlineChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function MessageReferenceChip({
  sourceUrl,
  onRemove,
}: {
  readonly sourceUrl: string;
  readonly onRemove?: () => void;
}) {
  const navigate = useNavigate();
  const ref = useMemo(() => parseMessageLink(sourceUrl), [sourceUrl]);
  const threadRef = ref ? { environmentId: ref.environmentId, threadId: ref.threadId } : null;
  const projection = useThreadProjection(threadRef)?.projection ?? null;
  const status = useThreadStatus(threadRef);
  const message = projection?.messages.find((candidate) => candidate.id === ref?.messageId) ?? null;
  const detailResolved = projection !== null || status === "deleted" || status === "live";
  const unavailable = ref === null || (detailResolved && message === null);
  const label = formatMessageReferenceChipLabel({
    text: message?.text ?? null,
    unavailable,
  });
  const sourceLinkProps = ref
    ? {
        to: "/$environmentId/$threadId" as const,
        params: { environmentId: ref.environmentId, threadId: ref.threadId },
        search: { message: ref.messageId },
        resetScroll: false,
        "data-markdown-copy": sourceUrl,
        onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => {
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: ref.environmentId, threadId: ref.threadId },
            search: { message: ref.messageId },
            resetScroll: false,
          });
        },
      }
    : null;
  const sourceLinkClassName =
    "inline-flex h-full min-w-0 items-center gap-[0.33em] rounded-sm text-inherit no-underline focus-visible:outline-2 focus-visible:outline-primary";
  const sourceLink = sourceLinkProps ? (
    <Link
      {...sourceLinkProps}
      className={cn(sourceLinkClassName, !onRemove && "hover:bg-primary/10")}
      aria-label={`View linked message: ${label}`}
    >
      <LinkIcon aria-hidden="true" className={COMPOSER_INLINE_CHIP_ICON_CLASS_NAME} />
      <span className={cn(COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME, "max-w-[16em]")}>{label}</span>
    </Link>
  ) : (
    <span className={sourceLinkClassName} aria-label={`Message reference: ${label}`}>
      <LinkIcon aria-hidden="true" className={COMPOSER_INLINE_CHIP_ICON_CLASS_NAME} />
      <span className={cn(COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME, "max-w-[16em]")}>{label}</span>
    </span>
  );

  return (
    <span
      className={cn(
        onRemove ? COMPOSER_INLINE_CHIP_CLASS_NAME : CHAT_INLINE_CHIP_CLASS_NAME,
        unavailable
          ? "border-destructive/35 bg-destructive/8 text-destructive"
          : "border-primary/20 bg-primary/8 text-primary",
      )}
      contentEditable={false}
      data-message-reference-chip="true"
      data-markdown-copy={sourceUrl}
    >
      {onRemove ? (
        sourceLink
      ) : (
        <Tooltip>
          <TooltipTrigger render={sourceLink} />
          <TooltipPopup side="top">
            {unavailable ? "Message unavailable" : "View source"}
          </TooltipPopup>
        </Tooltip>
      )}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove message reference"
          className={cn(
            COMPOSER_INLINE_CHIP_DISMISS_BUTTON_CLASS_NAME,
            unavailable
              ? "text-destructive/85 hover:bg-destructive/10 hover:text-destructive"
              : "text-primary/85 hover:bg-primary/10 hover:text-primary",
          )}
        >
          <XIcon aria-hidden="true" className="size-[0.85em]" />
        </button>
      ) : null}
    </span>
  );
}

export function ComposerMessageReferenceChip({
  sourceUrl,
  nodeKey,
}: {
  readonly sourceUrl: string;
  readonly nodeKey: NodeKey;
}) {
  const [editor] = useLexicalComposerContext();
  const onRemove = () => {
    if (!editor.isEditable()) return;
    editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (node) {
          node.selectPrevious();
          node.remove();
        }
      },
      { tag: HISTORY_PUSH_TAG },
    );
    editor.getRootElement()?.focus({ preventScroll: true });
  };

  return (
    <span
      className="inline-flex min-w-0 max-w-full"
      contentEditable={false}
      spellCheck={false}
      data-composer-message-reference-chip="true"
    >
      <MessageReferenceChip sourceUrl={sourceUrl} onRemove={onRemove} />
    </span>
  );
}
