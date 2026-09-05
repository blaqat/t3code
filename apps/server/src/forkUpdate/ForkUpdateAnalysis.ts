import type {
  ForkFeature,
  ForkFeatureId,
  ForkFeatureInventoryEntry,
  ForkFeatureManifest,
  ForkManifestDrift,
  ForkManifestDriftEntry,
  ForkUpdateCollision,
  ForkUpdateCollisionDecision,
  ForkUpdateReplayStep,
  GitCommitSha,
} from "@t3tools/contracts";

/**
 * Everything the updater needs to decide is a pure function of a manifest and
 * a handful of git readings. Keeping it here — rather than inside the service
 * that shells out to git — is what makes the interesting cases (drift,
 * collisions, replay ordering) testable without a repository.
 */

export interface ForkCommit {
  readonly sha: GitCommitSha;
  readonly subject: string;
  readonly paths: ReadonlyArray<string>;
}

export interface ForkUpdateGitReading {
  /** Upstream commit the fork was last rebuilt from. */
  readonly baselineCommit: GitCommitSha;
  /** Tip of the upstream branch this update targets. */
  readonly upstreamCommit: GitCommitSha;
  /** True when `baselineCommit` is still reachable from the fork's HEAD. */
  readonly baselineIsAncestorOfHead: boolean;
  /** Fork-only commits, oldest first, with the paths each one touched. */
  readonly forkCommits: ReadonlyArray<ForkCommit>;
  /** Upstream-only commits since the baseline, oldest first. */
  readonly upstreamCommits: ReadonlyArray<ForkCommit>;
  /** Repo-relative patch paths that exist on disk. */
  readonly existingPatchPaths: ReadonlyArray<string>;
}

/**
 * Path ownership is prefix-based. A claim of `apps/server/src/orchestration-v2`
 * owns everything beneath it; a claim naming a file owns exactly that file.
 * Matching on the segment boundary keeps `apps/web` from swallowing
 * `apps/webhooks`.
 */
export function pathMatchesClaim(path: string, claim: string): boolean {
  const normalizedClaim = claim.endsWith("/") ? claim.slice(0, -1) : claim;
  return path === normalizedClaim || path.startsWith(`${normalizedClaim}/`);
}

function longestClaimLength(feature: ForkFeature, path: string): number {
  let longest = -1;
  for (const claim of feature.paths) {
    if (pathMatchesClaim(path, claim) && claim.length > longest) longest = claim.length;
  }
  return longest;
}

/**
 * Resolves a path to its owning features by longest matching claim. Specificity
 * wins so a narrow feature can carve itself out of a broad one — `apps/server/src`
 * can belong to the engine while `apps/server/src/forkUpdate` belongs to the
 * updater. Only an exact tie is ambiguous, and that is reported as drift.
 */
export function resolveOwners(
  features: ReadonlyArray<ForkFeature>,
  path: string,
): ReadonlyArray<ForkFeature> {
  let bestLength = -1;
  let owners: Array<ForkFeature> = [];
  for (const feature of features) {
    const length = longestClaimLength(feature, path);
    if (length < 0 || length < bestLength) continue;
    if (length > bestLength) {
      bestLength = length;
      owners = [feature];
    } else {
      owners.push(feature);
    }
  }
  return owners;
}

export function featureOwnsPath(
  features: ReadonlyArray<ForkFeature>,
  feature: ForkFeature,
  path: string,
): boolean {
  return resolveOwners(features, path).some((owner) => owner.id === feature.id);
}

function commitsForFeature(
  manifest: ForkFeatureManifest,
  feature: ForkFeature,
  forkCommits: ReadonlyArray<ForkCommit>,
): ReadonlyArray<ForkCommit> {
  if (feature.source.type === "commits") {
    const declared = new Set<string>(feature.source.commits.map((commit) => commit.sha));
    return forkCommits.filter((commit) => declared.has(commit.sha));
  }
  if (feature.source.type === "patch") {
    return [];
  }
  // Commits pinned by another feature belong to that feature even when they
  // touch this one's paths; that is the point of pinning.
  const pinnedElsewhere = new Set<string>(
    manifest.features.flatMap((candidate) =>
      candidate.id !== feature.id && candidate.source.type === "commits"
        ? candidate.source.commits.map((commit) => commit.sha)
        : [],
    ),
  );
  return forkCommits.filter(
    (commit) =>
      !pinnedElsewhere.has(commit.sha) &&
      commit.paths.some((path) => featureOwnsPath(manifest.features, feature, path)),
  );
}

/** Only stable features are replayed; the rest exist for drift accounting. */
export function isRetained(feature: ForkFeature): boolean {
  return feature.stability === "stable";
}

/**
 * Orders features so dependencies replay first. Returns `undefined` when the
 * graph has a cycle, which the drift report turns into a blocking entry.
 */
