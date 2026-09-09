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

export function buildAppRebuildInstructions(tag: AppRebuildThreadTag): string {
  return `<t3_code_app_rebuild_thread>
## Rebuilding T3 Code after this task

${REASON_CONTEXT[tag.reason]}

The checkout under discussion is \`${tag.repoRoot}\`.

Commit any remaining feature work before you finish. The updater only sees committed history, and finalize refuses a dirty checkout, so unstaged changes are not replayed and they block the update.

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
