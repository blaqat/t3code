import type { DesktopT3ChatModel } from "@t3tools/contracts";
import { BrainIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from "../ComposerPromptEditor";
import {
  ComposerControl,
  ComposerControlIcon,
  ComposerSelectControl,
} from "../chat/ComposerControl";
import { ComposerPrimaryActions } from "../chat/ComposerPrimaryActions";
import { Select, SelectItem, SelectPopup, SelectValue } from "../ui/select";
import { T3ChatModelPicker } from "./T3ChatModelPicker";

interface T3ChatComposerProps {
  readonly prompt: string;
  readonly model: string;
  readonly models: ReadonlyArray<DesktopT3ChatModel>;
  readonly effort: string;
  readonly searchEnabled: boolean;
  readonly authenticated: boolean;
  readonly canSend: boolean;
  readonly sendTargetAvailable: boolean;
  readonly sending: boolean;
  readonly streaming: boolean;
  readonly syncingModels: boolean;
  readonly onPromptChange: (value: string) => void;
  readonly onModelChange: (model: string) => void;
  readonly onEffortChange: (effort: string) => void;
  readonly onSearchEnabledChange: (enabled: boolean) => void;
  readonly onDiscoverModels: () => void;
  readonly onSend: () => void;
  readonly onInterrupt: () => void;
}

export function T3ChatComposer(props: T3ChatComposerProps) {
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const ignoreEditorChangeRef = useRef(false);
  const [cursor, setCursor] = useState(0);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const sendDisabledReason = props.authenticated
    ? props.sendTargetAvailable
      ? null
      : "Open a T3 Chat conversation to send a follow-up"
    : "Log in to T3 Chat to send a message";

  const send = () => {
    if (!props.canSend) return;
    // Drop unmount/OnChange races from the outgoing Lexical instance, then remount
    // onto the cleared prompt in the same React batch as `onSend`.
    ignoreEditorChangeRef.current = true;
    setCursor(0);
    setEditorEpoch((epoch) => epoch + 1);
    props.onSend();
    queueMicrotask(() => {
      ignoreEditorChangeRef.current = false;
    });
  };

  return (
    <form
      className="chat-composer-glass-shell relative mx-auto w-full max-w-3xl"
      data-chat-composer-form="true"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="chat-composer-glass-host relative z-10 w-full rounded-[22px]">
        <div className="relative z-10 rounded-[20px]">
          <div className="relative px-4 pb-2 pt-4">
            <ComposerPromptEditor
              key={editorEpoch}
              editorRef={editorRef}
              value={props.prompt}
              cursor={cursor}
              terminalContexts={[]}
              skills={[]}
              disabled={!props.authenticated}
              placeholder={
                props.authenticated ? "Ask T3 Chat anything…" : "Log in through the web session"
              }
              onRemoveTerminalContext={() => undefined}
              onChange={(value, nextCursor) => {
                if (ignoreEditorChangeRef.current) return;
                setCursor(nextCursor);
                props.onPromptChange(value);
              }}
              onCommandKeyDown={(key, event) => {
                if (key !== "Enter" || event.shiftKey) return false;
                send();
                return true;
              }}
              onPaste={() => undefined}
            />
          </div>

          <div
            className="flex min-w-0 items-center justify-between gap-2 px-3 pb-3"
            data-chat-composer-footer="true"
          >
            <div className="-m-1 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <T3ChatModelPicker
                model={props.model}
                models={props.models}
                onModelChange={props.onModelChange}
              />

              <Select
                value={props.effort}
                onValueChange={(value) => {
                  if (value) props.onEffortChange(value);
                }}
              >
                <ComposerSelectControl aria-label="Reasoning effort">
                  <ComposerControlIcon icon={BrainIcon} />
                  <SelectValue>{props.effort === "default" ? "Default" : props.effort}</SelectValue>
                </ComposerSelectControl>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectItem value="default">Default effort</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectPopup>
              </Select>

              <ComposerControl
                type="button"
                className={cn(
                  "shrink-0 whitespace-nowrap",
                  props.searchEnabled
                    ? "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary/90"
                    : "text-muted-foreground/70 hover:text-foreground/80",
                )}
                aria-pressed={props.searchEnabled}
                onClick={() => props.onSearchEnabledChange(!props.searchEnabled)}
              >
                <ComposerControlIcon icon={SearchIcon} />
                Search
              </ComposerControl>

              <ComposerControl
                type="button"
                onClick={props.onDiscoverModels}
                disabled={props.syncingModels}
              >
                <ComposerControlIcon
                  icon={RefreshCwIcon}
                  className={props.syncingModels ? "animate-spin" : undefined}
                />
                {props.syncingModels ? "Updating…" : "Update models"}
              </ComposerControl>
            </div>

            <ComposerPrimaryActions
              compact
              pendingAction={null}
              isRunning={props.streaming}
              showPlanFollowUpPrompt={false}
              promptHasText={Boolean(props.prompt.trim())}
              isSendBusy={props.sending}
              sendDisabledReason={sendDisabledReason}
              isConnecting={false}
              isEnvironmentUnavailable={false}
              isPreparingWorktree={false}
              hasSendableContent={Boolean(props.prompt.trim())}
              onPreviousPendingQuestion={() => undefined}
              onInterrupt={props.onInterrupt}
              onImplementPlanInNewThread={() => undefined}
            />
          </div>
        </div>
      </div>
    </form>
  );
}
