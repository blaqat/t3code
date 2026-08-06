import type { DesktopT3ChatModel } from "@t3tools/contracts";

const MODEL_START_PATTERN = /\{id:`/g;
const MODEL_HEADER_PATTERN =
  /^\{id:`([^`]+)`,aaIdentifier:(?:`[^`]*`|null),name:`([^`]+)`,provider:`([^`]+)`,([\s\S]{0,1000}?)developer:`([^`]+)`/;

function featuresFromChunk(chunk: string): ReadonlyArray<string> {
  const features = chunk.match(/features:new Set\(\[([^\]]*)\]\)/)?.[1] ?? "";
  return Array.from(features.matchAll(/`([^`]+)`/g), (match) => match[1]).filter(
    (feature): feature is string => Boolean(feature),
  );
}

export function parseT3ChatModelCatalog(source: string): ReadonlyArray<DesktopT3ChatModel> {
  const starts = Array.from(source.matchAll(MODEL_START_PATTERN), (match) => match.index);
  const models = new Map<string, DesktopT3ChatModel>();

  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index];
    if (start === undefined) continue;
    const end = starts[index + 1] ?? Math.min(source.length, start + 12_000);
    const chunk = source.slice(start, end);
    const header = chunk.match(MODEL_HEADER_PATTERN);
    const id = header?.[1];
    const label = header?.[2];
    const developer = header?.[5];
    if (!id || !label || !developer) continue;
    if (/legacy:true/.test(chunk) || /disabled:true/.test(chunk)) continue;

    const openRouterId = header[4]?.match(/openrouter:`([^`]+)`/)?.[1] ?? null;
    const shortcutUrl = new URL("/new", "https://t3.chat");
    shortcutUrl.searchParams.set("model", id);
    models.set(id, {
      id,
      label,
      provider: developer,
      openRouterId,
      shortcutUrl: shortcutUrl.href,
      capabilities: featuresFromChunk(chunk),
    });
  }

  return Array.from(models.values());
}
