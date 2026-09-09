import {
  ForkFeatureId,
  type ForkFeature,
  type ForkFeatureInventoryEntry,
  type ForkFeatureManifest,
  type ForkManifestDrift,
  type ForkManifestDriftEntry,
  type ForkUpdateCollision,
  type ForkUpdateCollisionDecision,
  type ForkUpdateCollisionResolution,
  type ForkUpdateReplayStep,
  type GitCommitSha,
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

/**
 * Whole-tree claims (`apps/web/src`, `packages/contracts/src`, `docs`) are
 * coverage buckets, not product features. A file claim or a feature directory
 * (`apps/server/src/forkUpdate`) is specific enough to replay and ask about.
 */
export function isBroadOwnershipClaim(claim: string): boolean {
  const normalized = claim.endsWith("/") ? claim.slice(0, -1) : claim;
  const parts = normalized.split("/").filter((part) => part.length > 0);
  const last = parts.at(-1);
  if (last === undefined || last.includes(".")) return false;
  const root = parts[0];
  if (
    parts.length === 1 &&
    (root === "docs" ||
      root === "patches" ||
      root === "audits" ||
      root === ".github" ||
      root === "scripts")
  ) {
    return true;
  }
  return (root === "apps" || root === "packages" || root === "infra") && parts.length <= 3;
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
        entries.push({
          type: "unknown_dependency",
          featureId: feature.id,
          dependsOn: dependencyId,
        });
      }
    }
    if (
      feature.source.type === "patch" &&
      !reading.existingPatchPaths.includes(feature.source.path)
    ) {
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
    if (
      isRetained(feature) &&
      commitsForFeature(manifest, feature, reading.forkCommits).length === 0
    ) {
      // A patch-sourced feature legitimately has no commits of its own.
      if (feature.source.type !== "patch") {
        entries.push({ type: "empty_feature", featureId: feature.id });
      }
    }
    if (isRetained(feature)) {
      const broadClaim = feature.paths.find((claim) => isBroadOwnershipClaim(claim));
      if (broadClaim !== undefined) {
        entries.push({ type: "broad_stable_claim", featureId: feature.id, path: broadClaim });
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
 * Finds the retained product features upstream has moved under. Coverage
 * buckets are skipped. `analogous` fires when upstream's own commit subjects
 * name the feature — a sign the fork copy may be redundant. `overlapping`
 * fires on shared paths alone, which is the ordinary "this will probably
 * conflict" case.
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
      ...new Set(
        touching.flatMap((commit) => commit.paths.filter((path) => featurePaths.has(path))),
      ),
    ].sort();
    const analogous = touching.some((commit) => commitMentionsFeature(commit.subject, feature));
    const overlap = analogous
      ? `Upstream shipped its own take on "${feature.title}". Replaying the fork version may duplicate it.`
      : `Upstream changed ${sharedPaths.length} file${sharedPaths.length === 1 ? "" : "s"} that "${feature.title}" also changes.`;

    collisions.push({
      featureId: feature.id,
      kind: analogous ? "analogous" : "overlapping",
      paths: sharedPaths,
      upstreamCommits: touching.map((commit) => ({
        sha: commit.sha,
        subject: commit.subject.length === 0 ? commit.sha : commit.subject,
      })),
      detail: `${feature.summary}\n${overlap}`,
    });
  }

  return collisions;
}

const FEATURE_ID_STOP_WORDS = new Set([
  "all",
  "and",
  "for",
  "from",
  "into",
  "onto",
  "own",
  "per",
  "the",
  "this",
  "that",
  "v2",
  "with",
]);

/**
 * Matches an upstream subject against the feature as a whole. A single generic
 * title word ("provider", "contracts", "orchestration") is not enough — that
 * is how every incoming commit used to look like "upstream shipped its own
 * take". The feature id, the full title, or two id tokens must appear.
 */
