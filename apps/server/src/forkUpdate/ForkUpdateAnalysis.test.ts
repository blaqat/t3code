import { assert, describe, it } from "@effect/vitest";
import { ForkFeatureId, type ForkFeature, type ForkFeatureManifest } from "@t3tools/contracts";

import {
  buildFeatureInventory,
  buildForkUpdateCollisionQuestions,
  buildForkUpdateThreadPrompt,
  commitMentionsFeature,
  decisionsFromUserInputAnswers,
  detectManifestDrift,
  detectUpstreamCollisions,
  isBroadOwnershipClaim,
  parseCommitRecords,
  pathMatchesClaim,
  planReplaySteps,
  resolveOwners,
  topologicallyOrderFeatures,
  unresolvedCollisions,
  type ForkCommit,
  type ForkUpdateGitReading,
} from "./ForkUpdateAnalysis.ts";

const sha = (n: number) => `${n.toString().padStart(40, "0")}` as ForkCommit["sha"];

const feature = (
  id: string,
  paths: ReadonlyArray<string>,
  extras: Partial<ForkFeature> = {},
): ForkFeature => ({
  id: ForkFeatureId.make(id),
  title: id.replaceAll("-", " "),
  summary: `${id} feature`,
  stability: "stable",
  paths,
  source: { type: "derived" },
  dependsOn: [],
  ...extras,
});

const manifestOf = (features: ReadonlyArray<ForkFeature>): ForkFeatureManifest => ({
  version: 1,
  upstream: { remote: "upstream", branch: "main" },
  baseline: {
    upstreamCommit: sha(1),
    recordedAt: "2026-01-01T00:00:00.000Z",
  },
  features,
});

const commit = (n: number, subject: string, paths: ReadonlyArray<string>): ForkCommit => ({
  sha: sha(n),
  subject,
  paths,
});

const reading = (
  forkCommits: ReadonlyArray<ForkCommit>,
  extras: Partial<ForkUpdateGitReading> = {},
): ForkUpdateGitReading => ({
  baselineCommit: sha(1),
  upstreamCommit: sha(2),
  baselineIsAncestorOfHead: true,
  forkCommits,
  upstreamCommits: [],
  existingPatchPaths: [],
  ...extras,
});

describe("path ownership", () => {
  it("matches on the segment boundary", () => {
    assert.isTrue(pathMatchesClaim("apps/web/src/App.tsx", "apps/web"));
    assert.isFalse(pathMatchesClaim("apps/webhooks/index.ts", "apps/web"));
  });

  it("gives the longest claim the path", () => {
    const engine = feature("engine", ["apps/server/src"]);
    const updater = feature("updater", ["apps/server/src/forkUpdate"]);
    const owners = resolveOwners([engine, updater], "apps/server/src/forkUpdate/ForkUpdateGit.ts");
    assert.deepEqual(
      owners.map((owner) => owner.id),
      [updater.id],
    );
  });

  it("keeps every feature that ties on the longest claim", () => {
    const highlighting = feature("syntax-highlighting-themes", [
      "apps/web/src/components/ChatMarkdown.tsx",
    ]);
    const tables = feature("sortable-table-columns", ["apps/web/src/components/ChatMarkdown.tsx"]);
    const owners = resolveOwners(
      [highlighting, tables],
      "apps/web/src/components/ChatMarkdown.tsx",
    );
    assert.deepEqual(
      owners.map((owner) => owner.id),
      [highlighting.id, tables.id],
    );
  });

  it("treats app and package trees as coverage buckets", () => {
    assert.isTrue(isBroadOwnershipClaim("apps/server/src"));
    assert.isTrue(isBroadOwnershipClaim("packages/contracts/src"));
    assert.isTrue(isBroadOwnershipClaim("docs"));
    assert.isFalse(isBroadOwnershipClaim("apps/server/src/forkUpdate"));
    assert.isFalse(isBroadOwnershipClaim("apps/web/src/audio"));
    assert.isFalse(isBroadOwnershipClaim("apps/desktop/src/app/DesktopEnvironment.ts"));
  });
});

