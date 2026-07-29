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
        " apps/web/src/App.tsx          | 12 ++++++------",
        " packages/contracts/src/rpc.ts |  4 ++--",
      ].join("\n"),
    });

    expect(prompt).toContain("`upstream/main`");
    expect(prompt).toContain("`feature/fork-update`");
    expect(prompt).toContain("`git merge --abort`");
    expect(prompt).toContain("Re-attempt or otherwise reconcile");
    expect(prompt).toContain("- apps/web/src/App.tsx");
    expect(prompt).toContain("- packages/contracts/src/rpc.ts");
    expect(prompt).toContain("apps/web/src/App.tsx          | 12 ++++++------");
  });
});
