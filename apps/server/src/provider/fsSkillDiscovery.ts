/**
 * Shared filesystem skill discovery and `$mention` send-path apply.
 *
 * Skills live as `skill-name/SKILL.md` under provider-specific roots.
 * Skill directories may be symlinks (skills-manager / shared installs).
 * Containment is enforced against the resolved skill directory so
 * `SKILL.md` cannot escape the skill package; directory targets outside
 * the skills root are allowed.
 *
 * Composer keeps Codex-style `$name` insert UX. Providers that do not
 * interpret `$name` (Cursor ACP, OpenCode) inject SKILL.md bodies on send.
 */

// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";

import type { ServerProviderSkill } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const SKILL_FILE_NAME = "SKILL.md";

/**
 * Max UTF-8 bytes for a skill body stored/injected after frontmatter strip.
 * Keeps prompts bounded if a skill file is accidentally huge.
 */
export const MAX_FS_SKILL_CONTENT_BYTES = 64 * 1024;

/**
 * `$skill-name` mentions (Codex-style composer insert).
 * Leading lookbehind rejects mid-token / assignment forms like `ENV=$skill`
 * and `pre$skill` (must not be preceded by ident or `=`).
 */
const FS_SKILL_MENTION_RE = /(?<![A-Za-z0-9_=-])\$([a-z0-9]+(?:-[a-z0-9]+)*)\b/gi;

export interface DiscoveredFsSkill {
  readonly name: string;
  readonly path: string;
  readonly enabled: boolean;
  readonly content: string;
  readonly description?: string;
  readonly scope?: string;
  readonly displayName?: string;
  readonly shortDescription?: string;
}

export function isPathInsideRoot(root: string, candidate: string): boolean {
  const relative = NodePath.relative(root, candidate);
  return (
    relative !== ".." && !relative.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relative)
  );
}

/** Strip leading YAML frontmatter; returns body only (trimmed). */
export function stripYamlFrontmatter(content: string): string {
  const normalized = content.replace(/^\uFEFF/, "");
  if (!normalized.startsWith("---")) {
    return normalized.trim();
  }
  const endIdx = normalized.indexOf("\n---", 3);
  if (endIdx === -1) {
    return normalized.trim();
  }
  let bodyStart = endIdx + "\n---".length;
  if (normalized[bodyStart] === "\r") {
    bodyStart += 1;
  }
  if (normalized[bodyStart] === "\n") {
    bodyStart += 1;
  }
  return normalized.slice(bodyStart).trim();
}

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

/** Body suitable for injection, or null when over the size cap. */
export function skillBodyForInjection(content: string): string | null {
  const body = stripYamlFrontmatter(content);
  if (utf8ByteLength(body) > MAX_FS_SKILL_CONTENT_BYTES) {
    return null;
  }
  return body;
}

function normalizeSkillName(raw: string | undefined, fallbackDirName: string): string | null {
  const candidate = (raw?.trim() || fallbackDirName).trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(candidate) || candidate.length > 64) {
    return null;
  }
  return candidate;
}