export function topologicallyOrderFeatures(
  features: ReadonlyArray<ForkFeature>,
): ReadonlyArray<ForkFeature> | undefined {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const ordered: Array<ForkFeature> = [];
  const settled = new Set<ForkFeatureId>();
  const visiting = new Set<ForkFeatureId>();

  const visit = (feature: ForkFeature): boolean => {
    if (settled.has(feature.id)) return true;
    if (visiting.has(feature.id)) return false;
    visiting.add(feature.id);
    for (const dependencyId of feature.dependsOn) {
      const dependency = byId.get(dependencyId);
      // Unknown dependencies are reported as drift, not treated as cycles.
      if (dependency !== undefined && !visit(dependency)) return false;
    }
    visiting.delete(feature.id);
    settled.add(feature.id);
    ordered.push(feature);
    return true;
  };

  for (const feature of features) {
    if (!visit(feature)) return undefined;
  }
  return ordered;
}

/**
 * Compares the checked-in manifest against what git actually contains. The
 * updater refuses to replay while any blocking entry stands, because replaying
 * an inaccurate manifest silently drops fork features.
 */
export function detectManifestDrift(
  manifest: ForkFeatureManifest,
  reading: ForkUpdateGitReading,
): ForkManifestDrift {
  const entries: Array<ForkManifestDriftEntry> = [];
  const featureIds = new Set(manifest.features.map((feature) => feature.id));

  if (!reading.baselineIsAncestorOfHead) {
    entries.push({
      type: "stale_baseline",
      baselineCommit: manifest.baseline.upstreamCommit,
      detail:
        "The manifest baseline is not an ancestor of HEAD, so fork-only commits cannot be derived.",
    });
  }

  for (const feature of manifest.features) {
    for (const dependencyId of feature.dependsOn) {
      if (!featureIds.has(dependencyId)) {
        entries.push({ type: "unknown_dependency", featureId: feature.id, dependsOn: dependencyId });
      }
    }
    if (feature.source.type === "patch" && !reading.existingPatchPaths.includes(feature.source.path)) {
      entries.push({ type: "missing_patch", featureId: feature.id, path: feature.source.path });
    }
    if (feature.source.type === "commits") {
      const present = new Set(reading.forkCommits.map((commit) => commit.sha));
      for (const declared of feature.source.commits) {
        if (!present.has(declared.sha)) {
          entries.push({ type: "missing_commit", featureId: feature.id, sha: declared.sha });
        }
      }
    }
    if (isRetained(feature) && commitsForFeature(manifest, feature, reading.forkCommits).length === 0) {
      // A patch-sourced feature legitimately has no commits of its own.
      if (feature.source.type !== "patch") {
        entries.push({ type: "empty_feature", featureId: feature.id });
      }
    }
  }

  if (topologicallyOrderFeatures(manifest.features) === undefined) {
    entries.push({
      type: "dependency_cycle",
      featureIds: manifest.features.map((feature) => feature.id),
    });
  }

  const changedPaths = new Set<string>();
  for (const commit of reading.forkCommits) {
    for (const path of commit.paths) changedPaths.add(path);
  }
  const pinnedShas = new Set<string>(
    manifest.features.flatMap((feature) =>
      feature.source.type === "commits" ? feature.source.commits.map((commit) => commit.sha) : [],
    ),
  );

  for (const path of [...changedPaths].sort()) {
    const owners = resolveOwners(manifest.features, path);
    if (owners.length === 0) {
      entries.push({ type: "unowned_path", path });
      continue;
    }
    // Claims of equal specificity make replay order ambiguous unless one of
    // the owners pins explicit commits, which disambiguates by construction.
    if (owners.length > 1 && !owners.some((owner) => owner.source.type === "commits")) {
      entries.push({
        type: "path_owned_twice",
        path,
        featureIds: owners.map((owner) => owner.id),
      });
    }
  }

  for (const commit of reading.forkCommits) {
    const claimed =
      pinnedShas.has(commit.sha) ||
      commit.paths.some((path) => resolveOwners(manifest.features, path).length > 0);
    if (!claimed) {
      entries.push({
        type: "undeclared_commit",
        sha: commit.sha,
        subject: commit.subject.length === 0 ? commit.sha : commit.subject,
        paths: commit.paths,
      });
    }
  }

  return { entries, replayable: entries.length === 0 };
}

export function buildFeatureInventory(
  manifest: ForkFeatureManifest,
  reading: ForkUpdateGitReading,
): ReadonlyArray<ForkFeatureInventoryEntry> {
  return manifest.features.map((feature) => ({
    featureId: feature.id,
    title: feature.title,
    stability: feature.stability,
    retained: isRetained(feature),
    commitCount: commitsForFeature(manifest, feature, reading.forkCommits).length,
    paths: feature.paths,
  }));
}

/**
 * Finds the retained features upstream has moved under. `analogous` fires when
 * upstream's own commit subjects name the feature — a sign the fork copy may be
 * redundant. `overlapping` fires on shared paths alone, which is the ordinary
 * "this will probably conflict" case.
 */
