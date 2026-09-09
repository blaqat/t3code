import { assert, describe, it } from "@effect/vitest";
import { APP_REBUILD_COMPLETION_MARKER, ForkUpdateSessionId } from "@t3tools/contracts";

import { buildAppRebuildInstructions } from "./AppRebuildInstructions.ts";

describe("buildAppRebuildInstructions", () => {
  it("asks fork-update threads to verify migration ids and CLI externals", () => {
    const text = buildAppRebuildInstructions({
      type: "app_rebuild",
      reason: "fork_update_replay",
      repoRoot: "/repo",
      forkUpdateSessionId: ForkUpdateSessionId.make("session-1"),
    });
    assert.include(text, APP_REBUILD_COMPLETION_MARKER);
    assert.include(text, "max(migration_id) + 1");
    assert.include(text, "CLI_RUNTIME_EXTERNAL_PREFIXES");
    assert.include(text, "@cursor/");
    assert.include(text, "apps/server/dist/642.js");
    assert.include(text, "migrate-dev-db");
  });

  it("does not add those checks to a manual rebuild", () => {
    const text = buildAppRebuildInstructions({
      type: "app_rebuild",
      reason: "manual_rebuild",
      repoRoot: "/repo",
      forkUpdateSessionId: null,
    });
    assert.include(text, APP_REBUILD_COMPLETION_MARKER);
    assert.notInclude(text, "CLI_RUNTIME_EXTERNAL_PREFIXES");
    assert.notInclude(text, "effect_sql_migrations");
  });
});