describe("detectManifestDrift", () => {
  it("treats an empty retained feature as blocking", () => {
    const manifest = manifestOf([feature("web", ["apps/web/src/components"])]);
    const drift = detectManifestDrift(
      manifest,
      reading([commit(10, "touch desktop", ["apps/desktop/src/main.ts"])]),
    );
    assert.isFalse(drift.replayable);
    assert.deepEqual([...new Set(drift.entries.map((entry) => entry.type))].toSorted(), [
      "empty_feature",
    ]);
  });

  it("ignores unlisted fork-only paths", () => {
    const manifest = manifestOf([feature("web", ["apps/web/src/components"])]);
    const drift = detectManifestDrift(
      manifest,
      reading([
        commit(10, "touch web", ["apps/web/src/components/App.tsx"]),
        commit(11, "reboot leftover", ["apps/desktop/src/main.ts"]),
      ]),
    );
    assert.isTrue(drift.replayable);
    assert.deepEqual(drift.entries, []);
  });

  it("accepts a complete derived inventory", () => {
    const manifest = manifestOf([feature("web", ["apps/web/src/components"])]);
    const drift = detectManifestDrift(
      manifest,
      reading([commit(10, "touch web", ["apps/web/src/components/App.tsx"])]),
    );
    assert.isTrue(drift.replayable);
    assert.deepEqual(drift.entries, []);
  });

  it("treats a stale baseline as blocking", () => {
    const manifest = manifestOf([feature("web", ["apps/web/src/components"])]);
    const drift = detectManifestDrift(
      manifest,
      reading([commit(10, "touch web", ["apps/web/src/App.tsx"])], {
        baselineIsAncestorOfHead: false,
      }),
    );
    assert.isFalse(drift.replayable);
    assert.strictEqual(drift.entries[0]?.type, "stale_baseline");
  });

  it("blocks a retained whole-tree claim and allows the abandoned copy", () => {
    const retained = feature("orchestration-v2-engine", ["apps/server/src"]);
    const coverage = feature("orchestration-v2-engine", ["apps/server/src"], {
      stability: "abandoned",
    });
    const git = reading([commit(10, "touch server", ["apps/server/src/terminal/Manager.ts"])]);
    const blocked = detectManifestDrift(manifestOf([retained]), git);
    assert.isFalse(blocked.replayable);
    assert.strictEqual(
      blocked.entries.some((entry) => entry.type === "broad_stable_claim"),
      true,
    );
    const allowed = detectManifestDrift(manifestOf([coverage]), git);
    assert.isFalse(allowed.entries.some((entry) => entry.type === "broad_stable_claim"));
  });

  it("allows two features to list the same file", () => {
    const highlighting = feature("syntax-highlighting-themes", [
      "apps/web/src/components/ChatMarkdown.tsx",
    ]);
    const tables = feature("sortable-table-columns", ["apps/web/src/components/ChatMarkdown.tsx"]);
    const drift = detectManifestDrift(
      manifestOf([highlighting, tables]),
      reading([commit(10, "highlight and sort", ["apps/web/src/components/ChatMarkdown.tsx"])]),
    );
    assert.isTrue(drift.replayable);
    assert.deepEqual(drift.entries, []);
  });
});

describe("detectUpstreamCollisions", () => {
  it("flags overlapping paths and analogous subjects separately", () => {
    const updater = feature("fork-updater", ["apps/server/src/forkUpdate"]);
    const manifest = manifestOf([updater]);
    const collisions = detectUpstreamCollisions(
      manifest,
      reading([commit(10, "add updater", ["apps/server/src/forkUpdate/ForkUpdateGit.ts"])], {
        upstreamCommits: [
          commit(20, "Rewrite the fork updater", ["apps/server/src/forkUpdate/ForkUpdateGit.ts"]),
        ],
      }),
    );
    assert.strictEqual(collisions.length, 1);
    assert.strictEqual(collisions[0]?.kind, "analogous");
    assert.include(collisions[0]?.detail ?? "", "fork-updater feature");
  });

  it("does not treat a generic title word as analogous", () => {
    const contracts = feature("orchestration-v2-contracts", [
      "packages/contracts/src/orchestrationV2.ts",
    ]);
    const collisions = detectUpstreamCollisions(
      manifestOf([contracts]),
      reading([commit(10, "add contracts", ["packages/contracts/src/orchestrationV2.ts"])], {
        upstreamCommits: [
          commit(20, "refactor(contracts): keep unused settings private", [
            "packages/contracts/src/orchestrationV2.ts",
          ]),
        ],
      }),
    );
    assert.strictEqual(collisions.length, 1);
    assert.strictEqual(collisions[0]?.kind, "overlapping");
  });

  it("skips abandoned coverage buckets even when paths overlap", () => {
    const engine = feature("orchestration-v2-engine", ["apps/server/src"], {
      stability: "abandoned",
    });
    const collisions = detectUpstreamCollisions(
      manifestOf([engine]),
      reading([commit(10, "touch server", ["apps/server/src/terminal/Manager.ts"])], {
        upstreamCommits: [
          commit(20, "Implement orchestration v2 runtime", ["apps/server/src/terminal/Manager.ts"]),
        ],
      }),
    );
    assert.deepEqual(collisions, []);
  });
});

