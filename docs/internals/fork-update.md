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

`fork-features.json` is the checked-in source of truth. Path ownership is
longest-prefix-wins. `stable` features are replayed; `experimental` and
`abandoned` exist so unowned paths still show up as drift.

A drift check compares the manifest against `baseline..HEAD`. Replay
refuses to start while any blocking entry remains. Agents that change this
fork must keep the manifest replayable in the same change — see AGENTS.md.

## Flow

1. Fetch upstream.
2. Inventory retained feature IDs and verify drift.
3. Compare upstream for analogous or overlapping paths.
4. Open an orchestration-v2 thread tagged `app_rebuild` and ask once per
   collision (`replay`, `drop`, or `assist`).
5. Create a scratch worktree from the new upstream tip.
6. Replay retained commits/patches as independently retryable steps.
7. Validate feature coverage and a clean scratch tree.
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
- **Start update** — `forkUpdate.start` when the inventory is replayable and behind
- **Rebuild** — desktop `appRebuild` against the resolved fork checkout (also in
  the settings header)

## Rebuild threads

Typed `tags` on the thread, not `localStorage` or regex, decide whether a
thread is a rebuild thread. `ProviderTurnStartService` derives
`threadInstructions` from those tags and every adapter places them in its
native channel. The agent must emit `:give-rebuild-option:` exactly once,
on its own line, only after successful completion. The renderer hides the
raw marker.
