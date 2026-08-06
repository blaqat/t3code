import {
  DesktopT3ChatBridgeEvent,
  type DesktopT3ChatBridgeSnapshot,
  type DesktopT3ChatMessage,
  type DesktopT3ChatModel,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export interface T3ChatLaunchInput {
  readonly query: string;
  readonly model: string;
  readonly effort: string;
  readonly search: boolean;
}

export const isDesktopT3ChatBridgeEvent = Schema.is(DesktopT3ChatBridgeEvent);

export function isT3ChatConversationUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.origin === "https://t3.chat" &&
      /^\/(?:chat|c|conversation|thread)\/[^/?#]+/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export function isT3ChatSettingsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === "https://t3.chat" && url.pathname.startsWith("/settings/");
  } catch {
    return false;
  }
}

export function isT3ChatModelSettingsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === "https://t3.chat" && url.pathname.startsWith("/settings/models");
  } catch {
    return false;
  }
}

export function isSameT3ChatPage(left: string, right: string): boolean {
  try {
    const leftUrl = new URL(left);
    const rightUrl = new URL(right);
    return (
      leftUrl.origin === "https://t3.chat" &&
      rightUrl.origin === leftUrl.origin &&
      rightUrl.pathname === leftUrl.pathname
    );
  } catch {
    return false;
  }
}

export function isSameT3ChatLaunch(left: string, right: string): boolean {
  try {
    const leftUrl = new URL(left);
    const rightUrl = new URL(right);
    const parameterNames = ["q", "model", "effort", "search"] as const;
    return (
      leftUrl.origin === "https://t3.chat" &&
      rightUrl.origin === leftUrl.origin &&
      rightUrl.pathname === leftUrl.pathname &&
      parameterNames.every(
        (name) => rightUrl.searchParams.get(name) === leftUrl.searchParams.get(name),
      )
    );
  } catch {
    return false;
  }
}

export function isBlankT3ChatUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.origin === "https://t3.chat" &&
      (url.pathname === "/" || url.pathname === "/new") &&
      !url.searchParams.has("q")
    );
  } catch {
    return false;
  }
}

export function canSendT3ChatMessage(input: {
  readonly prompt: string;
  readonly sending: boolean;
  readonly authenticated: boolean;
  readonly snapshot: DesktopT3ChatBridgeSnapshot;
  readonly activeConversationUrl: string | null;
}): boolean {
  if (!input.prompt.trim() || input.sending || !input.authenticated) return false;
  return input.snapshot.composerAvailable || input.activeConversationUrl !== null;
}

export function buildT3ChatLaunchUrl(input: T3ChatLaunchInput): string {
  const url = new URL("/new", "https://t3.chat");
  url.searchParams.set("q", input.query.trim());
  if (input.model.trim()) url.searchParams.set("model", input.model.trim());
  if (input.effort.trim() && input.effort !== "default") {
    url.searchParams.set("effort", input.effort.trim());
  }
  url.searchParams.set("search", String(input.search));
  return url.href;
}

export function dedupeT3ChatMessages(
  messages: ReadonlyArray<DesktopT3ChatMessage>,
): ReadonlyArray<DesktopT3ChatMessage> {
  const seenIds = new Set<string>();
  const deduped: DesktopT3ChatMessage[] = [];
  for (const message of messages) {
    const text = message.text.trim();
    if (!text || seenIds.has(message.id)) continue;
    const previous = deduped.at(-1);
    if (previous?.role === message.role && previous.text === text) continue;
    seenIds.add(message.id);
    deduped.push({ ...message, text });
  }
  return deduped;
}

/**
 * Guest navigations reset the preload's in-memory model map, so inspect snapshots
 * often return only the model from `?model=`. Keep the baked/fallback catalog as a
 * floor and overlay discovered entries instead of replacing the picker with one model.
 */
export function mergeT3ChatModelCatalog(
  current: ReadonlyArray<DesktopT3ChatModel>,
  incoming: ReadonlyArray<DesktopT3ChatModel>,
  fallback: ReadonlyArray<DesktopT3ChatModel> = [],
): DesktopT3ChatModel[] {
  const byId = new Map<string, DesktopT3ChatModel>();
  for (const model of fallback) byId.set(model.id, model);
  for (const model of current) byId.set(model.id, model);
  for (const model of incoming) byId.set(model.id, model);
  return Array.from(byId.values());
}

export interface T3ChatWebviewPresentation {
  readonly position: "absolute";
  readonly inset: 0;
  readonly width: "100%";
  readonly height: "100%";
  readonly pointerEvents: "auto" | "none";
  readonly visibility: "visible";
  readonly opacity: 0 | 1;
  readonly zIndex: number;
}

export function resolveT3ChatWebviewPresentation(visible: boolean): T3ChatWebviewPresentation {
  if (visible) {
    return {
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      pointerEvents: "auto",
      visibility: "visible",
      opacity: 1,
      zIndex: 10,
    };
  }
  return {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    visibility: "visible",
    opacity: 0,
    zIndex: 0,
  };
}