describe("commitMentionsFeature", () => {
  it("requires the feature id or two of its tokens", () => {
    const lineage = feature("thread-lineage-model", [
      "apps/web/src/components/chat/threadLineageModel.ts",
    ]);
    assert.isTrue(commitMentionsFeature("show related-thread lineage model", lineage));
    assert.isFalse(commitMentionsFeature("Map thread panel into the title bar", lineage));
    assert.isTrue(
      commitMentionsFeature("Rewrite the fork updater", feature("fork-updater", ["x"])),
    );
  });
});

describe("planReplaySteps", () => {
  it("orders dependencies first and drops answered collisions", () => {
    const base = feature("contracts", ["packages/contracts"]);
    const updater = feature("updater", ["apps/server/src/forkUpdate"], {
      dependsOn: [ForkFeatureId.make("contracts")],
    });
    const dropped = feature("abandoned-ui", ["apps/web/src/old"]);
    const manifest = manifestOf([updater, dropped, base]);
    const git = reading([
      commit(10, "contracts", ["packages/contracts/src/forkUpdate.ts"]),
      commit(11, "updater", ["apps/server/src/forkUpdate/ForkUpdateGit.ts"]),
      commit(12, "old ui", ["apps/web/src/old/Page.tsx"]),
    ]);
    const steps = planReplaySteps(manifest, git, [{ featureId: dropped.id, resolution: "drop" }]);
    assert.deepEqual(
      steps.map((step) => step.featureId),
      [base.id, updater.id],
    );
    assert.strictEqual(steps[0]?.ordinal, 1);
    assert.strictEqual(steps[0]?.operation.type, "cherry_pick");
  });

  it("cherry-picks a shared-path commit once and keeps it if the first owner is dropped", () => {
    const highlighting = feature("syntax-highlighting-themes", [
      "apps/web/src/components/ChatMarkdown.tsx",
      "apps/web/src/syntaxHighlightingTheme.ts",
    ]);
    const tables = feature("sortable-table-columns", [
      "apps/web/src/components/ChatMarkdown.tsx",
      "apps/web/src/lib/tableSort.ts",
    ]);
    const manifest = manifestOf([highlighting, tables]);
    const shared = commit(10, "highlight and sort", ["apps/web/src/components/ChatMarkdown.tsx"]);
    const tableOnly = commit(11, "usage table sort", ["apps/web/src/lib/tableSort.ts"]);
    const git = reading([shared, tableOnly]);

    const both = planReplaySteps(manifest, git, []);
    assert.deepEqual(
      both.map((step) => [
        step.featureId,
        step.operation.type === "cherry_pick" ? step.operation.sha : null,
      ]),
      [
        [highlighting.id, shared.sha],
        [tables.id, tableOnly.sha],
      ],
    );

    const droppedHighlighting = planReplaySteps(manifest, git, [
      { featureId: highlighting.id, resolution: "drop" },
    ]);
    assert.deepEqual(
      droppedHighlighting.map((step) => [
        step.featureId,
        step.operation.type === "cherry_pick" ? step.operation.sha : null,
      ]),
      [
        [tables.id, shared.sha],
        [tables.id, tableOnly.sha],
      ],
    );
  });

  it("detects a dependency cycle", () => {
    const a = feature("a", ["a"], { dependsOn: [ForkFeatureId.make("b")] });
    const b = feature("b", ["b"], { dependsOn: [ForkFeatureId.make("a")] });
    assert.isUndefined(topologicallyOrderFeatures([a, b]));
  });
});

