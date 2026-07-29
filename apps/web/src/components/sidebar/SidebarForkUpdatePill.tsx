import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ForkUpdateState, ForkUpdateStatus } from "@t3tools/contracts";
import {
  CircleCheckIcon,
  DownloadIcon,
  LoaderIcon,
  RotateCwIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProjects, useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { summarizeMergeConflicts, useForkUpdateState } from "../../state/forkUpdate";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  formatForkUpdateProgressCaption,
  getForkUpdatePillLabel,
  getForkUpdatePillTone,
  getForkUpdatePillTooltip,
  getForkUpdateProgress,
  isForkUpdateInProgress,
} from "../forkUpdate.logic";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const INSTALL_CONFIRMATION_MESSAGE =
  "Update built. Save your work, then confirm to install it to /Applications/T3Code.app and close T3 Code.";

const VISIBLE_STATUSES: ReadonlySet<ForkUpdateStatus> = new Set([
  "behind",
  "merging",
  "building",
  "awaiting-close",
  "error",
]);

const FORK_UPDATE_PILL_STYLES = {
  primary:
    "bg-primary/15 text-primary group-has-[button.fork-update-main:hover]/fork-update:bg-primary/22",
  success:
    "bg-success/12 text-success group-has-[button.fork-update-main:hover]/fork-update:bg-success/18",
  error:
    "bg-destructive/12 text-destructive group-has-[button.fork-update-main:hover]/fork-update:bg-destructive/18",
} as const;

function unexpectedErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function buildForkMergeConflictTaskPrompt(
  state: Pick<ForkUpdateState, "branch" | "conflictedFiles" | "error">,
): string {
  const conflictedFiles = state.conflictedFiles ?? [];
  const fileList =
    conflictedFiles.length > 0
      ? conflictedFiles.map((file) => `- ${file}`).join("\n")
      : "- The updater could not identify individual conflicted files.";
  const conflictDetails = state.error?.trim();

  return [
    `Resolve the aborted merge of \`upstream/main\` into the current branch${
      state.branch ? ` (\`${state.branch}\`)` : ""
    }.`,
    "",
    "The desktop fork updater attempted `git merge upstream/main --no-edit`, detected conflicts, and then ran `git merge --abort`. The checkout should not be left mid-merge.",
    "Re-attempt or otherwise reconcile `upstream/main` into the current branch, resolve the conflicts while preserving intended local changes, and run focused verification. Do not only describe the resolution.",
    "",
    "Conflicted files:",
    fileList,
    ...(conflictDetails
      ? ["", "Fork updater conflict details (including diff stat when available):", conflictDetails]
      : []),
  ].join("\n");
}

export function SidebarForkUpdatePill() {
  const state = useForkUpdateState();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const handleNewThread = useNewThreadHandler();
  const summarize = useAtomCommand(summarizeMergeConflicts, { reportFailure: false });
  const [dismissed, setDismissed] = useState(false);
  const previousStatusRef = useRef<ForkUpdateStatus | null>(null);
  const includesMergePhaseRef = useRef(false);

  const status = state?.status ?? null;
  const visible = isElectron && status !== null && VISIBLE_STATUSES.has(status) && !dismissed;
  const inProgress = isForkUpdateInProgress(status);
  const mergeConflict = status === "error" && (state?.conflictedFiles?.length ?? 0) > 0;
  const tone = status === null ? "primary" : getForkUpdatePillTone(status, mergeConflict);
  const relevantProject = useMemo(() => {
    if (environmentId === null) return null;
    const cwd = serverConfigs.get(environmentId)?.cwd;
    return (
      projects.find(
        (project) => project.environmentId === environmentId && project.workspaceRoot === cwd,
      ) ?? null
    );
  }, [environmentId, projects, serverConfigs]);

  const promptFinalize = useCallback(() => {
    const bridge = window.desktopBridge;
    if (!bridge) return;
    if (!window.confirm(INSTALL_CONFIRMATION_MESSAGE)) return;
    void bridge.finalizeForkUpdate().catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not install update",
          description: unexpectedErrorMessage(error),
        }),
      );
    });
  }, []);

  // App-open check: run the behind-check once on mount.
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!bridge) return;
    void bridge.checkForkUpdate().catch((error: unknown) => {
      console.error("Failed to check for fork updates.", error);
    });
  }, []);

  // Reset dismissal when the update moves to a new status so the pill resurfaces.
  useEffect(() => {
    setDismissed(false);
  }, [status]);

  useEffect(() => {
    if (status === "merging") {
      includesMergePhaseRef.current = true;
      return;
    }
    if (status === "idle" || status === "behind" || status === "error") {
      includesMergePhaseRef.current = false;
    }
  }, [status]);

  useEffect(() => {
    const previousStatus = previousStatusRef.current;
    previousStatusRef.current = status;
    if (state === null || status === null || previousStatus === status) return;

    if (status === "awaiting-close" && previousStatus === "building") {
      toastManager.add({
        type: "success",
        title: "Build complete",
        description: "Click the sidebar pill to install and restart.",
      });
      return;
    }

    if (status !== "error") return;

    const conflictedFiles = state.conflictedFiles;
    if (conflictedFiles !== undefined && conflictedFiles.length > 0) {
      void (async () => {
        let description = conflictedFiles.join("\n");
        if (environmentId !== null) {
          const result = await summarize({
            environmentId,
            input: { conflictedFiles: [...conflictedFiles], diffStat: state.error ?? "" },
          });
          if (result._tag === "Success") {
            description = result.value.summary;
          } else {
            console.error(
              "Failed to summarize merge conflicts; falling back to the file list.",
              squashAtomCommandFailure(result),
            );
          }
        }
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Merge conflicts with upstream/main",
            description,
          }),
        );
      })();
      return;
    }

    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: "Fork update failed",
        description: state.error ?? "An unexpected error occurred.",
      }),
    );
  }, [environmentId, state, status, summarize]);

  const handleAction = useCallback(() => {
    const bridge = window.desktopBridge;
    if (!bridge || !state) return;
    if (state.status === "awaiting-close") {
      promptFinalize();
      return;
    }
    if (state.status === "behind" || state.status === "error") {
      void bridge.startForkUpdate().catch((error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not start fork update",
            description: unexpectedErrorMessage(error),
          }),
        );
      });
    }
  }, [promptFinalize, state]);

  const handleStartMergeConflictTask = useCallback(() => {
    if (environmentId === null || relevantProject === null || state === null) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not open merge-fix task",
          description: "The local T3 Code project for this checkout is unavailable.",
        }),
      );
      return;
    }
    void handleNewThread(scopeProjectRef(environmentId, relevantProject.id), {
      forceNew: true,
      prompt: buildForkMergeConflictTaskPrompt(state),
    }).catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not open merge-fix task",
          description: unexpectedErrorMessage(error),
        }),
      );
    });
  }, [environmentId, handleNewThread, relevantProject, state]);

  if (!visible || state === null || status === null) return null;

  const label = getForkUpdatePillLabel(state);
  const tooltip = getForkUpdatePillTooltip(state);
  const progress = getForkUpdateProgress(status, state.stageLabel, includesMergePhaseRef.current);

  return (
    <div
      className={`group/fork-update relative flex w-full items-center rounded-lg text-xs font-medium ${
        FORK_UPDATE_PILL_STYLES[tone]
      } ${mergeConflict ? "flex-col py-1" : inProgress ? "min-h-8" : "h-7"}${inProgress ? " cursor-wait" : ""}`}
    >
      {inProgress ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden rounded-b-lg"
        >
          <div className="fork-update-pill-indeterminate h-full w-1/2 bg-current/25" />
        </div>
      ) : null}
      <div className="pointer-events-none absolute inset-0 rounded-lg transition-colors" />
      <div
        className={`relative flex w-full items-center ${mergeConflict ? "h-7" : inProgress ? "min-h-8" : "h-full"}`}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={tooltip}
                aria-disabled={inProgress || undefined}
                disabled={inProgress}
                className="fork-update-main relative flex h-full min-h-8 flex-1 items-center gap-2 px-2 enabled:cursor-pointer"
                onClick={handleAction}
              >
                {inProgress ? (
                  <>
                    <LoaderIcon className="size-3.5 shrink-0 animate-spin" />
                    <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 py-1 text-left">
                      <span className="truncate">{progress?.stepLabel ?? label}</span>
                      {progress ? (
                        <span className="text-[10px] font-normal leading-none opacity-70">
                          {formatForkUpdateProgressCaption(progress)}
                        </span>
                      ) : null}
                    </span>
                  </>
                ) : status === "awaiting-close" ? (
                  <>
                    <CircleCheckIcon className="size-3.5 shrink-0" />
                    <span>{label}</span>
                  </>
                ) : status === "error" ? (
                  <>
                    <TriangleAlertIcon className="size-3.5 shrink-0" />
                    <span>{label}</span>
                  </>
                ) : (
                  <>
                    <DownloadIcon className="size-3.5 shrink-0" />
                    <span>{label}</span>
                  </>
                )}
              </button>
            }
          />
          <TooltipPopup align="start" side="top">
            {tooltip}
          </TooltipPopup>
        </Tooltip>
        {(status === "behind" || status === "error") && (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label="Dismiss fork update"
                  className="mr-1 inline-flex size-5 items-center justify-center rounded-md opacity-60 transition-opacity hover:opacity-100"
                  onClick={() => setDismissed(true)}
                >
                  <XIcon className="size-3.5" />
                </button>
              }
            />
            <TooltipPopup side="top">Dismiss</TooltipPopup>
          </Tooltip>
        )}
      </div>
      {mergeConflict ? (
        <button
          type="button"
          className="relative mx-1 mt-1 h-7 w-[calc(100%-0.5rem)] rounded-md bg-blue-600 px-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={relevantProject === null}
          onClick={handleStartMergeConflictTask}
          title={
            relevantProject === null
              ? "The local T3 Code project for this checkout is unavailable."
              : "Open a new draft with the merge-conflict task prefilled"
          }
        >
          Start task to fix merge
        </button>
      ) : null}
    </div>
  );
}