export function detectUpstreamCollisions(
  manifest: ForkFeatureManifest,
  reading: ForkUpdateGitReading,
): ReadonlyArray<ForkUpdateCollision> {
  const collisions: Array<ForkUpdateCollision> = [];

  for (const feature of manifest.features) {
    if (!isRetained(feature)) continue;
    const featurePaths = new Set(
      commitsForFeature(manifest, feature, reading.forkCommits).flatMap((commit) =>
        commit.paths.filter((path) => featureOwnsPath(manifest.features, feature, path)),
      ),
    );
    if (featurePaths.size === 0) continue;

    const touching = reading.upstreamCommits.filter((commit) =>
      commit.paths.some((path) => featurePaths.has(path)),
    );
    if (touching.length === 0) continue;

    const sharedPaths = [
      ...new Set(touching.flatMap((commit) => commit.paths.filter((path) => featurePaths.has(path)))),
    ].sort();
    const analogous = touching.some((commit) => commitMentionsFeature(commit.subject, feature));

    collisions.push({
      featureId: feature.id,
      kind: analogous ? "analogous" : "overlapping",
      paths: sharedPaths,
      upstreamCommits: touching.map((commit) => ({
        sha: commit.sha,
        subject: commit.subject.length === 0 ? commit.sha : commit.subject,
      })),
      detail: analogous
        ? `Upstream shipped its own take on "${feature.title}". Replaying the fork version may duplicate it.`
        : `Upstream changed ${sharedPaths.length} file${sharedPaths.length === 1 ? "" : "s"} that "${feature.title}" also changes.`,
    });
  }

  return collisions;
}

/**
 * Matches an upstream subject against the feature's own vocabulary. Deliberately
 * conservative: a false `analogous` only changes the wording of a question the
 * user is asked anyway, but a false negative is silent.
 */
function commitMentionsFeature(subject: string, feature: ForkFeature): boolean {
  const haystack = subject.toLowerCase();
  const terms = [
    feature.id.replaceAll("-", " "),
    ...feature.title.toLowerCase().split(/\s+/).filter((word) => word.length >= 5),
  ];
  return terms.some((term) => term.length >= 5 && haystack.includes(term));
}

/**
 * Turns retained features into ordered, independently retryable replay steps.
 * Every step is one git operation so a conflict names exactly one commit or
 * patch, and dropping a step never invalidates the ones already applied.
 */
export function planReplaySteps(
  manifest: ForkFeatureManifest,
  reading: ForkUpdateGitReading,
  decisions: ReadonlyArray<ForkUpdateCollisionDecision>,
): ReadonlyArray<ForkUpdateReplayStep> {
  const ordered = topologicallyOrderFeatures(manifest.features) ?? manifest.features;
  const droppedFeatureIds = new Set(
    decisions.filter((decision) => decision.resolution === "drop").map((decision) => decision.featureId),
  );

  const steps: Array<ForkUpdateReplayStep> = [];
  for (const feature of ordered) {
    if (!isRetained(feature) || droppedFeatureIds.has(feature.id)) continue;

    if (feature.source.type === "patch") {
      steps.push({
        ordinal: steps.length + 1,
        featureId: feature.id,
        operation: { type: "apply_patch", path: feature.source.path },
        label: `${feature.title}: apply ${feature.source.path}`,
        status: "pending",
        conflictedPaths: [],
        detail: null,
      });
      continue;
    }

    for (const commit of commitsForFeature(manifest, feature, reading.forkCommits)) {
      steps.push({
        ordinal: steps.length + 1,
        featureId: feature.id,
        operation: { type: "cherry_pick", sha: commit.sha },
        label: commit.subject.length === 0 ? commit.sha.slice(0, 12) : commit.subject,
        status: "pending",
        conflictedPaths: [],
        detail: null,
      });
    }
  }
  return steps;
}

/** Collisions the user still has to answer before replay can be planned. */
export function unresolvedCollisions(
  collisions: ReadonlyArray<ForkUpdateCollision>,
  decisions: ReadonlyArray<ForkUpdateCollisionDecision>,
): ReadonlyArray<ForkUpdateCollision> {
  const answered = new Set(decisions.map((decision) => decision.featureId));
  return collisions.filter((collision) => !answered.has(collision.featureId));
}

/**
 * Parsers for the git output the service feeds back in. They live beside the
 * analysis so a format change is caught by the same tests.
 */

/** Parses `git log --format=%H%x00%s --name-only -z`-style records. */
export function parseCommitRecords(stdout: string): ReadonlyArray<ForkCommit> {
  const commits: Array<ForkCommit> = [];
  for (const record of stdout.split("\u0001")) {
    const trimmed = record.replace(/^\n+/, "");
    if (trimmed.length === 0) continue;
    const [header, ...pathLines] = trimmed.split("\n");
    if (header === undefined) continue;
    const separator = header.indexOf("\u0000");
    if (separator === -1) continue;
    const sha = header.slice(0, separator);
    if (!/^[0-9a-f]{40}$/.test(sha)) continue;
    commits.push({
      sha: sha as GitCommitSha,
      subject: header.slice(separator + 1),
      paths: pathLines.map((line) => line.trim()).filter((line) => line.length > 0),
    });
  }
  return commits;
}

/** Paths git reports as conflicted, from `git diff --name-only --diff-filter=U`. */
export function parseConflictedPaths(stdout: string): ReadonlyArray<string> {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
