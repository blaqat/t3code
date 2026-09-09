import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import { runMigrations } from "../Migrations.ts";
import migrateActiveOrderKey from "./062_ProjectionThreadsActiveOrderKey.ts";

it.layer(NodeSqliteClient.layerMemory())("062_ProjectionThreadsActiveOrderKey", (it) => {
  it.effect("migrates old threads without changing their timestamps or assigning an order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 61 });
      const now = "2026-01-01T00:00:00.000Z";
      yield* sql`
        INSERT INTO projection_threads (
          thread_id, project_id, title, model_selection_json, runtime_mode,
          created_at, updated_at
        ) VALUES (
          'thread-1', 'project-1', 'Existing thread',
          '{"instanceId":"codex","model":"gpt-5.4"}', 'full-access', ${now}, ${now}
        )
      `;
      yield* runMigrations({ toMigrationInclusive: 62 });
      const migrated = yield* sql<{ readonly activeOrderKey: string | null }>`
        SELECT active_order_key AS "activeOrderKey" FROM projection_threads WHERE thread_id = 'thread-1'
      `;
      assert.deepEqual(migrated, [{ activeOrderKey: null }]);
      // Recovery may run the same migration against a database that already
      // has the column, including a placement written after the upgrade.
      yield* sql`UPDATE projection_threads SET active_order_key = 'gm' WHERE thread_id = 'thread-1'`;
      yield* migrateActiveOrderKey;
      const rows = yield* sql<{
        readonly activeOrderKey: string | null;
        readonly createdAt: string;
        readonly updatedAt: string;
      }>`
        SELECT active_order_key AS "activeOrderKey", created_at AS "createdAt", updated_at AS "updatedAt"
        FROM projection_threads WHERE thread_id = 'thread-1'
      `;
      assert.deepEqual(rows, [{ activeOrderKey: "gm", createdAt: now, updatedAt: now }]);
    }),
  );
});

it.effect("still adds fork columns when 48-60 were recorded under the old v2 names", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 47 });
    // Same ids this fork's live database recorded during the previous
    // transplant. The migrator skips anything <= the latest id, so the
    // reboot's 50/51 never run here — 61/62 have to carry the new columns.
    yield* sql`
      INSERT INTO effect_sql_migrations (migration_id, name, created_at) VALUES
        (48, 'OrchestrationV2', '2026-09-04T00:00:00.000Z'),
        (49, 'OrchestrationV2Subagents', '2026-09-04T00:00:00.000Z'),
        (50, 'OrchestrationV2Foundation', '2026-09-04T00:00:00.000Z'),
        (51, 'OrchestrationV2ProviderSessionBindings', '2026-09-04T00:00:00.000Z'),
        (52, 'OrchestrationV2ThreadLaunchWorkflows', '2026-09-04T00:00:00.000Z'),
        (53, 'ApplicationEventSource', '2026-09-04T00:00:00.000Z'),
        (54, 'OrchestrationV2EffectCancellation', '2026-09-04T00:00:00.000Z'),
        (55, 'ScheduledTasks', '2026-09-04T00:00:00.000Z'),
        (56, 'LegacyV1ImportState', '2026-09-04T00:00:00.000Z'),
        (57, 'ApplicationEventSequenceIndexes', '2026-09-04T00:00:00.000Z'),
        (58, 'OrchestrationV2RecoveryIndexes', '2026-09-04T00:00:00.000Z'),
        (59, 'OrchestrationV2ShellIndexes', '2026-09-04T00:00:00.000Z'),
        (60, 'ForkUpdateSessions', '2026-09-04T00:00:00.000Z')
    `;

    const executed = yield* runMigrations();
    assert.deepStrictEqual(executed, [
      [61, "ProjectionThreadBranchPullRequest"],
      [62, "ProjectionThreadsActiveOrderKey"],
    ]);

    const columns = yield* sql<{ readonly name: string }>`
      PRAGMA table_info(projection_threads)
    `;
    assert.ok(columns.some((column) => column.name === "branch_pull_request_json"));
    assert.ok(columns.some((column) => column.name === "active_order_key"));
  }).pipe(Effect.provide(NodeSqliteClient.layerMemory())),
);
