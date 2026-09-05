import {
  ForkUpdateSessionJson,
  type ForkUpdateSession,
  type ForkUpdateSessionId,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { isTerminalForkUpdatePhase } from "./ForkUpdateStateMachine.ts";

/**
 * Persistence for update sessions. The updater writes after every transition
 * rather than at the end, because the interesting failures — a conflicted
 * replay, a killed server, a closed laptop — all happen mid-flight, and the
 * scratch worktree they leave behind is only recoverable if something recorded
 * where it is.
 */

const encodeSession = Schema.encodeEffect(ForkUpdateSessionJson);
const encodeSessionJson = Schema.encodeEffect(Schema.fromJsonString(ForkUpdateSessionJson));
const decodeSession = Schema.decodeUnknownEffect(Schema.fromJsonString(ForkUpdateSessionJson));

interface ForkUpdateSessionRow {
  readonly session_json: string;
}

export interface ForkUpdateSessionStoreShape {
  readonly save: (session: ForkUpdateSession) => Effect.Effect<void>;
  readonly get: (id: ForkUpdateSessionId) => Effect.Effect<ForkUpdateSession | null>;
  /** Most recently touched non-terminal session for a project, if any. */
  readonly getActiveForProject: (projectId: ProjectId) => Effect.Effect<ForkUpdateSession | null>;
  readonly getLatestForProject: (projectId: ProjectId) => Effect.Effect<ForkUpdateSession | null>;
  /**
   * Sessions holding a scratch worktree that the process may need to clean up.
   * Read on startup so an interrupted update does not leak a worktree.
   */
  readonly listWithScratchWorktrees: () => Effect.Effect<ReadonlyArray<ForkUpdateSession>>;
}

export class ForkUpdateSessionStore extends Context.Service<
  ForkUpdateSessionStore,
  ForkUpdateSessionStoreShape
>()("t3/forkUpdate/ForkUpdateSessionStore") {}

export const layer: Layer.Layer<ForkUpdateSessionStore, never, SqlClient.SqlClient> = Layer.effect(
  ForkUpdateSessionStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    /**
     * Recovery must survive a row it cannot read. A session that fails to
     * decode is logged and skipped rather than failing the caller: the update
     * flow is resumable from scratch, but a hard error here would block the
     * server from starting at all.
     */
    const decodeRow = (row: ForkUpdateSessionRow) =>
      decodeSession(row.session_json).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Skipping undecodable fork update session row", { cause }),
        ),
        Effect.orElseSucceed(() => null),
      );

    const decodeRows = (rows: ReadonlyArray<ForkUpdateSessionRow>) =>
      Effect.forEach(rows, decodeRow, { concurrency: 1 }).pipe(
        Effect.map((sessions) => sessions.filter((session) => session !== null)),
      );

    const firstOf = (rows: ReadonlyArray<ForkUpdateSessionRow>) =>
      decodeRows(rows).pipe(Effect.map((sessions) => sessions[0] ?? null));

    return ForkUpdateSessionStore.of({
      save: (session) =>
        Effect.gen(function* () {
          const encoded = yield* encodeSession(session);
          const json = yield* encodeSessionJson(session);
          yield* sql`
            INSERT INTO fork_update_sessions (
              session_id,
              project_id,
              repo_root,
              phase,
              scratch_worktree_path,
              update_thread_id,
              session_json,
              created_at,
              updated_at
            ) VALUES (
              ${session.id},
              ${session.projectId},
              ${session.repoRoot},
              ${session.phase},
              ${session.scratchWorktreePath},
              ${session.updateThreadId},
              ${json},
              ${encoded.createdAt},
              ${encoded.updatedAt}
            )
            ON CONFLICT (session_id) DO UPDATE SET
              phase = excluded.phase,
              scratch_worktree_path = excluded.scratch_worktree_path,
              update_thread_id = excluded.update_thread_id,
              session_json = excluded.session_json,
              updated_at = excluded.updated_at
          `;
        }).pipe(
          // A failed write must not take down an in-progress update; the
          // in-memory session stays authoritative for this process and the
          // next transition retries the write.
          Effect.catchCause((cause) =>
            Effect.logError("Failed to persist fork update session", {
              sessionId: session.id,
              cause,
            }),
          ),
        ),

      get: (id) =>
        sql<ForkUpdateSessionRow>`
          SELECT session_json FROM fork_update_sessions WHERE session_id = ${id}
        `.pipe(
          Effect.flatMap(firstOf),
          Effect.catchCause((cause) =>
            Effect.logError("Failed to read fork update session", { sessionId: id, cause }).pipe(
              Effect.as(null),
            ),
          ),
        ),

      getActiveForProject: (projectId) =>
        sql<ForkUpdateSessionRow>`
          SELECT session_json FROM fork_update_sessions
          WHERE project_id = ${projectId}
            AND phase NOT IN ('finalized', 'failed', 'cancelled')
          ORDER BY updated_at DESC
          LIMIT 1
        `.pipe(
          Effect.flatMap(firstOf),
          Effect.catchCause((cause) =>
            Effect.logError("Failed to read active fork update session", { projectId, cause }).pipe(
              Effect.as(null),
            ),
          ),
        ),

      getLatestForProject: (projectId) =>
        sql<ForkUpdateSessionRow>`
          SELECT session_json FROM fork_update_sessions
          WHERE project_id = ${projectId}
          ORDER BY updated_at DESC
          LIMIT 1
        `.pipe(
          Effect.flatMap(firstOf),
          Effect.catchCause((cause) =>
            Effect.logError("Failed to read latest fork update session", { projectId, cause }).pipe(
              Effect.as(null),
            ),
          ),
        ),

      listWithScratchWorktrees: () =>
        sql<ForkUpdateSessionRow>`
          SELECT session_json FROM fork_update_sessions
          WHERE scratch_worktree_path IS NOT NULL
          ORDER BY updated_at DESC
        `.pipe(
          Effect.flatMap(decodeRows),
          Effect.catchCause((cause) =>
            Effect.logError("Failed to list fork update sessions", { cause }).pipe(
              Effect.as([] as ReadonlyArray<ForkUpdateSession>),
            ),
          ),
        ),
    });
  }),
);

/** Scratch worktrees left behind by sessions that will never resume. */
export function orphanedScratchWorktrees(
  sessions: ReadonlyArray<ForkUpdateSession>,
): ReadonlyArray<{ readonly sessionId: ForkUpdateSessionId; readonly path: string }> {
  return sessions.flatMap((session) =>
    session.scratchWorktreePath !== null && isTerminalForkUpdatePhase(session.phase)
      ? [{ sessionId: session.id, path: session.scratchWorktreePath }]
      : [],
  );
}
