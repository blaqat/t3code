import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ForkUpdateState, ForkUpdateStatus } from "@t3tools/contracts";
import {
  CircleCheckIcon,
  DownloadIcon,
  InfoIcon,
  LoaderIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useClientSettings } from "../../hooks/useSettings";
import { useProjects, useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  summarizeForkUpdate,
  summarizeMergeConflicts,
  useForkUpdateState,
} from "../../state/forkUpdate";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  formatForkUpdateProgressCaption,
  FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE,
  getForkUpdateBehindPopoverSubtitle,
  getForkUpdateBehindPopoverTitle,
  getForkUpdateBuildCompleteToast,
  getForkUpdateMergeFixUnavailableReason,
  getForkUpdatePillLabel,
  getForkUpdatePillTone,
  getForkUpdatePillTooltip,
  getForkUpdateProgress,
  isForkUpdateClassicMergeConflict,
  isForkUpdateDirtyTreeMergeRefusal,
  isForkUpdateInProgress,
  isForkUpdateMergeFixable,
  resolveForkUpdateMergeFixProject,
  resolveForkUpdateUpstreamRef,
} from "../forkUpdate.logic";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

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
  upstreamBranch?: string | null,
): string {
  const conflictedFiles = state.conflictedFiles ?? [];
  const conflictDetails = state.error?.trim();
  const branchSuffix = state.branch ? ` (\`${state.branch}\`)` : "";
  const upstreamRef = resolveForkUpdateUpstreamRef(upstreamBranch);

  if (isForkUpdateDirtyTreeMergeRefusal({ status: "error", ...state })) {
    return [
      `Unblock merging \`${upstreamRef}\` into the current branch${branchSuffix}.`,
      "",
      `The desktop fork updater could not start \`git merge ${upstreamRef} --no-edit\` because the working tree has local changes that would be overwritten. No merge was started, so there is nothing to abort.`,
      `Commit, stash, or otherwise reconcile those local changes while preserving intended work, then re-attempt merging \`${upstreamRef}\` and run focused verification. Do not only describe the resolution.`,
      ...(conflictDetails ? ["", "Fork updater details:", conflictDetails] : []),
    ].join("\n");
  }

  if (conflictedFiles.length === 0) {
    return [
      `Resolve the failed merge of \`${upstreamRef}\` into the current branch${branchSuffix}.`,
      "",
      `The desktop fork updater attempted \`git merge ${upstreamRef} --no-edit\` and it failed. If a merge had started, it was aborted so the checkout should not be left mid-merge.`,
      `Inspect the updater details, reconcile the checkout with \`${upstreamRef}\` while preserving intended local changes, and run focused verification. Do not only describe the resolution.`,
      ...(conflictDetails ? ["", "Fork updater details:", conflictDetails] : []),
    ].join("\n");
  }

  const fileList = conflictedFiles.map((file) => `- ${file}`).join("\n");

  return [
    `Resolve the aborted merge of \`${upstreamRef}\` into the current branch${branchSuffix}.`,
    "",
    `The desktop fork updater attempted \`git merge ${upstreamRef} --no-edit\`, detected conflicts, and then ran \`git merge --abort\`. The checkout should not be left mid-merge.`,
    `Re-attempt or otherwise reconcile \`${upstreamRef}\` into the current branch, resolve the conflicts while preserving intended local changes, and run focused verification. Do not only describe the resolution.`,
    "",
    "Conflicted files:",
    fileList,
    ...(conflictDetails
      ? ["", "Fork updater conflict details (including diff stat when available):", conflictDetails]
      : []),
  ].join("\n");
}

