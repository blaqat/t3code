/**
 * Cursor filesystem skill discovery and send-path apply.
 *
 * Cursor skills live as `skill-name/SKILL.md` under:
 * - Project: `<cwd>/.cursor/skills/` and `<cwd>/.agents/skills/`
 * - User: `~/.cursor/skills/`
 *
 * Do not scan `~/.cursor/skills-cursor/` (Cursor built-ins).
 *
 * Skill directories may be symlinks (skills-manager / shared skill installs).
 * Containment is enforced against the resolved skill directory so
 * `SKILL.md` cannot escape the skill package; directory targets outside
 * the skills root are allowed.
 *
 * Composer keeps Codex-style `$name` insert UX. Codex interprets `$name` itself;
 * Cursor ACP does not. On send, T3 expands matched `$skill` tokens by injecting
 * the skill's SKILL.md body into the ACP prompt text (Cursor-native `/name`
 * under ACP is not guaranteed, so content injection is the apply path).
 */

import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";

import {
  applyFsSkillMentions,
  collectFsSkillMentions,
  discoverFsSkills,
  discoverFsSkillsWithFs,
  isPathInsideRoot,
  MAX_FS_SKILL_CONTENT_BYTES,
  normalizeProjectCwds,
  parseFsSkillMarkdown,
  skillBodyForInjection,
  stripYamlFrontmatter,
  toServerProviderSkills,
  type DiscoveredFsSkill,
  type FsSkillDiscoveryFs,
} from "./fsSkillDiscovery.ts";

export { isPathInsideRoot, skillBodyForInjection, stripYamlFrontmatter, toServerProviderSkills };

/** Project skill roots per cwd; earlier entries win on name collision. */
const PROJECT_SKILLS_RELS = [
  NodePath.join(".cursor", "skills"),
  NodePath.join(".agents", "skills"),
] as const;
const USER_SKILLS_REL = NodePath.join(".cursor", "skills");

/** @deprecated Prefer MAX_FS_SKILL_CONTENT_BYTES; kept for Cursor call sites/tests. */
export const MAX_CURSOR_SKILL_CONTENT_BYTES = MAX_FS_SKILL_CONTENT_BYTES;

export type DiscoveredCursorSkill = DiscoveredFsSkill;
export type CursorSkillDiscoveryFs = FsSkillDiscoveryFs;

export interface CursorSkillRoots {
  /**
   * Primary project cwd (session/thread cwd on send-apply).
   * Scanned first so worktree-local skills win on name collision.
   */
  readonly projectCwd?: string | null | undefined;
  /**
   * Extra project roots scanned after `projectCwd`.
   * Send-apply passes `ServerConfig.cwd` here so `$` menu skills (provider
   * snapshot, process-wide) still resolve when session cwd diverges
   * (worktree/thread). Deduped against `projectCwd` after path resolve.
   */
  readonly additionalProjectCwds?: ReadonlyArray<string | null | undefined>;
  readonly userHome?: string | null | undefined;
}

export function resolveCursorSkillRoots(input: CursorSkillRoots = {}): {
  /** Ordered project skill dirs (primary first). Empty when no project cwd. */
  readonly projectSkillsDirs: ReadonlyArray<string>;
  readonly userSkillsDir: string | null;
} {
  const projectCwds = normalizeProjectCwds(input.projectCwd, input.additionalProjectCwds);
  const userHome = (input.userHome ?? NodeOS.homedir()).trim() || null;
  return {
    projectSkillsDirs: projectCwds.flatMap((cwd) =>
      PROJECT_SKILLS_RELS.map((rel) => NodePath.join(cwd, rel)),
    ),
    userSkillsDir: userHome ? NodePath.join(userHome, USER_SKILLS_REL) : null,
  };
}

export function parseCursorSkillMarkdown(
  raw: string,
  skillPath: string,
  directoryName: string,
  scope?: "user" | "repo",
): DiscoveredCursorSkill | null {
  return parseFsSkillMarkdown(raw, skillPath, directoryName, scope);
}

export async function discoverCursorSkillsWithFs(
  roots: {
    readonly projectSkillsDirs?: ReadonlyArray<string | null | undefined>;
    /** @deprecated Prefer `projectSkillsDirs`. Kept for call-site convenience. */
    readonly projectSkillsDir?: string | null;
    readonly userSkillsDir?: string | null;
  },
  fs: CursorSkillDiscoveryFs,
): Promise<ReadonlyArray<DiscoveredCursorSkill>> {
  return discoverFsSkillsWithFs(
    {
      ...(roots.projectSkillsDirs !== undefined
        ? { projectSkillsDirs: roots.projectSkillsDirs }
        : {}),
      ...(roots.projectSkillsDir !== undefined ? { projectSkillsDir: roots.projectSkillsDir } : {}),
      ...(roots.userSkillsDir !== undefined ? { userSkillsDir: roots.userSkillsDir } : {}),
    },
    fs,
  );
}

export const discoverCursorSkills = Effect.fn("discoverCursorSkills")(function* (
  input: CursorSkillRoots = {},
) {
  const roots = resolveCursorSkillRoots(input);
  return yield* discoverFsSkills({
    projectSkillsDirs: roots.projectSkillsDirs,
    userSkillsDirs: roots.userSkillsDir ? [roots.userSkillsDir] : [],
  });
});

export function collectCursorSkillMentions(prompt: string): ReadonlyArray<string> {
  return collectFsSkillMentions(prompt);
}

/**
 * Expand Codex-style `$skill` mentions into SKILL.md body injections.
 * Unknown mentions are left unchanged.
 */
export function applyCursorSkillMentions(
  prompt: string,
  skills: ReadonlyArray<Pick<DiscoveredCursorSkill, "name" | "content" | "enabled">>,
): string {
  return applyFsSkillMentions(prompt, skills, { appliedByLabel: "Cursor ACP" });
}