export function commitMentionsFeature(subject: string, feature: ForkFeature): boolean {
  const haystack = subject.toLowerCase();
  const title = feature.title.toLowerCase();
  const spacedId = feature.id.replaceAll("-", " ").toLowerCase();
  const hyphenId = feature.id.toLowerCase();
  if (haystack.includes(title) || haystack.includes(spacedId) || haystack.includes(hyphenId)) {
    return true;
  }
  const tokens = feature.id
    .toLowerCase()
    .split("-")
    .filter((token) => token.length >= 4 && !FEATURE_ID_STOP_WORDS.has(token));
  if (tokens.length === 0) return false;
  if (tokens.length === 1) return tokens[0] !== undefined && haystack.includes(tokens[0]);
  return tokens.filter((token) => haystack.includes(token)).length >= 2;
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
    decisions
      .filter((decision) => decision.resolution === "drop")
      .map((decision) => decision.featureId),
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

export const FORK_UPDATE_COLLISION_QUESTION_PREFIX = "fork-update:";

export function forkUpdateCollisionQuestionId(featureId: string): string {
  return `${FORK_UPDATE_COLLISION_QUESTION_PREFIX}${featureId}`;
}

export function parseForkUpdateCollisionQuestionId(questionId: string): string | null {
  if (!questionId.startsWith(FORK_UPDATE_COLLISION_QUESTION_PREFIX)) return null;
  const featureId = questionId.slice(FORK_UPDATE_COLLISION_QUESTION_PREFIX.length).trim();
  return featureId.length > 0 ? featureId : null;
}

const COLLISION_RESOLUTIONS = new Set<ForkUpdateCollisionResolution>(["replay", "drop", "assist"]);

export function parseForkUpdateCollisionResolution(
  value: unknown,
): ForkUpdateCollisionResolution | null {
  if (typeof value === "string") {
    const trimmed = value.trim().toLowerCase();
    return COLLISION_RESOLUTIONS.has(trimmed as ForkUpdateCollisionResolution)
      ? (trimmed as ForkUpdateCollisionResolution)
      : null;
  }
  if (value !== null && typeof value === "object") {
    if ("answers" in value) {
      const answers = (value as { readonly answers: unknown }).answers;
      if (Array.isArray(answers)) return parseForkUpdateCollisionResolution(answers[0]);
      return parseForkUpdateCollisionResolution(answers);
    }
    if ("value" in value) {
      return parseForkUpdateCollisionResolution((value as { readonly value: unknown }).value);
    }
  }
  return null;
}

/**
 * Maps a structured question request (one question per collision) into
 * updater decisions. Only `fork-update:<featureId>` keys are accepted so a
 * normal thread question cannot accidentally drive replay.
 */
export function decisionsFromUserInputAnswers(
  answers: Readonly<Record<string, unknown>>,
): ReadonlyArray<ForkUpdateCollisionDecision> {
  const decisions: Array<ForkUpdateCollisionDecision> = [];
  for (const [questionId, value] of Object.entries(answers)) {
    const featureId = parseForkUpdateCollisionQuestionId(questionId);
    const resolution = parseForkUpdateCollisionResolution(value);
    if (featureId === null || resolution === null) continue;
    decisions.push({ featureId: ForkFeatureId.make(featureId), resolution });
  }
  return decisions;
}

export interface ForkUpdateCollisionQuestion {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: ReadonlyArray<{
    readonly label: string;
    readonly description: string;
    readonly value: ForkUpdateCollisionResolution;
  }>;
}

const COLLISION_QUESTION_OPTIONS: ForkUpdateCollisionQuestion["options"] = [
  {
    label: "Replay",
    description: "Keep the fork version of this feature.",
    value: "replay",
  },
  {
    label: "Drop",
    description: "Accept upstream's version and skip the fork copy.",
    value: "drop",
  },
  {
    label: "Assist",
    description: "Replay it and help resolve conflicts in the scratch worktree.",
    value: "assist",
  },
];

export function buildForkUpdateCollisionQuestions(
  collisions: ReadonlyArray<ForkUpdateCollision>,
): ReadonlyArray<ForkUpdateCollisionQuestion> {
  return collisions.map((collision) => {
    const paths =
      collision.paths.length === 0
        ? null
        : collision.paths.length <= 8
          ? collision.paths.join(", ")
          : `${collision.paths.slice(0, 8).join(", ")}, +${collision.paths.length - 8} more`;
    const commits = collision.upstreamCommits
      .slice(0, 5)
      .map((commit) => `${commit.sha.slice(0, 12)} ${commit.subject}`)
      .join("; ");
    return {
      id: forkUpdateCollisionQuestionId(collision.featureId),
      header: collision.featureId,
      question: [
        collision.detail,
        paths === null ? null : `Paths: ${paths}`,
        `Upstream: ${commits}`,
      ]
        .filter((line) => line !== null && line.length > 0)
        .join("\n"),
      options: COLLISION_QUESTION_OPTIONS,
    };
  });
}

/**
 * First message in the update thread. Collisions are asked here as
 * structured questions — one per feature — so Settings is not a gate.
 */
export function buildForkUpdateThreadPrompt(input: {
  readonly repoRoot: string;
  readonly remote: string;
  readonly branch: string;
  readonly incomingCommitCount: number;
  readonly collisions: ReadonlyArray<ForkUpdateCollision>;
}): string {
  const incoming =
    input.incomingCommitCount === 0
      ? "No incoming upstream commits are recorded yet."
      : `${input.incomingCommitCount} incoming upstream commit${input.incomingCommitCount === 1 ? "" : "s"} on ${input.remote}/${input.branch}.`;
  const pending = input.collisions;
  if (pending.length === 0) {
    return [
      `This thread is the T3 Code fork update for \`${input.repoRoot}\`.`,
      incoming,
      "No retained product features overlap those commits. The server is replaying this fork in a scratch worktree. Do not change the live checkout.",
      "Wait here. When the user is ready to install the replayed result, finish and offer a rebuild.",
    ].join("\n\n");
  }

  const questions = buildForkUpdateCollisionQuestions(pending);
  const listed = questions.map((question, index) => {
    const options = question.options
      .map((option) => `${option.label} (value ${option.value}) — ${option.description}`)
      .join("\n");
    return [
      `${index + 1}. id \`${question.id}\``,
      `header: ${question.header}`,
      question.question,
      options,
    ].join("\n");
  });

  return [
    `This thread is the T3 Code fork update for \`${input.repoRoot}\`.`,
    incoming,
    `${pending.length} retained product feature${pending.length === 1 ? "" : "s"} overlap incoming upstream changes.`,
    "Your first action must be a structured question request using your native question tool (AskUserQuestion, requestUserInput, or equivalent). Put every collision below in that one request so the app shows them as individual questions. Ask only about these product features — not whole-tree coverage buckets. Do not write a recommendation list instead of asking.",
    "Use these exact question ids and option values:",
    listed.join("\n\n"),
    "Answering here records the decision and unblocks replay. Do not send the user to Settings. Do not edit the live checkout.",
  ].join("\n\n");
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
