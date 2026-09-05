import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/**
 * Recovery state for the fork updater. The session is stored as one JSON
 * document because the whole point is to reload the exact shape the state
 * machine last reduced; splitting it into columns would mean two
 * representations to keep in sync. The few columns beside it exist only for
 * the lookups the service performs: "the live session for this project" and
 * "the session that owns this scratch worktree".
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_update_sessions (
      session_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      repo_root TEXT NOT NULL,
      phase TEXT NOT NULL,
      scratch_worktree_path TEXT,
      update_thread_id TEXT,
      session_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  // A project has at most one non-terminal session; this index is what the
  // "is an update already running" check reads.
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_fork_update_sessions_project
    ON fork_update_sessions(project_id, updated_at)
  `;

  // Orphan detection on startup: a scratch worktree with no live session
  // behind it is garbage to be cleaned up.
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_fork_update_sessions_scratch
    ON fork_update_sessions(scratch_worktree_path)
    WHERE scratch_worktree_path IS NOT NULL
  `;
});
