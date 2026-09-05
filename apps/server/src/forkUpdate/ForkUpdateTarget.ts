import type { ProjectId } from "@t3tools/contracts";

/**
 * Settings "Check for updates" is not bound to the open thread. The packaged
 * desktop server's cwd is the user's home, so a cwd-to-project match usually
 * fails and a "first project" fallback would inventory an unrelated checkout
 * (often the oldest one). The updater only makes sense for a checkout that
 * actually has `fork-features.json`.
 */

export interface ForkUpdateTargetCandidate {
  readonly projectId: ProjectId;
  readonly repoRoot: string;
  readonly hasManifest: boolean;
}

export function pickForkUpdateTarget(input: {
  readonly preferred: ForkUpdateTargetCandidate;
  readonly candidates: ReadonlyArray<ForkUpdateTargetCandidate>;
}): ForkUpdateTargetCandidate | "ambiguous" {
  if (input.preferred.hasManifest) return input.preferred;

  const withManifest = input.candidates.filter((candidate) => candidate.hasManifest);
  if (withManifest.length === 1) return withManifest[0]!;
  if (withManifest.length > 1) return "ambiguous";
  return input.preferred;
}
