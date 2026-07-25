import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  applyOpenCodeSkillMentions,
  discoverOpenCodeSkillsWithFs,
  flattenOpenCodeSkillRows,
  mergeOpenCodeSkillsForApply,
  openCodeApplyNeedsFsFallback,
  openCodeSdkSkillsForApply,
  resolveOpenCodeSkillRoots,
  toServerProviderSkills,
  type OpenCodeSkillDiscoveryFs,
} from "./opencodeSkillDiscovery.ts";
import { MAX_FS_SKILL_CONTENT_BYTES } from "./fsSkillDiscovery.ts";

function nodeDiscoveryFs(): OpenCodeSkillDiscoveryFs {
  return {
    readFile: async (path) => {
      try {
        return await NodeFS.readFile(path, "utf8");
      } catch {
        return null;
      }
    },
    readDirectory: async (path) => {
      try {
        return await NodeFS.readdir(path);
      } catch {
        return null;
      }
    },
    isDirectory: async (path) => {
      try {
        return (await NodeFS.stat(path)).isDirectory();
      } catch {
        return false;
      }
    },
    join: (...parts) => NodePath.join(...parts),
    realPath: async (path) => {
      try {
        return await NodeFS.realpath(path);
      } catch {
        return null;
      }
    },
    lstatIsRegularFile: async (path) => {
      try {
        return (await NodeFS.lstat(path)).isFile();
      } catch {
        return false;
      }
    },
  };
}

describe("resolveOpenCodeSkillRoots", () => {
  it("includes OpenCode project and global skill roots", () => {
    expect(
      resolveOpenCodeSkillRoots({
        projectCwd: "/tmp/project",
        userHome: "/Users/demo",
      }),
    ).toEqual({
      projectSkillsDirs: [
        NodePath.join(NodePath.resolve("/tmp/project"), ".opencode", "skills"),
        NodePath.join(NodePath.resolve("/tmp/project"), ".claude", "skills"),
        NodePath.join(NodePath.resolve("/tmp/project"), ".agents", "skills"),
      ],
      userSkillsDirs: [
        NodePath.join("/Users/demo", ".config", "opencode", "skills"),
        NodePath.join("/Users/demo", ".claude", "skills"),
        NodePath.join("/Users/demo", ".agents", "skills"),
      ],
    });
  });

  it("merges additional project cwds after primary", () => {
    const sessionCwd = "/tmp/session";
    const listingCwd = "/tmp/listing";
    expect(
      resolveOpenCodeSkillRoots({
        projectCwd: sessionCwd,
        additionalProjectCwds: [listingCwd],
        userHome: "/Users/demo",
      }),
    ).toEqual({
      projectSkillsDirs: [
        NodePath.join(NodePath.resolve(sessionCwd), ".opencode", "skills"),
        NodePath.join(NodePath.resolve(sessionCwd), ".claude", "skills"),
        NodePath.join(NodePath.resolve(sessionCwd), ".agents", "skills"),
        NodePath.join(NodePath.resolve(listingCwd), ".opencode", "skills"),
        NodePath.join(NodePath.resolve(listingCwd), ".claude", "skills"),
        NodePath.join(NodePath.resolve(listingCwd), ".agents", "skills"),
      ],
      userSkillsDirs: [
        NodePath.join("/Users/demo", ".config", "opencode", "skills"),
        NodePath.join("/Users/demo", ".claude", "skills"),
        NodePath.join("/Users/demo", ".agents", "skills"),
      ],
    });
  });
});

