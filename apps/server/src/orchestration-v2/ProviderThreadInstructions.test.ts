import { assert, describe, it } from "@effect/vitest";
import {
  APP_REBUILD_COMPLETION_MARKER,
  ForkUpdateSessionId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { buildAppRebuildInstructions } from "../provider/AppRebuildInstructions.ts";
import {
  threadInstructionsBlock,
  threadInstructionsForThread,
  withThreadInstructions,
} from "./ProviderThreadInstructions.ts";

const now = DateTime.makeUnsafe("2026-09-05T00:00:00.000Z");

const thread = (tags?: OrchestrationV2AppThread["tags"]): OrchestrationV2AppThread => ({
  createdBy: "system",
  creationSource: "server",
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  title: "Update",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  ...(tags === undefined ? {} : { tags }),
  activeProviderThreadId: null,
  lineage: {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: ThreadId.make("thread-1"),
  },
  forkedFrom: null,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  snoozedUntil: null,
  snoozedAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});

describe("threadInstructionsForThread", () => {
  it("is empty for an untagged thread", () => {
    assert.deepEqual(threadInstructionsForThread(thread()), []);
    assert.isUndefined(threadInstructionsBlock([]));
  });

  it("requires the exact rebuild marker for a tagged thread", () => {
    const tag = {
      type: "app_rebuild" as const,
      reason: "fork_update_collision" as const,
      repoRoot: "/repo",
      forkUpdateSessionId: ForkUpdateSessionId.make("session-1"),
    };
    const instructions = threadInstructionsForThread(thread([tag]));
    assert.strictEqual(instructions.length, 1);
    assert.include(instructions[0]?.text ?? "", APP_REBUILD_COMPLETION_MARKER);
    assert.include(instructions[0]?.text ?? "", "/repo");
    assert.strictEqual(instructions[0]?.text, buildAppRebuildInstructions(tag));
  });

  it("appends the block after the user prompt", () => {
    const combined = withThreadInstructions("hello", [
      { id: "app-rebuild", text: "do not leak the marker in prose" },
    ]);
    assert.strictEqual(combined, "hello\n\ndo not leak the marker in prose");
  });
});