function ForkUpdateBehindPreviewPopover({
  state,
  environmentId,
  upstreamBranch,
}: {
  readonly state: ForkUpdateState;
  readonly environmentId: EnvironmentId | null;
  readonly upstreamBranch: string;
}) {
  const summarize = useAtomCommand(summarizeForkUpdate, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const cachedUpstreamTipRef = useRef<string | null>(null);

  useEffect(() => {
    if (state.upstreamTip !== cachedUpstreamTipRef.current) {
      cachedUpstreamTipRef.current = null;
      setAiSummary(null);
    }
  }, [state.upstreamTip]);

  useEffect(() => {
    if (!open || environmentId === null) return;
    const upstreamTip = state.upstreamTip;
    if (upstreamTip !== undefined && cachedUpstreamTipRef.current === upstreamTip) {
      return;
    }

    let cancelled = false;
    setSummaryLoading(true);
    void (async () => {
      const result = await summarize({
        environmentId,
        input: {
          commitSummary: state.commitSummary ?? "",
          behindCount: state.behindCount,
        },
      });
      if (cancelled) return;
      setSummaryLoading(false);
      if (result._tag === "Success") {
        if (upstreamTip !== undefined) {
          cachedUpstreamTipRef.current = upstreamTip;
        }
        setAiSummary(result.value.summary);
        return;
      }
      console.error(
        "Failed to summarize upstream fork update; showing raw git output only.",
        squashAtomCommandFailure(result),
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [environmentId, open, state.behindCount, state.commitSummary, state.upstreamTip, summarize]);

  const commitSummary = state.commitSummary?.trim();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Preview upstream changes"
            className="mr-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100"
            onClick={(event) => event.stopPropagation()}
          />
        }
      >
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        className="w-80 max-w-[min(20rem,var(--available-width))]"
        viewportClassName="py-3"
      >
        <div className="flex flex-col gap-3 text-xs">
          <div>
            <p className="font-semibold text-foreground">
              {getForkUpdateBehindPopoverTitle(state)}
            </p>
            <p className="mt-1 text-muted-foreground">
              {getForkUpdateBehindPopoverSubtitle(state, upstreamBranch)}
            </p>
          </div>
          <div>
            <p className="mb-1 font-medium text-foreground">Changelog</p>
            {summaryLoading ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <LoaderIcon className="size-3.5 animate-spin" />
                <span>Generating changelog…</span>
              </div>
            ) : aiSummary ? (
              <ul className="flex list-none flex-col gap-1 text-foreground/90">
                {aiSummary
                  .split("\n")
                  .map((line) => line.replace(/^[-*•]\s+/, "").trim())
                  .filter((line) => line.length > 0)
                  .map((line) => (
                    <li key={line} className="flex gap-1.5 leading-snug">
                      <span className="shrink-0 text-muted-foreground">•</span>
                      <span>{line}</span>
                    </li>
                  ))}
              </ul>
            ) : environmentId === null ? (
              <p className="text-muted-foreground">
                Connect an environment to generate a changelog.
              </p>
            ) : (
              <p className="text-muted-foreground">Changelog unavailable.</p>
            )}
          </div>
          {commitSummary ? (
            <details className="group">
              <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                Raw commits
              </summary>
              <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2 font-mono text-[10px] leading-relaxed text-foreground/90">
                {commitSummary}
              </pre>
            </details>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function SidebarForkUpdatePill() {
  const state = useForkUpdateState();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const forkUpdateRepoRoot = useClientSettings((settings) => settings.forkUpdateRepoRoot);
  const forkUpdateUpstreamBranch = useClientSettings(
    (settings) => settings.forkUpdateUpstreamBranch,
  );
  const handleNewThread = useNewThreadHandler();
  const summarize = useAtomCommand(summarizeMergeConflicts, { reportFailure: false });
  const [dismissed, setDismissed] = useState(false);
  const previousStatusRef = useRef<ForkUpdateStatus | null>(null);
  const includesMergePhaseRef = useRef(false);

  const status = state?.status ?? null;
  const visible = isElectron && status !== null && VISIBLE_STATUSES.has(status) && !dismissed;
  const inProgress = isForkUpdateInProgress(status);
  const mergeFixable = isForkUpdateMergeFixable(state);
  const classicMergeConflict = isForkUpdateClassicMergeConflict(state);
  const tone = status === null ? "primary" : getForkUpdatePillTone(status, classicMergeConflict);
  const relevantProject = useMemo(() => {
    const serverCwd = environmentId === null ? undefined : serverConfigs.get(environmentId)?.cwd;
    // Prefer the updater's resolved checkout root (covers env override + embedded
    // root). Fall back to the client setting / server cwd for older desktop builds.
    return resolveForkUpdateMergeFixProject({
      projects,
      environmentId,
      serverCwd,
      forkUpdateRepoRoot: state?.repoRoot ?? forkUpdateRepoRoot,
    });
  }, [environmentId, forkUpdateRepoRoot, projects, serverConfigs, state?.repoRoot]);
  const mergeFixUnavailableReason = getForkUpdateMergeFixUnavailableReason({
    environmentId,
    project: relevantProject,
  });

  const promptFinalize = useCallback(() => {
    const bridge = window.desktopBridge;
    if (!bridge) return;
    if (!window.confirm(FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE)) return;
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
        ...getForkUpdateBuildCompleteToast(),
      });
      return;
    }

    if (status !== "error") return;

    // Settings → Rebuild settles the IPC call and toasts terminal failures there.
    // Skip a duplicate toast for rebuild-only failures (no merge phase). Still
    // toast finalize failures (awaiting-close → error) and merge-path errors.
    if (!includesMergePhaseRef.current && previousStatus !== "awaiting-close") {
      return;
    }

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
            title: `Merge conflicts with ${resolveForkUpdateUpstreamRef(forkUpdateUpstreamBranch)}`,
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
  }, [environmentId, forkUpdateUpstreamBranch, state, status, summarize]);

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
    if (relevantProject === null || state === null) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not open merge-fix task",
          description:
            mergeFixUnavailableReason ??
            "The local T3 Code project for this checkout is unavailable.",
        }),
      );
      return;
    }
    void handleNewThread(scopeProjectRef(relevantProject.environmentId, relevantProject.id), {
      forceNew: true,
      prompt: buildForkMergeConflictTaskPrompt(state, forkUpdateUpstreamBranch),
    }).catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not open merge-fix task",
          description: unexpectedErrorMessage(error),
        }),
      );
    });
  }, [
    forkUpdateUpstreamBranch,
    handleNewThread,
    mergeFixUnavailableReason,
    relevantProject,
    state,
  ]);

  if (!visible || state === null || status === null) return null;

  const label = getForkUpdatePillLabel(state);
  const tooltip = getForkUpdatePillTooltip(state);
  const progress = getForkUpdateProgress(status, state.stageLabel, includesMergePhaseRef.current);

  return (
    <div
      className={`group/fork-update relative flex w-full items-center rounded-lg text-xs font-medium ${
        FORK_UPDATE_PILL_STYLES[tone]
      } ${mergeFixable ? "flex-col py-1" : inProgress ? "min-h-8" : "h-7"}${inProgress ? " cursor-wait" : ""}`}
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
        className={`relative flex w-full items-center ${mergeFixable ? "h-7" : inProgress ? "min-h-8" : "h-full"}`}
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
          <>
            {status === "behind" ? (
              <ForkUpdateBehindPreviewPopover
                state={state}
                environmentId={environmentId}
                upstreamBranch={forkUpdateUpstreamBranch}
              />
            ) : null}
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
          </>
        )}
      </div>
      {mergeFixable ? (
        <button
          type="button"
          className="relative mx-1 mt-1 h-7 w-[calc(100%-0.5rem)] rounded-md bg-blue-600 px-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={relevantProject === null}
          onClick={handleStartMergeConflictTask}
          title={mergeFixUnavailableReason ?? "Open a new draft with the merge-fix task prefilled"}
        >
          Start task to fix merge
        </button>
      ) : null}
    </div>
  );
}