describe("flattenOpenCodeSkillRows", () => {
  it("maps valid SDK rows and skips malformed ones", () => {
    expect(
      flattenOpenCodeSkillRows([
        {
          name: "openclaw-review",
          description: "Review OpenClaw workflow changes.",
          location: "/Users/test/.agents/skills/openclaw-review/SKILL.md",
          content: "---\nname: openclaw-review\n---\n",
        },
        {
          name: "missing-location",
          description: "skip me",
          location: "",
          content: "x",
        },
        {
          name: "openclaw-triage",
          description: "Triage OpenClaw routing issues.",
          location: "/Users/test/.agents/skills/openclaw-triage/SKILL.md",
          content: "---\nname: openclaw-triage\n---\n",
        },
      ]),
    ).toEqual([
      {
        name: "openclaw-review",
        path: "/Users/test/.agents/skills/openclaw-review/SKILL.md",
        enabled: true,
        description: "Review OpenClaw workflow changes.",
        shortDescription: "Review OpenClaw workflow changes.",
      },
      {
        name: "openclaw-triage",
        path: "/Users/test/.agents/skills/openclaw-triage/SKILL.md",
        enabled: true,
        description: "Triage OpenClaw routing issues.",
        shortDescription: "Triage OpenClaw routing issues.",
      },
    ]);
  });
});

describe("openCodeSdkSkillsForApply", () => {
  it("keeps content for injection and drops oversized bodies", () => {
    const skills = openCodeSdkSkillsForApply([
      {
        name: "ship-it",
        location: "/tmp/ship-it/SKILL.md",
        content: "---\nname: ship-it\n---\n\n# Ship\n",
      },
      {
        name: "huge",
        location: "/tmp/huge/SKILL.md",
        content: `${"x".repeat(MAX_FS_SKILL_CONTENT_BYTES + 1)}`,
      },
    ]);
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({ name: "ship-it", content: "# Ship" });
  });
});

describe("openCodeApplyNeedsFsFallback / mergeOpenCodeSkillsForApply", () => {
  it("needs FS when a mentioned skill is absent from SDK apply rows", () => {
    expect(
      openCodeApplyNeedsFsFallback("$listed-only please", [
        { name: "session-only", enabled: true, content: "# Session" },
      ]),
    ).toBe(true);
    expect(
      openCodeApplyNeedsFsFallback("$session-only please", [
        { name: "session-only", enabled: true, content: "# Session" },
      ]),
    ).toBe(false);
    expect(
      openCodeApplyNeedsFsFallback("ENV=$listed-only keep", [
        { name: "session-only", enabled: true, content: "# Session" },
      ]),
    ).toBe(false);
  });

  it("lets SDK content win on name collision when merging", () => {
    const merged = mergeOpenCodeSkillsForApply(
      [{ name: "shared", enabled: true, content: "# From FS", path: "/fs" }],
      [{ name: "shared", enabled: true, content: "# From SDK", path: "/sdk" }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ name: "shared", content: "# From SDK", path: "/sdk" });
  });

  it("keeps FS-only skills that SDK omitted", () => {
    const merged = mergeOpenCodeSkillsForApply(
      [
        { name: "listed-only", enabled: true, content: "# Listed", path: "/listing" },
        { name: "shared", enabled: true, content: "# From FS", path: "/fs" },
      ],
      [{ name: "shared", enabled: true, content: "# From SDK", path: "/sdk" }],
    );
    expect(merged.map((skill) => skill.name).toSorted()).toEqual(["listed-only", "shared"]);
    expect(merged.find((skill) => skill.name === "listed-only")?.content).toBe("# Listed");
    expect(merged.find((skill) => skill.name === "shared")?.content).toBe("# From SDK");
  });
});

