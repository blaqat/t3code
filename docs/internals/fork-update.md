# Fork update and app-rebuild threads

The updater rebuilds this fork on a newer upstream by replaying retained
features into a scratch worktree. The live checkout is never mutated until
the user explicitly finalizes.

## Ownership

- **Server** fetches, inventories, detects collisions, opens the update
  thread, replays, validates, and (only on finalize) moves the live
  checkout onto the replayed branch.
- **Desktop** builds, installs, and relaunches the artifact. It does not
  run git analysis.
- **Web** turns the exact marker `:give-rebuild-option:` into a rebuild
  button in any thread tagged `app_rebuild`.

## Manifest

`fork-features.json` is the checked-in source of truth. It lists product
features only. Path ownership is longest-prefix-wins; a file two features
both change should be listed on both. `stable` entries replay, and they
are the only collisions the update thread asks about. Unlisted fork-only
paths stay behind on purpose and are not drift. Marking a whole app or
package tree `stable` is drift — every upstream edit under it would look
like a feature collision.

A drift check compares the manifest against `baseline..HEAD`. Replay
refuses to start while any blocking entry remains. Finalize also refuses a
dirty live checkout. Unstaged work is invisible to replay and blocks the
update, so agents must commit feature changes (and any manifest edit) before
Start update — see AGENTS.md.

## Flow

1. Fetch upstream.
2. Inventory retained feature IDs and verify drift.
3. Compare upstream for analogous or overlapping paths.
4. Open an orchestration-v2 thread tagged `app_rebuild` and ask each
   collision as a structured question in that thread (`replay`, `drop`, or
   `assist`).
5. Create a scratch worktree from the new upstream tip.
6. Replay retained commits/patches as independently retryable steps.
7. Validate feature coverage, a clean scratch tree, live-install migration
   ids, and the CLI runtime-external prefix list. A failed check parks the
   session; Open update from Settings re-runs validation after a fix.
8. Finalize only after `confirmMutateCheckout: true`. The previous tip is
   named on `t3/fork-update-backup/<id>` first.

Session state is persisted after every transition so a restart resumes
from `nextForkUpdateAction`.

## Settings

General settings persist `forkUpdateUpstreamBranch` and expose:

- **Check for updates** — `forkUpdate.checkManifest` with `fetch: true`. The
  server inventories the checkout that has `fork-features.json`, not the oldest
  registered project. Packaged desktop cwd is the user's home, so Settings
  cannot infer the fork from cwd.
- **Start update** — `forkUpdate.start` runs fetch/inventory/compare on the
  request, opens a tagged thread with the collision list, and only then
  returns. Settings pick the thread model and effort; unset inherits the
  project default. A deleted update thread is recreated instead of navigating
  to a dead route.
- **Collisions** — asked in the update thread as one structured question per
  feature (`replay` / `drop` / `assist`). Answering there records the decision
  and unblocks replay. Settings does not collect them.
- **Apply update** — `forkUpdate.finalize` with `confirmMutateCheckout: true`.
  This is the only step that moves the live checkout onto the replayed branch.
  Rebuild does not do that.
- **Rebuild** — desktop `appRebuild` against the resolved fork checkout (also in
  the settings header). On macOS the installer stages `App.app.next`, moves the
  running bundle to a unique `App.app.prev.<timestamp>`, then promotes `.next`.
  A leftover `.prev` from an earlier attempt must not block the swap. Replay
  records the new baseline in `fork-features.json` so the next check does not
  still report the commits that were just applied.

## Post-replay checks

The migrator records ids, not names. Replaying a new migration onto an id
the live `~/.t3/userdata/state.sqlite` already has skips it; the packaged
app then crash-loops. Validation reads that database read-only and compares
it to `migrationEntries` in the scratch worktree.

The Cursor SDK is a pre-split webpack bundle. If `@cursor/` (and its
runtime closure: `@bufbuild/`, `@connectrpc/`, `@statsig/`, `undici`,
`zod`) drops out of `CLI_RUNTIME_EXTERNAL_PREFIXES`, the packaged
`bin.mjs` looks for `apps/server/dist/642.js` instead of `@cursor/sdk`.
Validation reads the scratch copies of that list and the tests that lock
it. An uncommitted restore is invisible to the next catch-up.

## Rebuild threads

Typed `tags` on the thread, not `localStorage` or regex, decide whether a
thread is a rebuild thread. `ProviderTurnStartService` derives
`threadInstructions` from those tags and every adapter places them in its
native channel. The agent must emit `:give-rebuild-option:` exactly once,
on its own line, only after successful completion. The renderer hides the
raw marker.
