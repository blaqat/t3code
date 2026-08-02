import { describe, expect, it } from "vite-plus/test";

import { buildForkMergeConflictTaskPrompt } from "./SidebarForkUpdatePill";

describe("buildForkMergeConflictTaskPrompt", () => {
  it("explains the aborted merge and preserves conflict context", () => {
    const prompt = buildForkMergeConflictTaskPrompt({
      branch: "feature/fork-update",
      conflictedFiles: ["apps/web/src/App.tsx", "packages/contracts/src/rpc.ts"],
      error: [
        "Merging upstream/main produced conflicts in 2 file(s).",
        "",
        " apps/web/src/App.tsx          | 12 +++++++-----",
        " packages/contracts/src/rpc.ts |  4 ++--",
      ].join("\n"),
    });

    expect(prompt).toContain("`upstream/main`");
    expect(prompt).toContain("`feature/fork-update`");
    expect(prompt).toContain("`git merge --abort`");
    expect(prompt).toContain("Re-attempt or otherwise reconcile");
    expect(prompt).toContain("- apps/web/src/App.tsx");
    expect(prompt).toContain("- packages/contracts/src/rpc.ts");
    expect(prompt).toContain("apps/web/src/App.tsx          | 12 +++++++-----");
  });

  it("uses the configured upstream branch in merge-fix prompts", () => {
    const prompt = buildForkMergeConflictTaskPrompt(
      {
        branch: "feature/fork-update",
        conflictedFiles: ["apps/web/src/App.tsx"],
        error: "Merging upstream/feature/try-me produced conflicts in 1 file(s).",
      },
      "feature/try-me",
    );

    expect(prompt).toContain("`upstream/feature/try-me`");
    expect(prompt).not.toContain("`upstream/main`");
  });

  it("explains dirty-tree merge refusal without pretending conflicts were aborted", () => {
    const prompt = buildForkMergeConflictTaskPrompt({
      branch: "feat/local",
      error: [
        "Merging upstream/main failed.",
        "",
        "error: Your local changes to the following files would be overwritten by merge:",
        "\tapps/web/src/App.tsx",
        "Please commit your changes or stash them before you merge.",
      ].join("\n"),
    });

    expect(prompt).toContain("Unblock merging `upstream/main`");
    expect(prompt).toContain("`feat/local`");
    expect(prompt).toContain("working tree has local changes");
    expect(prompt).not.toContain("`git merge --abort`");
    expect(prompt).toContain("would be overwritten by merge");
  });
});