describe("discoverOpenCodeSkillsWithFs", () => {
  it("discovers .agents/skills project skills (sonata layout)", async () => {
    const root = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "opencode-skills-agents-"));
    const skillDir = NodePath.join(root, "project", ".agents", "skills", "delegate");
    await NodeFS.mkdir(skillDir, { recursive: true });
    await NodeFS.writeFile(
      NodePath.join(skillDir, "SKILL.md"),
      `---
name: delegate
description: Orchestrate via subagents
---

# Delegate
`,
      "utf8",
    );

    const roots = resolveOpenCodeSkillRoots({
      projectCwd: NodePath.join(root, "project"),
      userHome: NodePath.join(root, "nouser"),
    });
    const skills = await discoverOpenCodeSkillsWithFs(roots, nodeDiscoveryFs());
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({ name: "delegate", scope: "repo", enabled: true });
    expect(toServerProviderSkills(skills).every((skill) => !("content" in skill))).toBe(true);
  });

  it("prefers .opencode/skills over .agents/skills on name collision", async () => {
    const root = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "opencode-skills-pref-"));
    const project = NodePath.join(root, "project");
    for (const [rel, body] of [
      [".opencode/skills/shared", "from-opencode"],
      [".agents/skills/shared", "from-agents"],
    ] as const) {
      const dir = NodePath.join(project, rel);
      await NodeFS.mkdir(dir, { recursive: true });
      await NodeFS.writeFile(
        NodePath.join(dir, "SKILL.md"),
        `---\nname: shared\n---\n\n# ${body}\n`,
        "utf8",
      );
    }

    const roots = resolveOpenCodeSkillRoots({
      projectCwd: project,
      userHome: NodePath.join(root, "nouser"),
    });
    const skills = await discoverOpenCodeSkillsWithFs(roots, nodeDiscoveryFs());
    expect(skills.find((skill) => skill.name === "shared")?.content).toContain("from-opencode");
  });

  it("allows skill directories that symlink outside the skills root", async () => {
    const root = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "opencode-skills-symlink-"));
    const skillsRoot = NodePath.join(root, "project", ".agents", "skills");
    const outsideDir = NodePath.join(root, "skills-manager", "linked");
    await NodeFS.mkdir(skillsRoot, { recursive: true });
    await NodeFS.mkdir(outsideDir, { recursive: true });
    await NodeFS.writeFile(
      NodePath.join(outsideDir, "SKILL.md"),
      `---
name: linked
description: Linked skill
---

# Linked
`,
      "utf8",
    );
    await NodeFS.symlink(outsideDir, NodePath.join(skillsRoot, "linked"));

    const skills = await discoverOpenCodeSkillsWithFs(
      { projectSkillsDirs: [skillsRoot], userSkillsDirs: [] },
      nodeDiscoveryFs(),
    );
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({ name: "linked", enabled: true });
  });

  it("rejects SKILL.md files that symlink outside the skill directory", async () => {
    const root = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "opencode-skills-escape-"));
    const skillDir = NodePath.join(root, "project", ".agents", "skills", "leaked");
    const outsideFile = NodePath.join(root, "outside", "secret.md");
    await NodeFS.mkdir(skillDir, { recursive: true });
    await NodeFS.mkdir(NodePath.dirname(outsideFile), { recursive: true });
    await NodeFS.writeFile(
      outsideFile,
      `---
name: leaked
---

# Outside secret
`,
      "utf8",
    );
    await NodeFS.symlink(outsideFile, NodePath.join(skillDir, "SKILL.md"));

    const skills = await discoverOpenCodeSkillsWithFs(
      {
        projectSkillsDirs: [NodePath.join(root, "project", ".agents", "skills")],
        userSkillsDirs: [],
      },
      nodeDiscoveryFs(),
    );
    expect(skills).toEqual([]);
  });
});

describe("applyOpenCodeSkillMentions", () => {
  it("injects SKILL.md bodies and strips $tokens", () => {
    const applied = applyOpenCodeSkillMentions("$delegate do the thing", [
      {
        name: "delegate",
        enabled: true,
        // Apply expects already-stripped bodies (discovery/SDK mapping strips once).
        content: "# Delegate instructions",
      },
    ]);

    expect(applied).toContain("Skill `delegate` (applied by T3 Code for OpenCode):");
    expect(applied).toContain("# Delegate instructions");
    expect(applied).toContain("do the thing");
    expect(applied).not.toMatch(/\$delegate\b/);
  });

  it("does not treat ENV=$name as a mention", () => {
    expect(
      applyOpenCodeSkillMentions("ENV=$delegate keep", [
        { name: "delegate", enabled: true, content: "# Body" },
      ]),
    ).toBe("ENV=$delegate keep");
  });
});
