import type { ForkUpdateState, ForkUpdateStatus } from "@t3tools/contracts";

export type ForkUpdatePillTone = "primary" | "success" | "error";

const MERGE_STAGE_PREFIXES = ["Fetching upstream", "Merging upstream/main"] as const;

export function isForkUpdateInProgress(status: ForkUpdateStatus | null | undefined): boolean {
  return status === "merging" || status === "building";
}

export function getForkUpdatePillTone(
  status: ForkUpdateStatus,
  mergeConflict: boolean,
): ForkUpdatePillTone {
  if (mergeConflict || status === "error") return "error";
  if (status === "awaiting-close") return "success";
  return "primary";
}

export interface ForkUpdateProgress {
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
}

export function getForkUpdateProgress(
  status: ForkUpdateStatus,
  stageLabel: string | undefined,
  includesMergePhase: boolean,
): ForkUpdateProgress | null {
  if (status !== "merging" && status !== "building") return null;

  const stepLabel =
    stageLabel ?? (status === "merging" ? "Merging upstream" : "Building desktop app");

  if (!includesMergePhase && status === "building") {
    return { currentStep: 1, totalSteps: 1, stepLabel };
  }

  const totalSteps = 3;
  if (status === "building") {
    return { currentStep: 3, totalSteps, stepLabel };
  }

  const mergeIndex = MERGE_STAGE_PREFIXES.findIndex((prefix) => stepLabel.startsWith(prefix));
  const currentStep = mergeIndex >= 0 ? mergeIndex + 1 : 1;
  return { currentStep, totalSteps, stepLabel };
}

export function getForkUpdatePillLabel(state: ForkUpdateState): string {
  switch (state.status) {
    case "behind":
      return `Update available${state.behindCount > 0 ? ` (${state.behindCount})` : ""}`;
    case "awaiting-close":
      return "Click to install & restart";
    case "error":
      return "Update failed";
    default:
      return state.stageLabel ?? (state.status === "merging" ? "Merging…" : "Building…");
  }
}

export function getForkUpdatePillTooltip(state: ForkUpdateState): string {
  switch (state.status) {
    case "behind":
      return `Merge ${state.behindCount} upstream commit${state.behindCount === 1 ? "" : "s"} into ${state.branch} and build an update`;
    case "awaiting-close":
      return "Install the built update to /Applications/T3Code.app and close T3 Code";
    case "error":
      return "The fork update failed. Click to retry.";
    default:
      return getForkUpdatePillLabel(state);
  }
}

export function getForkUpdateRebuildButtonLabel(state: ForkUpdateState | null): string {
  if (!state || !isForkUpdateInProgress(state.status)) return "Rebuild";
  return state.stageLabel ?? (state.status === "merging" ? "Merging…" : "Building…");
}

export function formatForkUpdateProgressCaption(progress: ForkUpdateProgress): string {
  return `Step ${progress.currentStep} of ${progress.totalSteps}`;
}
