import type { DesktopT3ChatMessageStats } from "@t3tools/contracts";

const LANGUAGE_CLASS_PATTERN = /(?:^|\s)language-([^\s]+)/;
const FENCE_LANGUAGE_PATTERN = /^[a-z][a-z0-9+#._-]{0,20}$/i;
const NON_LANGUAGE_LABELS = new Set([
  "code",
  "copy",
  "copied",
  "download",
  "output",
  "result",
  "text",
  "wrap",
]);
const LOOSE_FENCE_LANGUAGES = new Set([
  "bash",
  "c",
  "c#",
  "c++",
  "cpp",
  "csharp",
  "css",
  "dart",
  "elixir",
  "go",
  "html",
  "java",
  "javascript",
  "js",
  "json",
  "jsx",
  "kotlin",
  "lua",
  "markdown",
  "md",
  "php",
  "python",
  "py",
  "r",
  "ruby",
  "rust",
  "scala",
  "shell",
  "sql",
  "svelte",
  "swift",
  "tsx",
  "typescript",
  "ts",
  "vue",
  "xml",
  "yaml",
  "yml",
  "zig",
  "zsh",
]);

export function normalizeFenceLanguage(value: string | null | undefined): string | null {
  const language = (value ?? "").trim();
  if (!language || !FENCE_LANGUAGE_PATTERN.test(language)) return null;
  if (NON_LANGUAGE_LABELS.has(language.toLowerCase())) return null;
  return language.toLowerCase();
}

export function languageFromClassName(className: string | null | undefined): string | null {
  const match = className?.match(LANGUAGE_CLASS_PATTERN);
  return normalizeFenceLanguage(match?.[1] ?? null);
}

export function languageFromClassList(classList: Iterable<string>): string | null {
  for (const name of classList) {
    if (!name.startsWith("language-")) continue;
    const language = normalizeFenceLanguage(name.slice("language-".length));
    if (language) return language;
  }
  return null;
}

export function isCodeFenceLanguageLabel(value: string | null | undefined): boolean {
  return normalizeFenceLanguage(value) !== null;
}

export function resolveCodeFenceLanguage(input: {
  readonly classNames?: ReadonlyArray<string>;
  readonly dataLanguage?: string | null;
  readonly dataLang?: string | null;
  readonly headerLabel?: string | null;
}): string {
  return (
    languageFromClassList(input.classNames ?? []) ??
    normalizeFenceLanguage(input.dataLanguage) ??
    normalizeFenceLanguage(input.dataLang) ??
    normalizeFenceLanguage(input.headerLabel) ??
    ""
  );
}

export function formatFencedCodeBlock(language: string, codeText: string): string {
  const longestBacktickRun = Math.max(
    0,
    ...Array.from(codeText.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));
  const languageSuffix = language ? language : "";
  return `\n\n${fence}${languageSuffix}\n${codeText}\n${fence}\n\n`;
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/\u200b/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeMarkdown(value: string): string {
  const codeBlocks: string[] = [];
  const prose = value.replace(/(`{3,})[\s\S]*?\1/g, (codeBlock) => {
    const token = `\uE000${codeBlocks.length}\uE001`;
    codeBlocks.push(codeBlock);
    return token;
  });
  return prose
    .replace(/\u200b/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .replace(/\uE000(\d+)\uE001/g, (_token, index: string) => codeBlocks[Number(index)] ?? "");
}

const STAT_VALUE_TEXT = String.raw`(?:\d[\d,]*(?:\.\d+)?\s*[kKmM]?|[-–—]+|n\/a|unknown)`;
const NUMERIC_STAT_VALUE = String.raw`(\d[\d,]*(?:\.\d+)?\s*[kKmM]?)`;
const TOKENS_PER_SECOND_LABEL = String.raw`(?:tok(?:en)?s?\s*\/\s*(?:sec(?:ond)?s?|s)|tokens?\s+per\s+sec(?:ond)?s?)`;
const TIME_TO_FIRST_LABEL = String.raw`(?:ttft|time\s*(?:-|–|—)?\s*to\s*(?:-|–|—)?\s*first)`;
const TIME_STAT_VALUE = String.raw`${STAT_VALUE_TEXT}(?:\s*(?:ms|s|sec(?:ond)?s?))?`;
const NUMERIC_TIME_STAT_VALUE = String.raw`${NUMERIC_STAT_VALUE}(?:\s*(ms|s|sec(?:ond)?s?))?`;
const TOKENS_PER_SECOND_LINE = new RegExp(
  String.raw`^(?:(?:${STAT_VALUE_TEXT})\s*${TOKENS_PER_SECOND_LABEL}|${TOKENS_PER_SECOND_LABEL}(?:\s*(?::|=|-|–|—)\s*|\s+)?(?:${STAT_VALUE_TEXT})?)$`,
  "i",
);
const TOKEN_COUNT_LINE = new RegExp(
  String.raw`^(?:(?:${STAT_VALUE_TEXT})\s+tokens?|tokens?(?:\s*(?::|=|-|–|—)\s*|\s+)?(?:${STAT_VALUE_TEXT})?)$`,
  "i",
);
const TIME_TO_FIRST_LINE = new RegExp(
  String.raw`^(?:(?:${TIME_STAT_VALUE})\s*${TIME_TO_FIRST_LABEL}|${TIME_TO_FIRST_LABEL}(?:\s*(?::|=|-|–|—)\s*|\s+)?(?:${TIME_STAT_VALUE})?)$`,
  "i",
);
const STAT_CHROME_TEXT = /^[\p{L}\p{N}\s.,:/+%()&–—-]+$/u;
const KNOWN_MODEL_LABEL =
  /\b(?:claude|gpt|chatgpt|gemini|grok|deepseek|kimi|llama|mistral|qwen|sonar|command|glm|minimax|mimo|nova|perplexity|cohere|openai|anthropic)\b/i;

type T3ChatStatsField = keyof DesktopT3ChatMessageStats;

export interface ExtractedT3ChatMessageContent {
  readonly text: string;
  readonly stats: DesktopT3ChatMessageStats | null;
}

function compactStatsLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function collapseDuplicatedModelLabel(value: string): string {
  const label = compactStatsLine(value);
  if (label.length < 2 || label.length % 2 !== 0) return label;
  const midpoint = label.length / 2;
  return label.slice(0, midpoint) === label.slice(midpoint) ? label.slice(0, midpoint) : label;
}

function hasDuplicatedModelLabel(value: string): boolean {
  const label = compactStatsLine(value);
  return (
    label.length >= 2 && label.length % 2 === 0 && collapseDuplicatedModelLabel(label) !== label
  );
}

function t3ChatStatsFieldForLine(value: string): T3ChatStatsField | null {
  const line = compactStatsLine(value);
  if (TOKENS_PER_SECOND_LINE.test(line)) return "tokensPerSecond";
  if (TOKEN_COUNT_LINE.test(line)) return "tokenCount";
  if (TIME_TO_FIRST_LINE.test(line)) return "timeToFirstSec";
  return null;
}

function parseStatNumber(value: string | undefined): number | null {
  if (!value) return null;
  const match = value.replace(/[\s,]/g, "").match(/^(\d+(?:\.\d+)?)([km])?$/i);
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  const multiplier =
    match[2]?.toLowerCase() === "k" ? 1_000 : match[2]?.toLowerCase() === "m" ? 1_000_000 : 1;
  const result = numeric * multiplier;
  return Number.isFinite(result) ? result : null;
}

function parseValueAroundLabel(value: string, label: string): number | null {
  const before = new RegExp(String.raw`${NUMERIC_STAT_VALUE}\s*${label}`, "i").exec(value)?.[1];
  const after = new RegExp(
    String.raw`${label}(?:\s*(?::|=|-|–|—)\s*|\s+)${NUMERIC_STAT_VALUE}`,
    "i",
  ).exec(value)?.[1];
  return parseStatNumber(before ?? after);
}

function parseTimeToFirstSeconds(value: string): number | null {
  const before = new RegExp(
    String.raw`${NUMERIC_TIME_STAT_VALUE}\s*${TIME_TO_FIRST_LABEL}`,
    "i",
  ).exec(value);
  const after = new RegExp(
    String.raw`${TIME_TO_FIRST_LABEL}(?:\s*(?::|=|-|–|—)\s*|\s+)${NUMERIC_TIME_STAT_VALUE}`,
    "i",
  ).exec(value);
  const bare = new RegExp(String.raw`^${NUMERIC_TIME_STAT_VALUE}$`, "i").exec(value.trim());
  const match = before ?? after ?? bare;
  const seconds = parseStatNumber(match?.[1]);
  if (seconds === null) return null;
  return match?.[2]?.toLowerCase() === "ms" ? seconds / 1_000 : seconds;
}

function statsModelLabel(value: string, allowGeneric: boolean): string | null {
  const explicit = /^model(?:\s+(?:name|used))?\s*:\s*(.+)$/i.exec(value)?.[1];
  const label = collapseDuplicatedModelLabel(explicit ?? value);
  if (
    !label ||
    label.length > 120 ||
    !STAT_CHROME_TEXT.test(label) ||
    t3ChatStatsFieldForLine(label) !== null
  ) {
    return null;
  }
  if (explicit || KNOWN_MODEL_LABEL.test(label)) return label;
  return allowGeneric && label.split(" ").length <= 7 && !/[.!?]$/.test(label) ? label : null;
}

function stripLeadingAssistantRoleLabel(value: string): string {
  const prefix =
    /^[ \t]*(\*\*)?assistant(?![a-z])(?:\*\*)?(?:[ \t]+(?:\*\*)?reply(?![a-z])(?:\*\*)?)?/i.exec(
      value,
    );
  if (!prefix) return value;

  const phrase = prefix[0];
  const hasReply = /\breply\b/i.test(phrase);
  let end = prefix[0].length;
  const suffix = value.slice(end);
  const colon = /^[ \t]*:/.exec(suffix);
  const hasColon = Boolean(colon);
  const hasLineBreak = /^(?:[ \t]*\r?\n)+/.test(suffix);

  // A bare `Assistant` is only a role label when it stands alone on its line.
  if (!hasReply && !hasColon && !hasLineBreak && suffix.trim().length > 0) return value;

  if (colon) end += colon[0].length;
  // Support a bold wrapper around the full `Assistant Reply:` label without
  // consuming the opening `**` of the response itself.
  if (prefix[1] && colon && !phrase.endsWith("**") && value.slice(end).startsWith("**")) {
    end += 2;
  }
  return value
    .slice(end)
    .replace(/^[ \t]*(?:\r?\n[ \t]*)+/, "")
    .replace(/^[ \t]+/, "");
}

const FLATTENED_TIME_SUFFIX = new RegExp(
  String.raw`^([\s\S]*?)${TIME_TO_FIRST_LABEL}(?:\s*(?::|=|-|–|—)\s*|\s*)(${TIME_STAT_VALUE})$`,
  "i",
);
const FLATTENED_TOKEN_SUFFIX = new RegExp(
  String.raw`^([\s\S]*?)(?:(${STAT_VALUE_TEXT})\s*)?tokens?\s*$`,
  "i",
);
const FLATTENED_TOKENS_PER_SECOND_SUFFIX = new RegExp(
  String.raw`^([\s\S]*?)(?:(${STAT_VALUE_TEXT})\s*)?${TOKENS_PER_SECOND_LABEL}\s*$`,
  "i",
);

interface FlattenedMetricParse {
  readonly prefix: string;
  readonly value: string;
}

function parseFlattenedMetricSuffix(value: string, pattern: RegExp): FlattenedMetricParse | null {
  const match = pattern.exec(value);
  if (!match) return null;
  return { prefix: match[1] ?? "", value: match[2] ?? "" };
}

function trailingStatsModelStart(value: string): number | null {
  const starts: Array<{
    readonly start: number;
    readonly duplicated: boolean;
    readonly known: boolean;
    readonly explicit: boolean;
  }> = [];
  const minimumStart = Math.max(0, value.length - 120);
  for (let start = minimumStart; start < value.length; start += 1) {
    const candidate = value.slice(start);
    const label = statsModelLabel(candidate, true);
    if (!label) continue;
    const duplicated = hasDuplicatedModelLabel(candidate);
    const known = KNOWN_MODEL_LABEL.test(label);
    const explicit = /^model(?:\s+(?:name|used))?\s*:/i.test(candidate);
    const sentenceWords =
      /\b(?:a|an|and|answer|are|can|for|has|in|is|message|model|of|or|output|produce|produces|response|said|says|supports?|text|that|the|to|use|uses|with)\b/i.test(
        label,
      );
    if (!duplicated && !known && !explicit) {
      continue;
    }
    if ((known || explicit) && !duplicated && label.split(" ").length < 2) continue;
    if (sentenceWords && !duplicated) continue;
    starts.push({ start, duplicated, known, explicit });
  }
  const duplicated = starts.find((candidate) => candidate.duplicated);
  const explicit = starts.find((candidate) => candidate.explicit);
  const known = starts.findLast((candidate) => candidate.known);
  return duplicated?.start ?? explicit?.start ?? known?.start ?? starts.at(-1)?.start ?? null;
}

function isMarkdownFenceIndex(value: string, index: number): boolean {
  let inFence = false;
  let offset = 0;
  for (const line of value.split("\n")) {
    if (offset > index) break;
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    offset += line.length + 1;
  }
  return inFence;
}

function extractTrailingFlattenedT3ChatStats(value: string): ExtractedT3ChatMessageContent | null {
  const time = parseFlattenedMetricSuffix(value, FLATTENED_TIME_SUFFIX);
  if (!time) return null;

  let cursor = time.prefix;
  const metricLines = new Map<T3ChatStatsField, string>();
  metricLines.set("timeToFirstSec", time.value);

  const token = parseFlattenedMetricSuffix(cursor, FLATTENED_TOKEN_SUFFIX);
  if (token) {
    cursor = token.prefix;
    metricLines.set("tokenCount", token.value);
  }

  const tokensPerSecond = parseFlattenedMetricSuffix(cursor, FLATTENED_TOKENS_PER_SECOND_SUFFIX);
  if (tokensPerSecond) {
    cursor = tokensPerSecond.prefix;
    metricLines.set("tokensPerSecond", tokensPerSecond.value);
  }

  if (metricLines.size < 2) return null;
  const modelStart = trailingStatsModelStart(cursor);
  if (modelStart === null) return null;
  if (isMarkdownFenceIndex(value, modelStart)) return null;
  const modelSource = cursor.slice(modelStart);
  const modelLabel = statsModelLabel(modelSource, metricLines.size === 3);
  if (!modelLabel) return null;

  const tokensPerSecondValue = metricLines.get("tokensPerSecond");
  const tokenCount = metricLines.get("tokenCount");
  const timeToFirst = metricLines.get("timeToFirstSec");
  return {
    text: normalizeMarkdown(value.slice(0, modelStart)),
    stats: {
      modelLabel,
      tokensPerSecond: tokensPerSecondValue
        ? parseValueAroundLabel(`${tokensPerSecondValue} tok/sec`, TOKENS_PER_SECOND_LABEL)
        : null,
      tokenCount: tokenCount ? parseStatNumber(tokenCount) : null,
      timeToFirstSec: timeToFirst ? parseTimeToFirstSeconds(timeToFirst) : null,
    },
  };
}

function extractTrailingT3ChatStats(value: string): ExtractedT3ChatMessageContent | null {
  const lines = value.split("\n");
  let cursor = lines.length - 1;
  while (cursor >= 0 && !lines[cursor]?.trim()) cursor -= 1;
  const end = cursor;
  const metricLines = new Map<T3ChatStatsField, string>();

  while (cursor >= 0) {
    const line = lines[cursor] ?? "";
    if (!line.trim()) {
      cursor -= 1;
      continue;
    }
    const field = t3ChatStatsFieldForLine(line);
    if (!field || metricLines.has(field)) break;
    metricLines.set(field, line);
    cursor -= 1;
  }

  if (metricLines.size < 2 || end < 0) return extractTrailingFlattenedT3ChatStats(value);
  while (cursor >= 0 && !lines[cursor]?.trim()) cursor -= 1;
  const modelLineStart = lines
    .slice(0, Math.max(0, cursor))
    .reduce((offset, line) => offset + line.length + 1, 0);
  if (isMarkdownFenceIndex(value, modelLineStart)) return null;
  const modelLabel = statsModelLabel(lines[cursor] ?? "", metricLines.size === 3);
  if (!modelLabel) return extractTrailingFlattenedT3ChatStats(value);

  const modelLine = compactStatsLine(lines[cursor] ?? "");
  while (cursor > 0 && compactStatsLine(lines[cursor - 1] ?? "") === modelLine) {
    cursor -= 1;
  }

  const tokensPerSecond = metricLines.get("tokensPerSecond");
  const tokenCount = metricLines.get("tokenCount");
  const timeToFirst = metricLines.get("timeToFirstSec");
  return {
    text: normalizeMarkdown(lines.slice(0, cursor).join("\n")),
    stats: {
      modelLabel,
      tokensPerSecond: tokensPerSecond
        ? parseValueAroundLabel(tokensPerSecond, TOKENS_PER_SECOND_LABEL)
        : null,
      tokenCount: tokenCount ? parseValueAroundLabel(tokenCount, String.raw`tokens?`) : null,
      timeToFirstSec: timeToFirst ? parseTimeToFirstSeconds(timeToFirst) : null,
    },
  };
}

function mergeT3ChatStats(
  current: DesktopT3ChatMessageStats | null,
  next: DesktopT3ChatMessageStats,
): DesktopT3ChatMessageStats {
  return {
    modelLabel: current?.modelLabel || next.modelLabel,
    tokensPerSecond: current?.tokensPerSecond ?? next.tokensPerSecond,
    tokenCount: current?.tokenCount ?? next.tokenCount,
    timeToFirstSec: current?.timeToFirstSec ?? next.timeToFirstSec,
  };
}

function extractAllTrailingT3ChatStats(value: string): ExtractedT3ChatMessageContent {
  let text = value;
  let stats: DesktopT3ChatMessageStats | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const extracted = extractTrailingT3ChatStats(text);
    if (!extracted || extracted.text === text) break;
    if (extracted.stats) {
      stats = stats ? mergeT3ChatStats(stats, extracted.stats) : extracted.stats;
    }
    text = extracted.text;
    if (!extracted.stats) break;
  }
  return { text, stats };
}

function broaderSourceSuffixAfterPreferredBody(preferred: string, broader: string): string | null {
  if (!preferred || broader === preferred || !broader.startsWith(preferred)) return null;
  const suffix = broader.slice(preferred.length);
  if (!suffix || !/^[\s]/.test(suffix)) return null;
  return suffix;
}

/**
 * Extracts native transcript markdown without T3 Chat role and terminal-stat chrome.
 * When the preferred content root omits sibling chrome, `broaderStatsSource` can recover
 * only its terminal stats without replacing the preferred body text.
 */
export function extractT3ChatMessageContent(
  value: string,
  broaderStatsSource?: string,
): ExtractedT3ChatMessageContent {
  const markdown = stripLeadingAssistantRoleLabel(normalizeMarkdown(value));
  const preferred = extractAllTrailingT3ChatStats(markdown);
  const broaderMarkdown = broaderStatsSource
    ? stripLeadingAssistantRoleLabel(normalizeMarkdown(broaderStatsSource))
    : null;
  const broaderSuffix = broaderMarkdown
    ? broaderSourceSuffixAfterPreferredBody(markdown, broaderMarkdown)
    : null;
  const broader =
    broaderMarkdown && broaderSuffix !== null ? extractAllTrailingT3ChatStats(broaderSuffix) : null;

  // A preferred content root can itself look exactly like terminal chrome when
  // a user or assistant intentionally sends a model/metrics string. If the
  // broader card contains that root followed by a separate footer, the broader
  // parse proves the preferred value is body content; only use the sibling
  // footer's structured stats.
  if (broaderMarkdown && broader && broaderSuffix !== null) {
    return { text: markdown, stats: broader.stats };
  }

  if (preferred.stats) {
    // With no distinct broader source there is no evidence that an entirely
    // terminal-shaped preferred value is chrome. Keep that semantic body
    // intact instead of erasing it wholesale. Non-empty prefixes retain the
    // established whole-card footer extraction behavior above.
    return preferred.text ? preferred : { text: markdown, stats: null };
  }

  return { text: preferred.text, stats: broader?.stats ?? null };
}

export function foldLooseCodeLanguageLabels(value: string): string {
  const lines = value.split("\n");
  const output: string[] = [];
  let activeFenceLength = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const fence = line.match(/^(`{3,})([^`]*)$/)?.[1];
    if (activeFenceLength > 0) {
      output.push(line);
      if (fence && fence.length >= activeFenceLength) activeFenceLength = 0;
      continue;
    }

    const rawLanguage = line.trim();
    const language =
      rawLanguage === rawLanguage.toLowerCase() ? normalizeFenceLanguage(rawLanguage) : null;
    let nextIndex = index + 1;
    while (nextIndex < lines.length && !lines[nextIndex]?.trim()) nextIndex += 1;
    const nextFence = lines[nextIndex]?.match(/^(`{3,})$/)?.[1];
    if (language && LOOSE_FENCE_LANGUAGES.has(language) && nextFence) {
      output.push(`${nextFence}${language}`);
      activeFenceLength = nextFence.length;
      index = nextIndex;
      continue;
    }

    output.push(line);
    if (fence) activeFenceLength = fence.length;
  }
  return output.join("\n");
}

function languageFromElementAttributes(element: Element): string | null {
  return (
    languageFromClassList(element.classList) ??
    languageFromClassName(element.getAttribute("class")) ??
    normalizeFenceLanguage(element.getAttribute("data-language")) ??
    normalizeFenceLanguage(element.getAttribute("data-lang"))
  );
}

function extractLanguageLabel(element: Element): string | null {
  if (element.closest("pre,code")) return null;
  if (element.querySelector("pre,code,p,li,table,h1,h2,h3,h4,h5,h6")) return null;
  if (["button", "script", "style", "svg", "a"].includes(element.tagName.toLowerCase())) {
    return null;
  }
  return normalizeFenceLanguage(normalizeText(element.textContent));
}

function findHeaderLanguageLabel(pre: Element): string | null {
  let current: Element = pre;
  for (let depth = 0; depth < 5; depth += 1) {
    const sibling = current.previousElementSibling;
    const direct = sibling ? extractLanguageLabel(sibling) : null;
    if (direct) return direct;
    if (sibling) {
      for (const candidate of Array.from(sibling.querySelectorAll("*"))) {
        const nested = extractLanguageLabel(candidate);
        if (nested) return nested;
      }
    }

    const parent = current.parentElement;
    if (!parent || parent.querySelectorAll("pre").length > 1) break;
    current = parent;
  }
  return null;
}

function resolveLanguageForPre(pre: Element): string {
  const code = pre.querySelector("code") ?? pre;
  return resolveCodeFenceLanguage({
    classNames: [...code.classList, ...pre.classList],
    dataLanguage:
      code.getAttribute("data-language") ??
      pre.getAttribute("data-language") ??
      pre.parentElement?.getAttribute("data-language") ??
      null,
    dataLang:
      code.getAttribute("data-lang") ??
      pre.getAttribute("data-lang") ??
      pre.parentElement?.getAttribute("data-lang") ??
      null,
    headerLabel: findHeaderLanguageLabel(pre),
  });
}

function findAssociatedPre(element: Element): HTMLPreElement | null {
  let current: Element = element;
  for (let depth = 0; depth < 5; depth += 1) {
    const sibling = current.nextElementSibling;
    if (sibling?.tagName.toLowerCase() === "pre") return sibling as HTMLPreElement;
    if (sibling?.querySelectorAll("pre").length === 1) {
      const nested = sibling.querySelector("pre");
      if (nested instanceof HTMLPreElement) return nested;
    }

    const parent: Element | null = current.parentElement;
    if (!parent) break;
    if (parent.tagName.toLowerCase() === "pre") return null;
    if (parent.querySelectorAll("pre").length > 1) break;
    current = parent;
  }
  return null;
}

function isConsumedCodeLanguageChrome(element: Element): boolean {
  const label = extractLanguageLabel(element);
  if (!label) return false;
  const pre = findAssociatedPre(element);
  if (!pre) return false;
  return resolveLanguageForPre(pre) === label;
}

function isCodeBlockWrapper(element: Element): boolean {
  if (
    ["pre", "code", "p", "li", "table", "ul", "ol", "blockquote"].includes(
      element.tagName.toLowerCase(),
    )
  ) {
    return false;
  }
  const pres = element.querySelectorAll(":scope > pre");
  if (pres.length !== 1) return false;
  const pre = pres[0];
  if (!(pre instanceof HTMLPreElement)) return false;
  if (element.querySelector(":scope > p, :scope > ul, :scope > ol, :scope > h1, :scope > h2")) {
    return false;
  }
  return Boolean(findHeaderLanguageLabel(pre) || languageFromElementAttributes(element));
}

function markdownChildren(element: Element): string {
  return Array.from(element.childNodes, markdownNode).join("");
}

function markdownNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof Element)) return "";

  const tag = node.tagName.toLowerCase();
  if (["button", "script", "style", "svg"].includes(tag)) return "";
  if (isConsumedCodeLanguageChrome(node)) return "";
  if (tag === "br") return "\n";
  if (tag === "pre") {
    const code = node.querySelector("code") ?? node;
    const codeText = (code.textContent ?? "").trimEnd();
    return formatFencedCodeBlock(resolveLanguageForPre(node), codeText);
  }
  if (isCodeBlockWrapper(node)) {
    const pre = node.querySelector(":scope > pre");
    return pre ? markdownNode(pre) : "";
  }

  const children = markdownChildren(node);
  if (tag === "code") {
    const longestBacktickRun = Math.max(
      0,
      ...Array.from(children.matchAll(/`+/g), (match) => match[0].length),
    );
    const delimiter = "`".repeat(Math.max(1, longestBacktickRun + 1));
    const padding = /^[` ]|[` ]$/.test(children) ? " " : "";
    return `${delimiter}${padding}${children}${padding}${delimiter}`;
  }
  if (tag === "strong" || tag === "b") return `**${children}**`;
  if (tag === "em" || tag === "i") return `*${children}*`;
  if (tag === "del" || tag === "s") return `~~${children}~~`;
  if (tag === "a") {
    const href = node.getAttribute("href");
    return href ? `[${children}](${href})` : children;
  }
  if (/^h[1-6]$/.test(tag)) {
    return `\n\n${"#".repeat(Number(tag[1]))} ${children.trim()}\n\n`;
  }
  if (tag === "blockquote") {
    return `\n\n${children
      .trim()
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n")}\n\n`;
  }
  if (tag === "li") return `${children.trim()}\n`;
  if (tag === "ul") {
    return `\n${Array.from(node.children)
      .map((child) => `- ${markdownChildren(child).trim()}`)
      .join("\n")}\n`;
  }
  if (tag === "ol") {
    return `\n${Array.from(node.children)
      .map((child, index) => `${index + 1}. ${markdownChildren(child).trim()}`)
      .join("\n")}\n`;
  }
  if (tag === "table") {
    const rows = Array.from(node.querySelectorAll("tr")).map((row) =>
      Array.from(row.querySelectorAll("th,td")).map((cell) =>
        normalizeText(markdownChildren(cell)).replaceAll("|", "\\|").replaceAll("\n", "<br>"),
      ),
    );
    const columnCount = Math.max(0, ...rows.map((row) => row.length));
    if (columnCount === 0) return children;
    const normalizeRow = (row: ReadonlyArray<string>) =>
      `| ${Array.from({ length: columnCount }, (_, index) => row[index] ?? "").join(" | ")} |`;
    return `\n\n${normalizeRow(rows[0] ?? [])}\n${normalizeRow(
      Array.from({ length: columnCount }, () => "---"),
    )}\n${rows.slice(1).map(normalizeRow).join("\n")}\n\n`;
  }
  if (["p", "section", "article"].includes(tag)) return `${children}\n\n`;
  return children;
}

export function serializeElementToMarkdown(element: Element): string {
  return normalizeMarkdown(foldLooseCodeLanguageLabels(markdownChildren(element)));
}

function diagnosticElement(element: Element | null): Record<string, unknown> | null {
  if (!element) return null;
  return {
    tag: element.tagName.toLowerCase(),
    class: element.getAttribute("class"),
    role: element.getAttribute("role"),
    ariaLabel: element.getAttribute("aria-label"),
    dataLanguage: element.getAttribute("data-language"),
    dataLang: element.getAttribute("data-lang"),
    text: normalizeText(element.textContent).slice(0, 300),
    html: element.outerHTML.slice(0, 2_000),
  };
}

export function inspectCodeBlocksForDiagnostics(root: Element): ReadonlyArray<unknown> {
  return Array.from(root.querySelectorAll("pre"))
    .slice(0, 20)
    .map((pre, index) => {
      const ancestors: Array<Record<string, unknown>> = [];
      let current: Element | null = pre;
      for (let depth = 0; current && depth < 7; depth += 1) {
        const descriptor = diagnosticElement(current);
        if (descriptor) {
          ancestors.push({
            depth,
            element: descriptor,
            previousSibling: diagnosticElement(current.previousElementSibling),
          });
        }
        if (current === root) break;
        current = current.parentElement;
      }
      const code = pre.querySelector("code") ?? pre;
      return {
        index,
        resolvedLanguage: resolveLanguageForPre(pre),
        codeClass: code.getAttribute("class"),
        preClass: pre.getAttribute("class"),
        codePreview: (code.textContent ?? "").slice(0, 500),
        ancestors,
      };
    });
}