describe("inventory and parsers", () => {
  it("marks only stable features as retained", () => {
    const stable = feature("stable", ["apps/web/src/components"]);
    const experimental = feature("experimental", ["apps/desktop/src/app"], {
      stability: "experimental",
    });
    const inventory = buildFeatureInventory(
      manifestOf([stable, experimental]),
      reading([
        commit(10, "web", ["apps/web/src/components/App.tsx"]),
        commit(11, "desktop", ["apps/desktop/src/app/main.ts"]),
      ]),
    );
    assert.deepEqual(
      inventory.map((entry) => [entry.featureId, entry.retained, entry.commitCount]),
      [
        [stable.id, true, 1],
        [experimental.id, false, 1],
      ],
    );
  });

  it("parses git log records", () => {
    const commits = parseCommitRecords(
      `\u0001${sha(3)}\u0000add feature\napps/web/src/App.tsx\n\u0001${sha(4)}\u0000fix typo\napps/web/src/App.tsx\n`,
    );
    assert.strictEqual(commits.length, 2);
    assert.strictEqual(commits[0]?.subject, "add feature");
    assert.deepEqual(commits[0]?.paths, ["apps/web/src/App.tsx"]);
  });

  it("writes a collision prompt the update thread can start from", () => {
    const prompt = buildForkUpdateThreadPrompt({
      repoRoot: "/work/t3code",
      remote: "upstream",
      branch: "main",
      incomingCommitCount: 12,
      collisions: [
        {
          featureId: ForkFeatureId.make("fork-app-updater"),
          kind: "overlapping",
          paths: ["apps/server/src/forkUpdate/ForkUpdateService.ts"],
          upstreamCommits: [{ sha: sha(20), subject: "tweak updater" }],
          detail: 'Upstream changed 1 file that "Fork app updater" also changes.',
        },
      ],
    });
    assert.include(prompt, "/work/t3code");
    assert.include(prompt, "fork-update:fork-app-updater");
    assert.include(prompt, "AskUserQuestion");
    assert.include(prompt, "Research notes");
    assert.include(prompt, "recommend");
    assert.include(prompt, "tweak updater");
    assert.notInclude(prompt, "Settings → Fork updates");
    assert.notInclude(prompt, "Paths:");
  });

  it("builds one structured question per collision and reads the answers back", () => {
    const featureId = ForkFeatureId.make("fork-app-updater");
    const questions = buildForkUpdateCollisionQuestions([
      {
        featureId,
        kind: "overlapping",
        paths: ["apps/server/src/forkUpdate/ForkUpdateService.ts"],
        upstreamCommits: [{ sha: sha(20), subject: "tweak updater" }],
        detail: 'Upstream changed 1 file that "Fork app updater" also changes.',
      },
    ]);
    assert.strictEqual(questions[0]?.id, "fork-update:fork-app-updater");
    assert.include(questions[0]?.question ?? "", "recommend");
    assert.notInclude(questions[0]?.question ?? "", "tweak updater");
    assert.deepEqual(
      questions[0]?.options.map((option) => option.value),
      ["replay", "drop", "assist"],
    );
    assert.deepEqual(
      decisionsFromUserInputAnswers({
        "fork-update:fork-app-updater": { answers: ["Replay"] },
        unrelated: "replay",
      }),
      [{ featureId, resolution: "replay" }],
    );
    assert.deepEqual(decisionsFromUserInputAnswers({ "fork-update:fork-app-updater": "drop" }), [
      { featureId, resolution: "drop" },
    ]);
  });

  it("writes a no-collision prompt when replay can start immediately", () => {
    const prompt = buildForkUpdateThreadPrompt({
      repoRoot: "/work/t3code",
      remote: "upstream",
      branch: "main",
      incomingCommitCount: 3,
      collisions: [],
    });
    assert.include(prompt, "scratch worktree");
    assert.notInclude(prompt, "Settings → Fork updates");
  });

  it("treats unanswered collisions as unresolved", () => {
    const featureId = ForkFeatureId.make("updater");
    assert.strictEqual(
      unresolvedCollisions(
        [
          {
            featureId,
            kind: "overlapping",
            paths: ["apps/server/src/forkUpdate/ForkUpdateGit.ts"],
            upstreamCommits: [{ sha: sha(9), subject: "touch" }],
            detail: "overlap",
          },
        ],
        [],
      ).length,
      1,
    );
  });
});
