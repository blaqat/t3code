import { APP_REBUILD_COMPLETION_MARKER, type AppRebuildThreadTag } from "@t3tools/contracts";

/**
 * Instructions handed to any thread tagged `app_rebuild`, on every provider.
 * They exist so the app can offer a rebuild the moment the work is actually
 * done, without guessing from turn timings or scanning prose for phrases that
 * sound like success.
 *
 * The marker is the entire contract. It is checked literally, so the wording
 * here is deliberately blunt about writing it exactly once, on its own line,
 * and only after the work is genuinely finished.
 */

const REASON_CONTEXT: Record<AppRebuildThreadTag["reason"], string> = {
  fork_update_collision:
    "This thread exists to resolve a conflict between a retained fork feature and a newer upstream. Ask each overlapping feature as a structured question here (replay, drop, or assist). Compare the actual files and recommend an answer. Do not send the user to Settings for the questions. The work happens in a scratch worktree. Rebuild installs the live checkout. It does not apply the update.",
  fork_update_replay:
    "This thread exists to finish replaying a fork feature onto a newer upstream. The work happens in a scratch worktree. Rebuild installs the live checkout. It does not apply the update. Apply the update from Settings when replay finishes.",
  manual_rebuild:
    "This thread exists to make a change the user intends to run locally, so a rebuild is the expected end state.",
};

const POST_REPLAY_VERIFICATION = `
## Verify the replay still boots

Do these before you finish. A packaged app that fails them opens to a blank window or a backend that cannot load Cursor.

### SQLite migration ids

This fork's live database records every migration id it has ever run. The migrator runs only ids above the highest recorded id. It does not compare names.

If you add or replay a migration onto an id this database already has, that migration is skipped. The desktop app then opens to a blank window and the backend crash-loops. Look in \`~/.t3/userdata/logs/server-child.log\` for \`MigrationError\` or \`PersistenceSqlError\`.

Before you number a new migration, read the live ids:

\`\`\`bash
node -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.HOME + '/.t3/userdata/state.sqlite', { readOnly: true });
for (const r of db.prepare('select migration_id, name from effect_sql_migrations order by migration_id').all()) {
  console.log(r.migration_id, r.name);
}
"
\`\`\`

Use \`max(migration_id) + 1\`. Never reuse a recorded id.

After a replay that touches \`apps/server/src/persistence/Migrations.ts\`, run \`vp run migrate-dev-db\` against a copy of the live database before you rebuild. A slot collision means renumber, not ship.

### CLI runtime externals

Keep \`@cursor/\`, \`@bufbuild/\`, \`@connectrpc/\`, \`@statsig/\`, \`undici\`, and \`zod\` in \`CLI_RUNTIME_EXTERNAL_PREFIXES\` (\`scripts/lib/cli-external-packages.ts\`). Keep the tests that lock that list. Commit those files. An uncommitted fix dies on the next catch-up.

A good \`bin.mjs\` has \`import … from "@cursor/sdk"\`. A bad one looks for \`apps/server/dist/642.js\`.
`.trim();

export function buildAppRebuildInstructions(tag: AppRebuildThreadTag): string {
  const verification = tag.reason === "manual_rebuild" ? "" : `\n\n${POST_REPLAY_VERIFICATION}`;

  return `<t3_code_app_rebuild_thread>
## Rebuilding T3 Code after this task

${REASON_CONTEXT[tag.reason]}

The checkout under discussion is \`${tag.repoRoot}\`.

Commit any remaining feature work before you finish. The updater only sees committed history, and finalize refuses a dirty checkout, so unstaged changes are not replayed and they block the update.${verification}

When — and only when — you have finished the work and believe the checkout builds and behaves correctly, end your final message with this exact marker on its own line:

${APP_REBUILD_COMPLETION_MARKER}

Rules for the marker:

- Write it exactly as shown: no code fences, no backticks, no surrounding quotes, no arguments, no translation. It is matched literally.
- Write it at most once, in your final message of the task.
- Do not write it when you stopped early, asked a question, hit an unresolved error, or only partially finished. Omitting it is the correct outcome for unfinished work.
- Do not describe, quote, or explain the marker in prose. The app replaces it with a rebuild button, so any other mention of it becomes a stray button.

Emitting the marker does not rebuild anything by itself. It offers the user a button; they decide whether to build and install.
</t3_code_app_rebuild_thread>`;
}
