/**
 * OpenCode skill discovery (FS + SDK mapping) and send-path `$mention` apply.
 *
 * OpenCode does not honor Codex-style `$name` in prompts; it exposes a native
 * `skill` tool. T3 therefore lists skills in the provider snapshot for `$`
 * menu UX and injects matched SKILL.md bodies on send (same pattern as Cursor).
 *
 * Project roots (earlier wins on name collision):
 * - `<cwd>/.opencode/skills/`
 * - `<cwd>/.claude/skills/`
 * - `<cwd>/.agents/skills/`
 *
 * Global roots:
 * - `~/.config/opencode/skills/`
 * - `~/.claude/skills/`
 * - `~/.agents/skills/`
 */

import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { ServerProviderSkill } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import {
  applyFsSkillMentions,
  collectFsSkillMentions,
  discoverFsSkills,
  discoverFsSkillsWithFs,
  normalizeProjectCwds,
  skillBodyForInjection,
  toServerProviderSkills,
  type DiscoveredFsSkill,
  type FsSkillDiscoveryFs,
} from "./fsSkillDiscovery.ts";

/** Project skill roots per cwd; earlier entries win on name collision. */
const PROJECT_SKILLS_RELS = [
  NodePath.join(".opencode", "skills"),
  NodePath.join(".claude", "skills"),
  NodePath.join(".agents", "skills"),
] as const;

/** Global skill roots under user home; earlier entries win. */
const USER_SKILLS_RELS = [
  NodePath.join(".config", "opencode", "skills"),
  NodePath.join(".claude", "skills"),
  NodePath.join(".agents", "skills"),
] as const;

export type DiscoveredOpenCodeSkill = DiscoveredFsSkill;
export type OpenCodeSkillDiscoveryFs = FsSkillDiscoveryFs;

/** SDK / inventory skill row (loose — soft-fail malformed entries). */
export interface OpenCodeSkillRow {
  readonly name?: string | null;
  readonly description?: string | null;
  readonly location?: string | null;
  readonly content?: string | null;
}

export interface OpenCodeSkillRoots {
  readonly projectCwd?: string | null | undefined;
  readonly additionalProjectCwds?: ReadonlyArray<string | null | undefined>;
  readonly userHome?: string | null | undefined;
}

function trimOptional(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function resolveOpenCodeSkillRoots(input: OpenCodeSkillRoots = {}): {
  readonly projectSkillsDirs: ReadonlyArray<string>;
  readonly userSkillsDirs: ReadonlyArray<string>;
} {
  const projectCwds = normalizeProjectCwds(input.projectCwd, input.additionalProjectCwds);
  const userHome = (input.userHome ?? NodeOS.homedir()).trim() || null;
  return {
    projectSkillsDirs: projectCwds.flatMap((cwd) =>
      PROJECT_SKILLS_RELS.map((rel) => NodePath.join(cwd, rel)),
    ),
    userSkillsDirs: userHome ? USER_SKILLS_RELS.map((rel) => NodePath.join(userHome, rel)) : [],
  };
}

/**
 * Map SDK/inventory skill rows into snapshot skills.
 * Rows missing name or location are skipped.
 */
export function flattenOpenCodeSkillRows(
  skills: ReadonlyArray<OpenCodeSkillRow> | null | undefined,
): ReadonlyArray<ServerProviderSkill> {
  const out: Array<ServerProviderSkill> = [];
  for (const skill of skills ?? []) {
    const name = trimOptional(skill.name);
    const path = trimOptional(skill.location);
    if (!name || !path) {
      continue;
    }
    const description = trimOptional(skill.description);
    out.push({
      name,
      path,
      enabled: true,
      ...(description
        ? {
            description,
            shortDescription:
              description.length > 160 ? `${description.slice(0, 157)}...` : description,
          }
        : {}),
    });
  }
  return out.toSorted((left, right) => left.name.localeCompare(right.name));
}

/**
 * Map SDK skill rows (with content) into apply-ready discovered skills.
 * Skips rows without name/content or over the injection size cap.
 */
export function openCodeSdkSkillsForApply(
  skills: ReadonlyArray<OpenCodeSkillRow> | null | undefined,
): ReadonlyArray<DiscoveredOpenCodeSkill> {
  const out: Array<DiscoveredOpenCodeSkill> = [];
  const seen = new Set<string>();
  for (const skill of skills ?? []) {
    const name = trimOptional(skill.name)?.toLowerCase();
    const path = trimOptional(skill.location) ?? "";
    const content = skill.content;
    if (!name || content == null || seen.has(name)) {
      continue;
    }
    const body = skillBodyForInjection(content);
    if (body === null) {
      continue;
    }
    seen.add(name);
    const description = trimOptional(skill.description);
    out.push({
      name,
      path,
      enabled: true,
      content: body,
      ...(description
        ? {
            description,
            shortDescription:
              description.length > 160 ? `${description.slice(0, 157)}...` : description,
          }
        : {}),
    });
  }
  return out;
}

/**
 * True when the prompt mentions a `$skill` that is not covered by SDK apply rows.
 * Used to decide whether send-path should FS-scan (session cwd + ServerConfig.cwd).
 */
export function openCodeApplyNeedsFsFallback(
  prompt: string,
  sdkSkills: ReadonlyArray<Pick<DiscoveredOpenCodeSkill, "name" | "content" | "enabled">>,
): boolean {
  const mentioned = collectFsSkillMentions(prompt);
  if (mentioned.length === 0) {
    return false;
  }
  const sdkNames = new Set(
    sdkSkills.filter((skill) => skill.enabled !== false).map((skill) => skill.name.toLowerCase()),
  );
  return mentioned.some((name) => !sdkNames.has(name));
}

/**
 * Merge FS + SDK apply rows. SDK wins on name collision so session inventory
 * stays authoritative when both sources have the same skill.
 */
export function mergeOpenCodeSkillsForApply(
  fsSkills: ReadonlyArray<DiscoveredOpenCodeSkill>,
  sdkSkills: ReadonlyArray<DiscoveredOpenCodeSkill>,
): ReadonlyArray<DiscoveredOpenCodeSkill> {
  const byName = new Map<string, DiscoveredOpenCodeSkill>();
  for (const skill of fsSkills) {
    byName.set(skill.name.toLowerCase(), skill);
  }
  for (const skill of sdkSkills) {
    byName.set(skill.name.toLowerCase(), skill);
  }
  return [...byName.values()];
}

export async function discoverOpenCodeSkillsWithFs(
  roots: {
    readonly projectSkillsDirs?: ReadonlyArray<string | null | undefined>;
    readonly userSkillsDirs?: ReadonlyArray<string | null | undefined>;
  },
  fs: OpenCodeSkillDiscoveryFs,
): Promise<ReadonlyArray<DiscoveredOpenCodeSkill>> {
  return discoverFsSkillsWithFs(roots, fs);
}

export const discoverOpenCodeSkills = Effect.fn("discoverOpenCodeSkills")(function* (
  input: OpenCodeSkillRoots = {},
) {
  const roots = resolveOpenCodeSkillRoots(input);
  return yield* discoverFsSkills({
    projectSkillsDirs: roots.projectSkillsDirs,
    userSkillsDirs: roots.userSkillsDirs,
  });
});

export function applyOpenCodeSkillMentions(
  prompt: string,
  skills: ReadonlyArray<Pick<DiscoveredOpenCodeSkill, "name" | "content" | "enabled">>,
): string {
  return applyFsSkillMentions(prompt, skills, { appliedByLabel: "OpenCode" });
}

export { toServerProviderSkills };
