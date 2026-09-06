import { assert, describe, it } from "@effect/vitest";

import { pickBuiltArtifact, resolveMacAppSwapPaths } from "./DesktopAppRebuild.ts";

describe("pickBuiltArtifact", () => {
  it("installs the newest zip when older versions are still in release/", () => {
    const picked = pickBuiltArtifact(
      [
        { name: "T3-Code-0.0.28-arm64.zip", mtimeMillis: 1 },
        { name: "T3-Code-0.0.38-arm64.zip", mtimeMillis: 3 },
        { name: "T3-Code-0.0.38-arm64.zip.blockmap", mtimeMillis: 4 },
        { name: "T3-Code-0.0.37-arm64.zip", mtimeMillis: 2 },
      ],
      "darwin",
    );
    assert.strictEqual(picked, "T3-Code-0.0.38-arm64.zip");
  });

  it("prefers zip over an older dmg even when the dmg is newer", () => {
    const picked = pickBuiltArtifact(
      [
        { name: "T3-Code-0.0.38-arm64.dmg", mtimeMillis: 9 },
        { name: "T3-Code-0.0.38-arm64.zip", mtimeMillis: 5 },
      ],
      "darwin",
    );
    assert.strictEqual(picked, "T3-Code-0.0.38-arm64.zip");
  });
});

describe("resolveMacAppSwapPaths", () => {
  it("keeps the staged name stable and gives each backup a unique sibling", () => {
    const first = resolveMacAppSwapPaths("/Applications/T3Code.app", 1_700_000_000_000);
    const second = resolveMacAppSwapPaths("/Applications/T3Code.app", 1_700_000_000_001);
    assert.strictEqual(first.nextApp, "/Applications/T3Code.app.next");
    assert.strictEqual(second.nextApp, "/Applications/T3Code.app.next");
    assert.strictEqual(first.prevApp, "/Applications/T3Code.app.prev.1700000000000");
    assert.notStrictEqual(first.prevApp, second.prevApp);
  });
});