function parseDescriptionField(frontmatter: string): string | undefined {
  const folded = frontmatter.match(/^description:\s*[>|]-?[ \t]*\r?\n((?:[ \t]+.+\r?\n?)*)/m);
  if (folded?.[1]) {
    const collapsed = folded[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^[ \t]+/, "").trim())
      .filter((line) => line.length > 0)
      .join(" ")
      .trim();
    return collapsed.length > 0 ? collapsed.slice(0, 1024) : undefined;
  }

  const single = frontmatter.match(/^description:\s*(?:>-?\s*)?(.+)$/m);
  if (!single?.[1]) {
    return undefined;
  }
  const value = single[1].trim().replace(/^['"]|['"]$/g, "");
  return value.length > 0 ? value.slice(0, 1024) : undefined;
}

export function parseFsSkillMarkdown(
  raw: string,
  skillPath: string,
  directoryName: string,
  scope?: "user" | "repo",
): DiscoveredFsSkill | null {
  const content = raw.replace(/^\uFEFF/, "");
  let frontmatter = "";
  let body = content;

  if (content.startsWith("---")) {
    const endIdx = content.indexOf("\n---", 3);
    if (endIdx !== -1) {
      frontmatter = content.slice(3, endIdx).replace(/^\r?\n/, "");
      body = stripYamlFrontmatter(content);
    }
  } else {
    body = content.trim();
  }

  const nameFromFm = frontmatter.match(/^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/im)?.[1];
  const name = normalizeSkillName(nameFromFm, directoryName);
  if (!name) {
    return null;
  }

  if (utf8ByteLength(body) > MAX_FS_SKILL_CONTENT_BYTES) {
    return null;
  }

  const description = parseDescriptionField(frontmatter);
  return {
    name,
    path: skillPath,
    enabled: true,
    content: body,
    ...(scope ? { scope } : {}),
    ...(description
      ? {
          description,
          shortDescription:
            description.length > 160 ? `${description.slice(0, 157)}...` : description,
        }
      : {}),
  };
}

export type FsSkillDiscoveryFs = {
  readonly readFile: (path: string) => Promise<string | null>;
  readonly readDirectory: (path: string) => Promise<ReadonlyArray<string> | null>;
  readonly isDirectory: (path: string) => Promise<boolean>;
  readonly join: (...parts: string[]) => string;
  /** Canonicalize path; return null when the path cannot be resolved. */
  readonly realPath?: (path: string) => Promise<string | null>;
  /** `lstat`-based regular-file check (rejects symlinks). Defaults to true. */
  readonly lstatIsRegularFile?: (path: string) => Promise<boolean>;
};

export function normalizeProjectCwds(
  primary: string | null | undefined,
  additional: ReadonlyArray<string | null | undefined> | undefined,
): ReadonlyArray<string> {
  const out: Array<string> = [];
  const seen = new Set<string>();
  for (const raw of [primary, ...(additional ?? [])]) {
    const trimmed = raw?.trim();
    if (!trimmed) {
      continue;
    }
    const resolved = NodePath.resolve(trimmed);
    if (seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

/**
 * Pure scan helper for tests — pass filesystem callbacks.
 * Earlier project roots win on name collision; project wins over user.
 */
export async function discoverFsSkillsWithFs(
  roots: {
    readonly projectSkillsDirs?: ReadonlyArray<string | null | undefined>;
    /** @deprecated Prefer `projectSkillsDirs`. Kept for call-site convenience. */
    readonly projectSkillsDir?: string | null;
    readonly userSkillsDirs?: ReadonlyArray<string | null | undefined>;
    /** @deprecated Prefer `userSkillsDirs`. */
    readonly userSkillsDir?: string | null;
  },
  fs: FsSkillDiscoveryFs,
): Promise<ReadonlyArray<DiscoveredFsSkill>> {
  const discovered: Array<DiscoveredFsSkill> = [];
  const seenNames = new Set<string>();
  const realPath = fs.realPath ?? (async (path: string) => path);
  const lstatIsRegularFile = fs.lstatIsRegularFile ?? (async () => true);

  const scanRoot = async (skillsRoot: string | null | undefined, scope: "user" | "repo") => {
    if (!skillsRoot) {
      return;
    }
    const realSkillsRoot = await realPath(skillsRoot);
    if (!realSkillsRoot) {
      return;
    }
    const entries = await fs.readDirectory(skillsRoot);
    if (!entries) {
      return;
    }

    for (const entryName of entries) {
      if (entryName.startsWith(".")) {
        continue;
      }
      const skillDir = fs.join(skillsRoot, entryName);
      if (!(await fs.isDirectory(skillDir))) {
        continue;
      }
      // Allow skills-manager style directory symlinks whose target lives
      // outside the skills root. Contain SKILL.md to the resolved skill dir.
      const realSkillDir = await realPath(skillDir);
      if (!realSkillDir) {
        continue;
      }
      const skillPath = fs.join(skillDir, SKILL_FILE_NAME);
      if (!(await lstatIsRegularFile(skillPath))) {
        continue;
      }
      const realSkillPath = await realPath(skillPath);
      if (!realSkillPath || !isPathInsideRoot(realSkillDir, realSkillPath)) {
        continue;
      }
      const raw = await fs.readFile(realSkillPath);
      if (raw === null) {
        continue;
      }
      const skill = parseFsSkillMarkdown(raw, realSkillPath, entryName, scope);
      if (!skill || seenNames.has(skill.name)) {
        continue;
      }
      seenNames.add(skill.name);
      discovered.push(skill);
    }
  };

  const projectDirs = [
    ...(roots.projectSkillsDirs ?? []),
    ...(roots.projectSkillsDir ? [roots.projectSkillsDir] : []),
  ];
  const userDirs = [
    ...(roots.userSkillsDirs ?? []),
    ...(roots.userSkillsDir ? [roots.userSkillsDir] : []),
  ];
  for (const projectDir of projectDirs) {
    await scanRoot(projectDir, "repo");
  }
  for (const userDir of userDirs) {
    await scanRoot(userDir, "user");
  }

  return discovered;
}

export function toServerProviderSkills(
  skills: ReadonlyArray<DiscoveredFsSkill>,
): ReadonlyArray<ServerProviderSkill> {
  return skills.map((skill) => ({
    name: skill.name,
    path: skill.path,
    enabled: skill.enabled,
    ...(skill.description ? { description: skill.description } : {}),
    ...(skill.scope ? { scope: skill.scope } : {}),
    ...(skill.displayName ? { displayName: skill.displayName } : {}),
    ...(skill.shortDescription ? { shortDescription: skill.shortDescription } : {}),
  }));
}

export const discoverFsSkills = Effect.fn("discoverFsSkills")(function* (roots: {
  readonly projectSkillsDirs?: ReadonlyArray<string | null | undefined>;
  readonly userSkillsDirs?: ReadonlyArray<string | null | undefined>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const pathApi = yield* Path.Path;

  const readFile = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(
      Effect.map((value) => value as string | null),
      Effect.orElseSucceed(() => null),
    );

  const readDirectory = (dirPath: string) =>
    fileSystem.readDirectory(dirPath).pipe(
      Effect.map((entries) => entries as ReadonlyArray<string> | null),
      Effect.orElseSucceed(() => null),
    );

  const isDirectory = (dirPath: string) =>
    fileSystem.stat(dirPath).pipe(
      Effect.map((stat) => stat.type === "Directory"),
      Effect.orElseSucceed(() => false),
    );

  const realPath = (filePath: string) =>
    fileSystem.realPath(filePath).pipe(Effect.orElseSucceed(() => null as string | null));

  const lstatIsRegularFile = (filePath: string) =>
    Effect.promise(() =>
      NodeFS.lstat(filePath)
        .then((stat) => stat.isFile())
        .catch(() => false),
    );

  const discovered: Array<DiscoveredFsSkill> = [];
  const seenNames = new Set<string>();

  const scanRoot = (skillsRoot: string | null | undefined, scope: "user" | "repo") =>
    Effect.gen(function* () {
      if (!skillsRoot) {
        return;
      }
      const realSkillsRoot = yield* realPath(skillsRoot);
      if (!realSkillsRoot) {
        return;
      }
      const entries = yield* readDirectory(skillsRoot);
      if (!entries) {
        return;
      }
      for (const entryName of entries) {
        if (entryName.startsWith(".")) {
          continue;
        }
        const skillDir = pathApi.join(skillsRoot, entryName);
        if (!(yield* isDirectory(skillDir))) {
          continue;
        }
        // Allow skills-manager style directory symlinks whose target lives
        // outside the skills root. Contain SKILL.md to the resolved skill dir.
        const realSkillDir = yield* realPath(skillDir);
        if (!realSkillDir) {
          continue;
        }
        const skillPath = pathApi.join(skillDir, SKILL_FILE_NAME);
        if (!(yield* lstatIsRegularFile(skillPath))) {
          continue;
        }
        const realSkillPath = yield* realPath(skillPath);
        if (!realSkillPath || !isPathInsideRoot(realSkillDir, realSkillPath)) {
          continue;
        }
        const raw = yield* readFile(realSkillPath);
        if (raw === null) {
          continue;
        }
        const skill = parseFsSkillMarkdown(raw, realSkillPath, entryName, scope);
        if (!skill || seenNames.has(skill.name)) {
          continue;
        }
        seenNames.add(skill.name);
        discovered.push(skill);
      }
    });

  for (const projectDir of roots.projectSkillsDirs ?? []) {
    yield* scanRoot(projectDir, "repo");
  }
  for (const userDir of roots.userSkillsDirs ?? []) {
    yield* scanRoot(userDir, "user");
  }
  return discovered;
});

export function collectFsSkillMentions(prompt: string): ReadonlyArray<string> {
  const names: Array<string> = [];
  const seen = new Set<string>();
  for (const match of prompt.matchAll(FS_SKILL_MENTION_RE)) {
    const name = match[1]?.toLowerCase();
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    names.push(name);
  }
  return names;
}

function formatInjectedSkillBlock(
  skill: Pick<DiscoveredFsSkill, "name" | "content">,
  appliedByLabel: string,
): string {
  const body = skillBodyForInjection(skill.content) ?? "";
  return [`Skill \`${skill.name}\` (applied by T3 Code for ${appliedByLabel}):`, "", body].join(
    "\n",
  );
}

/**
 * Expand Codex-style `$skill` mentions into SKILL.md body injections.
 * Unknown mentions are left unchanged.
 */
export function applyFsSkillMentions(
  prompt: string,
  skills: ReadonlyArray<Pick<DiscoveredFsSkill, "name" | "content" | "enabled">>,
  options: { readonly appliedByLabel: string },
): string {
  if (!prompt.includes("$")) {
    return prompt;
  }

  const byName = new Map(
    skills
      .filter((skill) => skill.enabled !== false)
      .map((skill) => [skill.name.toLowerCase(), skill] as const),
  );
  if (byName.size === 0) {
    return prompt;
  }

  const mentioned = collectFsSkillMentions(prompt);
  const applied: Array<Pick<DiscoveredFsSkill, "name" | "content">> = [];
  for (const name of mentioned) {
    const skill = byName.get(name);
    if (!skill) {
      continue;
    }
    const body = skillBodyForInjection(skill.content);
    if (body === null) {
      continue;
    }
    applied.push({ name: skill.name, content: body });
  }
  if (applied.length === 0) {
    return prompt;
  }

  const appliedNames = new Set(applied.map((skill) => skill.name.toLowerCase()));
  const withoutMentions = prompt
    .replace(FS_SKILL_MENTION_RE, (full, name: string) =>
      appliedNames.has(name.toLowerCase()) ? "" : full,
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

  const blocks = applied
    .map((skill) => formatInjectedSkillBlock(skill, options.appliedByLabel))
    .join("\n\n---\n\n");
  if (!withoutMentions) {
    return blocks;
  }
  return `${blocks}\n\n---\n\n${withoutMentions}`;
}
