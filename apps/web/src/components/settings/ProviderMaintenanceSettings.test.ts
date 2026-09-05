import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderUpgradeCommand,
  PROVIDER_UPGRADE_COMMAND_MAX_ARGS,
  providerUpgradeCommandDraftIssue,
  sanitizeProviderUpgradeCommandWord,
} from "./ProviderMaintenanceSettings";

describe("sanitizeProviderUpgradeCommandWord", () => {
  it("trims and collapses control characters a paste can carry in", () => {
    expect(sanitizeProviderUpgradeCommandWord("  brew  ")).toBe("brew");
    expect(sanitizeProviderUpgradeCommandWord("brew\nupgrade")).toBe("brew upgrade");
    expect(sanitizeProviderUpgradeCommandWord("brew\u0000upgrade")).toBe("brew upgrade");
  });

  it("keeps a pasted command line as one word rather than splitting it", () => {
    // Splitting on whitespace would be shell word-splitting by another name,
    // and would break every path containing a space.
    expect(sanitizeProviderUpgradeCommandWord("npm install -g pkg")).toBe("npm install -g pkg");
  });
});

describe("buildProviderUpgradeCommand", () => {
  it("keeps the executable and arguments separate", () => {
    expect(
      buildProviderUpgradeCommand({ executable: " npm ", args: ["install", "-g", "pkg"] }),
    ).toEqual({ executable: "npm", args: ["install", "-g", "pkg"] });
  });

  it("treats a blank executable as no custom command", () => {
    expect(buildProviderUpgradeCommand({ executable: "   ", args: ["upgrade"] })).toBeUndefined();
    expect(buildProviderUpgradeCommand({ executable: "", args: [] })).toBeUndefined();
  });

  it("drops half-typed argument rows instead of emitting empty argv words", () => {
    expect(
      buildProviderUpgradeCommand({ executable: "brew", args: ["upgrade", "  ", ""] }),
    ).toEqual({ executable: "brew", args: ["upgrade"] });
  });
});

describe("providerUpgradeCommandDraftIssue", () => {
  it("reports nothing for an empty or ordinary draft", () => {
    expect(providerUpgradeCommandDraftIssue({ executable: "", args: [] })).toBeNull();
    expect(
      providerUpgradeCommandDraftIssue({ executable: "brew", args: ["upgrade", "codex"] }),
    ).toBeNull();
  });

  it("reports a draft that exceeds the argument count", () => {
    const args = Array.from({ length: PROVIDER_UPGRADE_COMMAND_MAX_ARGS + 1 }, (_v, i) => `a${i}`);
    expect(providerUpgradeCommandDraftIssue({ executable: "brew", args })).toMatch(
      /at most 64 arguments/,
    );
  });

  it("reports a draft that exceeds the total character budget", () => {
    const args = Array.from({ length: 8 }, () => "a".repeat(512));
    expect(providerUpgradeCommandDraftIssue({ executable: "brew", args })).toMatch(
      /4096 characters/,
    );
  });
});
