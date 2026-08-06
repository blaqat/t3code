// @effect-diagnostics globalDate:off - This isolated Electron preload does not run inside an Effect runtime.
// @effect-diagnostics globalFetch:off - The sandboxed preload fetches T3 Chat's same-origin asset.
import { ipcRenderer } from "electron";
import type {
  DesktopT3ChatBridgeEvent,
  DesktopT3ChatBridgeSnapshot,
  DesktopT3ChatConversation,
  DesktopT3ChatMessage,
  DesktopT3ChatMessageRole,
  DesktopT3ChatModel,
} from "@t3tools/contracts";

import { pickConversationTitle, pickConversationTitleCandidate } from "./T3ChatDiscovery.ts";
import {
  extractT3ChatMessageContent,
  inspectCodeBlocksForDiagnostics,
  serializeElementToMarkdown,
} from "./T3ChatMarkdown.ts";
import {
  classifyT3ChatMessageCandidate,
  retainT3ChatMessageCandidates,
  type T3ChatMessageCandidateKind,
} from "./T3ChatMessageCandidates.ts";
import { parseT3ChatModelCatalog } from "./T3ChatModelCatalog.ts";
import {
  isT3ChatBridgeCommand,
  isT3ChatModelShortcutActionLabel,
  T3_CHAT_BRIDGE_COMMAND_CHANNEL,
  T3_CHAT_BRIDGE_EVENT_CHANNEL,
  T3_CHAT_ORIGIN,
} from "./T3ChatProtocol.ts";
const MESSAGE_SELECTOR = [
  "[data-message-id]",
  "[data-message-role]",
  "[data-author]",
  '[data-testid^="message-"]',
  '[data-testid*="message"]',
  '[data-testid*="chat-message"]',
  "main article",
].join(",");
const MESSAGE_CONTENT_SELECTOR = [
  "[data-message-content]",
  '[data-testid*="message-content"]',
  ".prose",
  '[data-testid*="markdown"]',
  '[class*="markdown"]',
  '[data-testid*="content"]',
].join(",");
const COMPOSER_SELECTORS = [
  'textarea[placeholder*="message" i]',
  'textarea[placeholder*="ask" i]',
  "main textarea",
  'main [contenteditable="true"][role="textbox"]',
  'main [contenteditable="true"]',
] as const;
const CONVERSATION_PATH_PATTERN = /^\/(?:chat|c|conversation|thread)\/([^/?#]+)/i;

let observer: MutationObserver | null = null;
let scheduledFrame: number | null = null;
let lastSerializedSnapshot = "";
const discoveredModels = new Map<string, DesktopT3ChatModel>();
const discoveredConversations = new Map<string, DesktopT3ChatConversation>();
const bridgeTrace: Array<{ readonly at: string; readonly step: string; readonly detail: unknown }> =
  [];

function trace(step: string, detail: unknown = null): void {
  bridgeTrace.push({ at: new Date().toISOString(), step, detail });
  if (bridgeTrace.length > 100) bridgeTrace.splice(0, bridgeTrace.length - 100);
}

function isT3ChatPage(): boolean {
  return location.origin === T3_CHAT_ORIGIN;
}

function sendEvent(event: DesktopT3ChatBridgeEvent): void {
  ipcRenderer.sendToHost(T3_CHAT_BRIDGE_EVENT_CHANNEL, event);
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/\u200b/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function messageContentRoot(element: Element): Element {
  if (element.matches(MESSAGE_CONTENT_SELECTOR)) return element;
  return element.querySelector<HTMLElement>(MESSAGE_CONTENT_SELECTOR) ?? element;
}

function serializedElementText(element: Element): string {
  const markdown = serializeElementToMarkdown(element);
  return (
    markdown ||
    normalizeText(element instanceof HTMLElement ? element.innerText : element.textContent)
  );
}

function explicitRole(element: Element): DesktopT3ChatMessageRole | null {
  const roleHint = [
    element.getAttribute("data-message-role"),
    element.getAttribute("data-role"),
    element.getAttribute("data-author"),
    element.getAttribute("data-message-author-role"),
    element.getAttribute("aria-label"),
    element.getAttribute("data-testid"),
  ]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .toLowerCase();

  if (/\b(user|human|you)\b/.test(roleHint)) return "user";
  if (/\b(assistant|model|ai)\b/.test(roleHint)) return "assistant";

  const actionLabels = Array.from(element.querySelectorAll<HTMLElement>("button,[role=button]"))
    .map((node) => `${node.getAttribute("aria-label") ?? ""} ${node.title} ${node.innerText}`)
    .join(" ")
    .toLowerCase();
  if (/\b(copy response|regenerate|retry response)\b/.test(actionLabels)) return "assistant";
  if (/\b(edit message|edit prompt)\b/.test(actionLabels)) return "user";
  return null;
}

function stableMessageId(element: Element, index: number): string {
  const explicitId =
    element.getAttribute("data-message-id") ?? element.getAttribute("data-id") ?? element.id ?? "";
  if (explicitId.trim()) return explicitId.trim();
  return `dom-${index}`;
}

function candidateActionLabels(element: Element): string {
  return [element, ...Array.from(element.querySelectorAll<HTMLElement>("button,[role=button]"))]
    .map(
      (node) =>
        `${node.getAttribute("aria-label") ?? ""} ${node.getAttribute("title") ?? ""} ${
          node.textContent ?? ""
        }`,
    )
    .join(" ");
}

function classifyMessageCandidate(
  element: Element,
  text: string,
  content: Element,
): T3ChatMessageCandidateKind {
  return classifyT3ChatMessageCandidate({
    text,
    attributes: [
      element.id,
      element.getAttribute("data-id"),
      element.getAttribute("data-message-id"),
      element.getAttribute("data-testid"),
    ],
    roleHints: [
      element.getAttribute("role"),
      element.getAttribute("data-role"),
      element.getAttribute("data-message-role"),
      element.getAttribute("data-author"),
      element.getAttribute("data-message-author-role"),
    ],
    labelHints: [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("class"),
    ],
    actionLabels: candidateActionLabels(element),
    isMainArticle: element.matches("main article"),
    hasMessageContent: content !== element,
    isInteractiveElement: element.matches("button,[role=button],a,input,textarea"),
  });
}

function readMessages(): ReadonlyArray<DesktopT3ChatMessage> {
  if (location.pathname.startsWith("/settings/")) return [];
  const candidates = Array.from(document.querySelectorAll(MESSAGE_SELECTOR))
    .map((element) => {
      const content = messageContentRoot(element);
      const text = serializedElementText(content);
      return { element, content, text, kind: classifyMessageCandidate(element, text, content) };
    })
    .filter((candidate) => candidate.text.length > 0);
  const candidateKinds = new Map(
    candidates.map((candidate) => [candidate.element, candidate.kind] as const),
  );
  const leaves = retainT3ChatMessageCandidates(candidates, {
    contains: (ancestor, descendant) => ancestor.contains(descendant),
    isSemanticParent: (element) => candidateKinds.get(element) === "semantic",
    isChromeCandidate: (element) => candidateKinds.get(element) === "chrome",
  });

  return leaves.map(({ element, content, text }, index) => {
    const role = explicitRole(element) ?? (index % 2 === 0 ? "user" : "assistant");
    const extracted =
      role === "assistant"
        ? extractT3ChatMessageContent(
            text,
            content !== element ? serializedElementText(element) : undefined,
          )
        : { text, stats: null };
    return {
      id: stableMessageId(element, index),
      role,
      text: extracted.text,
      stats: extracted.stats,
    };
  });
}

function isVisibleEditable(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  if (element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") {
    return false;
  }
  if (element instanceof HTMLTextAreaElement && (element.readOnly || element.disabled))
    return false;
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findComposer(): HTMLTextAreaElement | HTMLElement | null {
  for (const selector of COMPOSER_SELECTORS) {
    const candidate = document.querySelector<HTMLElement>(selector);
    if (candidate && isVisibleEditable(candidate)) return candidate;
  }
  return null;
}

function pageIncludes(pattern: RegExp): boolean {
  return pattern.test(normalizeText(document.body?.innerText).slice(0, 20_000));
}

function isStreaming(): boolean {
  if (
    document.querySelector(
      'main [data-streaming="true"],main [data-status="streaming"],main [data-message-streaming="true"]',
    )
  ) {
    return true;
  }
  return Array.from(document.querySelectorAll<HTMLElement>("button,[role=button]")).some((button) =>
    /\b(stop|stop generating|cancel response)\b/i.test(
      `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`,
    ),
  );
}

function modelCapabilities(text: string): ReadonlyArray<string> {
  const capabilities: string[] = [];
  if (/\b(search|web)\b/i.test(text)) capabilities.push("search");
  if (/\b(reasoning|thinking)\b/i.test(text)) capabilities.push("reasoning");
  if (/\b(image|vision)\b/i.test(text)) capabilities.push("images");
  if (/\b(pdf|document)\b/i.test(text)) capabilities.push("documents");
  return capabilities;
}

function inferredModelProvider(id: string): string {
  if (/claude/i.test(id)) return "Anthropic";
  if (/gemini|gemma/i.test(id)) return "Google";
  if (/gpt|chatgpt|^o[134]/i.test(id)) return "OpenAI";
  if (/grok/i.test(id)) return "xAI";
  if (/kimi/i.test(id)) return "Moonshot";
  if (/deepseek/i.test(id)) return "DeepSeek";
  if (/llama/i.test(id)) return "Meta";
  if (/mistral/i.test(id)) return "Mistral";
  if (/qwen/i.test(id)) return "Alibaba";
  return "Other";
}

function findModelCard(source: Element): HTMLElement | null {
  const explicit = source.closest<HTMLElement>(
    "[data-model-id],[data-model],[data-testid*='model'],article,li,[role=listitem],[role=option]",
  );
  if (
    explicit &&
    (explicit.querySelector("[data-model-name],h2,h3,h4") ||
      normalizeText(explicit.innerText).split("\n").length >= 2)
  ) {
    return explicit;
  }

  let current = explicit?.parentElement ?? source.parentElement;
  for (let depth = 0; current && depth < 6; depth += 1, current = current.parentElement) {
    const text = normalizeText(current.innerText);
    if (text.split("\n").length >= 2 && text.length <= 1_000) return current;
  }
  return null;
}

function modelLabelFromCard(card: HTMLElement | null, fallback: string): string {
  if (!card) return fallback;
  const named = card.querySelector<HTMLElement>(
    "[data-model-name],[data-testid*='model-name'],h2,h3,h4,[class*='model-name']",
  );
  const candidates = [named?.innerText, ...normalizeText(card.innerText).split("\n")];
  return (
    candidates
      .map((candidate) => normalizeText(candidate))
      .find(
        (candidate) =>
          candidate.length > 0 &&
          candidate.length <= 80 &&
          !/^(?:copy|share|search)\s+(?:shortcut|link|url)$/i.test(candidate) &&
          !/^\$+/.test(candidate),
      ) ?? fallback
  );
}

function rememberModelId(id: string, source: Element | null = null): void {
  const normalizedId = id.trim();
  if (!normalizedId) return;
  const existing = discoveredModels.get(normalizedId);
  const card = source ? findModelCard(source) : null;
  const cardText = normalizeText(card?.innerText);
  const label = modelLabelFromCard(card, existing?.label ?? normalizedId);
  const shortcutUrl = new URL("/new", T3_CHAT_ORIGIN);
  shortcutUrl.searchParams.set("model", normalizedId);
  discoveredModels.set(normalizedId, {
    id: normalizedId,
    label: label.length <= 80 ? label : normalizedId,
    provider: existing?.provider ?? inferredModelProvider(normalizedId),
    openRouterId: existing?.openRouterId ?? null,
    shortcutUrl: shortcutUrl.href,
    capabilities: cardText ? modelCapabilities(cardText) : (existing?.capabilities ?? []),
  });
}

function rememberModelUrl(value: string, source: Element | null = null): void {
  try {
    const url = new URL(value, T3_CHAT_ORIGIN);
    if (url.origin !== T3_CHAT_ORIGIN || url.pathname !== "/new") return;
    const id = url.searchParams.get("model")?.trim();
    if (!id) return;
    rememberModelId(id, source);
  } catch {
    // Non-URL attributes are expected while scanning the settings page.
  }
}

async function discoverModelsFromBundle(): Promise<number> {
  const scriptUrl =
    Array.from(document.scripts)
      .map((script) => script.src)
      .find((url) => /\/assets\/main-[^/]+\.js(?:\?|$)/.test(url)) ??
    performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .find((url) => /\/assets\/main-[^/]+\.js(?:\?|$)/.test(url));
  if (!scriptUrl) {
    trace("models.bundle.missing");
    return 0;
  }

  const source = await fetch(scriptUrl).then((response) => {
    if (!response.ok) throw new Error(`T3 Chat model bundle returned ${response.status}.`);
    return response.text();
  });
  const models = parseT3ChatModelCatalog(source);
  for (const model of models) discoveredModels.set(model.id, model);
  trace("models.bundle.parsed", {
    scriptUrl,
    sourceLength: source.length,
    models: models.length,
  });
  return models.length;
}

interface ReactMetadataEntry {
  readonly path: string;
  readonly value: string;
}

function collectReactStrings(
  value: unknown,
  path: string,
  depth: number,
  seen: Set<object>,
  output: ReactMetadataEntry[],
): void {
  if (output.length >= 300 || depth > 4 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.length <= 1_000) output.push({ path, value });
    return;
  }
  if (typeof value !== "object" || value instanceof Node) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.slice(0, 30).forEach((item, index) => {
      collectReactStrings(item, `${path}[${index}]`, depth + 1, seen, output);
    });
    return;
  }
  for (const [key, entry] of Object.entries(value).slice(0, 50)) {
    if (/^(?:children|props|model|models|id|slug|name|url|href|value|data)/i.test(key)) {
      collectReactStrings(entry, `${path}.${key}`, depth + 1, seen, output);
    }
  }
}

function reactMetadata(element: Element): ReadonlyArray<ReactMetadataEntry> {
  const output: ReactMetadataEntry[] = [];
  const seen = new Set<object>();
  let current: Element | null = element;
  for (let elementDepth = 0; current && elementDepth < 5; elementDepth += 1) {
    const internals = current as unknown as Record<string, unknown>;
    const fiberKey = Object.keys(internals).find((key) => key.startsWith("__reactFiber$"));
    let fiber = fiberKey ? internals[fiberKey] : null;
    for (let fiberDepth = 0; fiber && fiberDepth < 10; fiberDepth += 1) {
      const record = fiber as Record<string, unknown>;
      collectReactStrings(
        record.memoizedProps,
        `element[${elementDepth}].fiber[${fiberDepth}].memoizedProps`,
        0,
        seen,
        output,
      );
      fiber = record.return;
    }
    current = current.parentElement;
  }
  return output;
}

function isLikelyT3ModelId(value: string): boolean {
  return /^(?:claude|gemini|gpt|chatgpt|o[134]|grok|kimi|deepseek|llama|mistral|qwen|command|sonar)[a-z0-9._+/-]{2,100}$/i.test(
    value,
  );
}

function discoverModelsFromReact(): number {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      "[data-model-id],[data-model],[data-testid*='model'],button,[role=button]",
    ),
  );
  const before = discoveredModels.size;
  for (const candidate of candidates) {
    for (const metadata of reactMetadata(candidate)) {
      if (metadata.value.includes("model=")) rememberModelUrl(metadata.value, candidate);
      else if (/model|slug|id/i.test(metadata.path) && isLikelyT3ModelId(metadata.value)) {
        rememberModelId(metadata.value, candidate);
      }
    }
  }
  return discoveredModels.size - before;
}

function readModels(): ReadonlyArray<DesktopT3ChatModel> {
  const currentUrl = new URL(location.href);
  if (currentUrl.searchParams.has("model")) rememberModelUrl(currentUrl.href);

  if (location.pathname.startsWith("/settings/models")) {
    for (const element of Array.from(
      document.querySelectorAll<HTMLElement>(
        "a[href],input[value],[data-url],[data-href],[data-shortcut],[data-model-url]",
      ),
    )) {
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.value.includes("model=")) rememberModelUrl(attribute.value, element);
      }
      if (element instanceof HTMLInputElement && element.value.includes("model=")) {
        rememberModelUrl(element.value, element);
      }
    }
    for (const match of (document.body?.innerText ?? "").matchAll(
      /https:\/\/t3\.chat\/new\?[^\s"'<>]+/gi,
    )) {
      rememberModelUrl(match[0]);
    }
    discoverModelsFromReact();
  }

  return Array.from(discoveredModels.values()).toSorted((left, right) =>
    left.label.localeCompare(right.label),
  );
}

function modelShortcutButtons(): ReadonlyArray<HTMLElement> {
  return Array.from(document.querySelectorAll<HTMLElement>("button,[role=button]")).filter(
    (button) =>
      isT3ChatModelShortcutActionLabel(
        `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`,
      ),
  );
}

function elementDiagnostic(element: HTMLElement): Record<string, unknown> {
  return {
    tag: element.tagName.toLowerCase(),
    text: normalizeText(element.innerText).slice(0, 500),
    ariaLabel: element.getAttribute("aria-label"),
    title: element.title,
    role: element.getAttribute("role"),
    testId: element.getAttribute("data-testid"),
    attributes: Object.fromEntries(
      Array.from(element.attributes)
        .filter((attribute) => /^(?:href|value|data-|aria-|title|role)/.test(attribute.name))
        .slice(0, 30)
        .map((attribute) => [attribute.name, attribute.value.slice(0, 500)]),
    ),
    html: element.outerHTML.slice(0, 2_000),
  };
}

async function captureDiagnostics(): Promise<string> {
  const messageCandidates = Array.from(document.querySelectorAll(MESSAGE_SELECTOR))
    .filter((element) => element.querySelector("pre"))
    .slice(0, 10)
    .map((element) => {
      const content = messageContentRoot(element);
      return {
        element: elementDiagnostic(element as HTMLElement),
        selectedContent: elementDiagnostic(content as HTMLElement),
        markdownPreview: serializeElementToMarkdown(content).slice(0, 8_000),
        codeBlocks: inspectCodeBlocksForDiagnostics(content),
      };
    });
  const allButtons = Array.from(document.querySelectorAll<HTMLElement>("button,[role=button]"));
  const relevantButtons = allButtons.filter((button) =>
    /\b(?:model|shortcut|copy|share|link|url)\b/i.test(
      `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`,
    ),
  );
  const modelUrlElements = Array.from(
    document.querySelectorAll<HTMLElement>(
      "a[href],input[value],[data-url],[data-href],[data-shortcut],[data-model-url]",
    ),
  ).filter((element) =>
    Array.from(element.attributes).some((attribute) => attribute.value.includes("model=")),
  );
  const clipboardPermission = await navigator.permissions
    .query({ name: "clipboard-read" as PermissionName })
    .then((permission) => permission.state)
    .catch(() => "unavailable");

  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      url: location.href,
      title: document.title,
      readyState: document.readyState,
      bridgeStatus: readSnapshot().status,
      selectors: {
        messageCandidates: document.querySelectorAll(MESSAGE_SELECTOR).length,
        preElements: document.querySelectorAll("pre").length,
        allButtons: allButtons.length,
        shortcutButtons: modelShortcutButtons().length,
        modelUrlElements: modelUrlElements.length,
      },
      clipboard: {
        apiAvailable: Boolean(navigator.clipboard),
        readPermission: clipboardPermission,
      },
      discoveredModels: Array.from(discoveredModels.values()),
      modelButtons: relevantButtons.slice(0, 100).map((button) => ({
        ...elementDiagnostic(button),
        reactMetadata: reactMetadata(button).filter(
          (entry) =>
            /model|slug|id|url|href/i.test(entry.path) ||
            entry.value.includes("model=") ||
            isLikelyT3ModelId(entry.value),
        ),
      })),
      modelUrlElements: modelUrlElements.slice(0, 100).map(elementDiagnostic),
      codeMessages: messageCandidates,
      conversationAnchors: Array.from(
        document.querySelectorAll<HTMLAnchorElement>("aside a[href],nav a[href]"),
      )
        .filter((anchor) => CONVERSATION_PATH_PATTERN.test(new URL(anchor.href).pathname))
        .slice(0, 50)
        .map(elementDiagnostic),
      trace: bridgeTrace,
    },
    null,
    2,
  );
}

function waitForModelShortcutButtons(): Promise<ReadonlyArray<HTMLElement>> {
  return new Promise((resolve, reject) => {
    const root = document.querySelector("main") ?? document.body;
    if (!root) {
      reject(new Error("T3 Chat model settings have not rendered."));
      return;
    }

    let settleTimer: number | null = null;
    const finish = (buttons: ReadonlyArray<HTMLElement>) => {
      observer.disconnect();
      window.clearTimeout(timeout);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      resolve(buttons);
    };
    const observer = new MutationObserver(() => {
      const buttons = modelShortcutButtons();
      if (buttons.length === 0) return;
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => finish(modelShortcutButtons()), 250);
    });
    const timeout = window.setTimeout(() => {
      const buttons = modelShortcutButtons();
      observer.disconnect();
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (buttons.length > 0) resolve(buttons);
      else reject(new Error("T3 Chat model shortcut controls did not appear."));
    }, 5_000);
    observer.observe(root, { childList: true, subtree: true });
    if (modelShortcutButtons().length > 0) {
      settleTimer = window.setTimeout(() => finish(modelShortcutButtons()), 250);
    }
  });
}

async function discoverModels(): Promise<void> {
  trace("models.sync.start", {
    url: location.href,
    existingModels: discoveredModels.size,
    buttons: modelShortcutButtons().length,
  });
  if (!location.pathname.startsWith("/settings/models")) {
    throw new Error("Open T3 Chat model settings before syncing models.");
  }

  const bundledModels = await discoverModelsFromBundle().catch((cause) => {
    trace("models.bundle.failed", {
      error: cause instanceof Error ? cause.message : String(cause),
    });
    return 0;
  });
  if (bundledModels > 0) {
    emitSnapshot(true);
    trace("models.sync.complete", { models: discoveredModels.size, source: "bundle" });
    return;
  }

  readModels();
  const buttons = await waitForModelShortcutButtons();
  const reactModels = discoverModelsFromReact();
  readModels();
  trace("models.sync.buttons", {
    count: buttons.length,
    reactModels,
    discoveredModels: discoveredModels.size,
    labels: buttons.map((button) =>
      `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`.trim(),
    ),
  });
  if (discoveredModels.size === 0) {
    let originalClipboard: string;
    try {
      originalClipboard = await navigator.clipboard.readText();
      trace("models.sync.clipboard-read", { ok: true });
    } catch {
      trace("models.sync.clipboard-read", { ok: false });
      throw new Error("Clipboard access is required to sync T3 Chat model shortcut IDs.");
    }
    try {
      for (const button of buttons) {
        button.click();
        await nextFrame();
        await nextFrame();
        const shortcut = await navigator.clipboard.readText().catch(() => "");
        trace("models.sync.shortcut", {
          button:
            `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`.trim(),
          clipboard: shortcut.slice(0, 500),
        });
        if (shortcut) rememberModelUrl(shortcut, button);
      }
    } finally {
      await navigator.clipboard
        .writeText(originalClipboard)
        .catch(() =>
          Promise.reject(new Error("Could not restore the clipboard after model sync.")),
        );
    }
  }
  emitSnapshot(true);
  trace("models.sync.complete", { models: discoveredModels.size });
  if (discoveredModels.size === 0) {
    throw new Error("No T3 Chat model shortcut URLs were found.");
  }
}

function conversationFromUrl(
  value: string,
  title: string | null,
): DesktopT3ChatConversation | null {
  try {
    const url = new URL(value, T3_CHAT_ORIGIN);
    if (url.origin !== T3_CHAT_ORIGIN) return null;
    const match = url.pathname.match(CONVERSATION_PATH_PATTERN);
    const id = match?.[1];
    if (!id) return null;
    const active = location.pathname === url.pathname;
    const previousTitle = discoveredConversations.get(id)?.title;
    const preferredTitle = title === "T3 Chat" ? null : title;
    const conversation = {
      id,
      title: pickConversationTitle(
        [preferredTitle, previousTitle],
        active ? document.title : "T3 Chat",
      ),
      url: url.href,
      active,
    };
    discoveredConversations.set(id, conversation);
    return conversation;
  } catch {
    return null;
  }
}

function conversationTitle(anchor: HTMLAnchorElement): string | null {
  const titleElement = anchor.querySelector<HTMLElement>(
    "[data-conversation-title],[data-chat-title],[data-title],[data-testid*='title']",
  );
  const editable = anchor.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
  const textLines = normalizeText(anchor.innerText)
    .split("\n")
    .map((line) => line.trim());
  return pickConversationTitleCandidate([
    anchor.getAttribute("data-conversation-title"),
    anchor.getAttribute("data-chat-title"),
    anchor.getAttribute("data-title"),
    titleElement?.getAttribute("data-title"),
    titleElement?.innerText,
    editable?.value,
    ...textLines,
    anchor.title,
    anchor.getAttribute("aria-label"),
  ]);
}

function readConversations(hasMessages: boolean): ReadonlyArray<DesktopT3ChatConversation> {
  const conversations = new Map<string, DesktopT3ChatConversation>();
  for (const anchor of Array.from(
    document.querySelectorAll<HTMLAnchorElement>("aside a[href],nav a[href]"),
  )) {
    const conversation = conversationFromUrl(anchor.href, conversationTitle(anchor));
    if (conversation) conversations.set(conversation.id, conversation);
  }

  const current = conversationFromUrl(
    location.href,
    document.title.replace(/\s*[|–-]\s*T3 Chat.*$/i, ""),
  );
  if (current) {
    conversations.set(current.id, current);
  } else if (
    hasMessages &&
    !["/", "/new"].includes(location.pathname) &&
    !location.pathname.startsWith("/settings/")
  ) {
    conversations.set(location.pathname, {
      id: location.pathname,
      title: normalizeText(document.title.replace(/\s*[|–-]\s*T3 Chat.*$/i, "")) || "T3 Chat",
      url: location.href,
      active: true,
    });
  }
  return Array.from(conversations.values());
}

function readSnapshot(): DesktopT3ChatBridgeSnapshot {
  const composer = findComposer();
  const challenge = pageIncludes(/verifying your browser|checking your browser|security check/i);
  const loginRequired =
    !composer && pageIncludes(/\b(log in|sign in|continue with google|continue with github)\b/i);
  const messages = readMessages();
  const conversations = readConversations(messages.length > 0);
  const activeConversationId =
    conversations.find((conversation) => conversation.active)?.id ?? null;
  const status = challenge
    ? "challenge"
    : loginRequired
      ? "login-required"
      : composer
        ? "ready"
        : document.readyState === "loading"
          ? "loading"
          : "unsupported";
  const diagnostic =
    status === "challenge"
      ? "T3 Chat is verifying this browser. Show the web session to complete the challenge."
      : status === "login-required"
        ? "Log in through the visible T3 Chat web session."
        : status === "unsupported"
          ? "The T3 Chat composer was not found. Show the web session and inspect its current state."
          : composer && messages.length === 0
            ? "Composer connected. Start a new chat from the native form."
            : null;

  return {
    status,
    url: location.href,
    title: document.title,
    composerAvailable: composer !== null,
    streaming: isStreaming(),
    diagnostic,
    messages,
    models: readModels(),
    conversations,
    activeConversationId,
  };
}

function emitSnapshot(force = false): void {
  if (!isT3ChatPage()) return;
  const snapshot = readSnapshot();
  const serialized = JSON.stringify(snapshot);
  if (!force && serialized === lastSerializedSnapshot) return;
  lastSerializedSnapshot = serialized;
  sendEvent({ type: "snapshot", snapshot });
}

function scheduleSnapshot(): void {
  if (scheduledFrame !== null) return;
  scheduledFrame = requestAnimationFrame(() => {
    scheduledFrame = null;
    emitSnapshot();
  });
}

function installObserver(): void {
  observer?.disconnect();
  observer = null;
  if (!isT3ChatPage()) return;

  const root = document.documentElement;
  observer = new MutationObserver(scheduleSnapshot);
  observer.observe(root, {
    attributes: true,
    attributeFilter: [
      "aria-busy",
      "aria-disabled",
      "aria-label",
      "data-message-id",
      "data-message-role",
      "data-status",
      "data-streaming",
      "disabled",
    ],
    characterData: true,
    childList: true,
    subtree: true,
  });
  emitSnapshot(true);
}

function captureCopiedModelShortcut(event: MouseEvent): void {
  if (!location.pathname.startsWith("/settings/models")) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLElement>("button,[role=button]");
  if (!button) return;
  const label = `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`;
  if (!isT3ChatModelShortcutActionLabel(label)) return;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      void navigator.clipboard
        .readText()
        .then((value) => {
          rememberModelUrl(value, button);
          emitSnapshot(true);
        })
        .catch(() => undefined);
    });
  });
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (!setter) throw new Error("The input value setter is unavailable.");
  input.focus();
  setter.call(input, text);
  input.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      composed: true,
      data: text,
      inputType: "insertText",
    }),
  );
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findModelPickerTrigger(): HTMLButtonElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((button) =>
      (button.getAttribute("aria-label") ?? "").toLowerCase().includes("select model"),
    ) ?? null
  );
}

function currentSelectedModelLabel(): string | null {
  const label = findModelPickerTrigger()?.getAttribute("aria-label") ?? "";
  const match = label.match(/current model:\s*(.+)$/i);
  return match?.[1]?.trim() ?? null;
}

function modelItemMatches(item: Element, modelId: string, modelLabel: string): boolean {
  const text = normalizeText(item.textContent).toLowerCase();
  const label = modelLabel.trim().toLowerCase();
  const id = modelId.trim().toLowerCase();
  if (label.length > 0 && text.includes(label)) return true;
  return id.length > 0 && text.includes(id.replace(/-/g, " "));
}

function findModelItem(modelId: string, modelLabel: string): HTMLElement | null {
  const items = Array.from(document.querySelectorAll<HTMLElement>('[data-model-item="true"]'));
  const label = modelLabel.trim().toLowerCase();
  const exact =
    items.find((item) => normalizeText(item.textContent).toLowerCase().includes(label)) ?? null;
  if (exact) return exact;
  return items.find((item) => modelItemMatches(item, modelId, modelLabel)) ?? null;
}

async function setSelectedModel(input: {
  readonly modelId: string;
  readonly modelLabel: string;
  readonly provider: string;
}): Promise<void> {
  if (!isT3ChatPage()) throw new Error("The bridge is only available on t3.chat.");
  const trigger = findModelPickerTrigger();
  if (!trigger) throw new Error("The T3 Chat model picker could not be found.");

  const alreadySelected = currentSelectedModelLabel()?.toLowerCase();
  if (
    alreadySelected &&
    (alreadySelected.includes(input.modelLabel.trim().toLowerCase()) ||
      alreadySelected.includes(input.modelId.trim().toLowerCase()))
  ) {
    return;
  }

  if (trigger.getAttribute("data-state") !== "open") {
    trigger.click();
    await nextFrame();
    await nextFrame();
  }

  let match = findModelItem(input.modelId, input.modelLabel);
  if (!match && input.provider.trim()) {
    const providerButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.getAttribute("aria-label") === input.provider.trim(),
    );
    if (providerButton) {
      providerButton.click();
      await nextFrame();
      await nextFrame();
      match = findModelItem(input.modelId, input.modelLabel);
    }
  }

  if (!match) {
    // Favorites / current rail may not include the target; open Favorites then provider again.
    const favorites = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.getAttribute("aria-label") === "Favorites",
    );
    favorites?.click();
    await nextFrame();
    if (input.provider.trim()) {
      const providerButton = Array.from(
        document.querySelectorAll<HTMLButtonElement>("button"),
      ).find((button) => button.getAttribute("aria-label") === input.provider.trim());
      providerButton?.click();
      await nextFrame();
      await nextFrame();
    }
    match = findModelItem(input.modelId, input.modelLabel);
  }

  if (!match) {
    if (trigger.getAttribute("data-state") === "open") trigger.click();
    throw new Error(`Could not find model "${input.modelLabel}" in the T3 Chat picker.`);
  }
  match.click();
  await nextFrame();
  await nextFrame();

  const selected = currentSelectedModelLabel();
  if (
    selected &&
    !selected.toLowerCase().includes(input.modelLabel.trim().toLowerCase()) &&
    !selected.toLowerCase().includes(input.modelId.trim().toLowerCase())
  ) {
    throw new Error(`T3 Chat stayed on "${selected}" after selecting "${input.modelLabel}".`);
  }
  scheduleSnapshot();
}

function setComposerValue(composer: HTMLTextAreaElement | HTMLElement, text: string): void {
  composer.focus();
  let dispatchInput = true;
  if (composer instanceof HTMLTextAreaElement) {
    setInputValue(composer, text);
    dispatchInput = false;
  } else {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const inserted = document.execCommand("insertText", false, text);
    if (inserted) {
      dispatchInput = false;
    } else {
      composer.textContent = text;
    }
  }
  if (dispatchInput) {
    composer.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        data: text,
        inputType: "insertText",
      }),
    );
    composer.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  }
}

function findSubmitButton(composer: HTMLElement): HTMLButtonElement | null {
  const form = composer.closest("form");
  const scope =
    form ??
    composer.parentElement?.closest<HTMLElement>(
      '[data-testid*="composer"],[data-testid*="prompt"],[class*="composer"],[class*="prompt"]',
    ) ??
    composer.parentElement;
  if (!scope) return null;
  const candidates = Array.from(
    scope.querySelectorAll<HTMLButtonElement>(
      'button[type="submit"],button[aria-label],button[title]',
    ),
  );
  return (
    candidates.find((button) => {
      if (button.disabled || button.getAttribute("aria-disabled") === "true") return false;
      const label =
        `${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.innerText}`.trim();
      return button.getAttribute("type") === "submit" || /\b(send|submit)\b/i.test(label);
    }) ?? null
  );
}

function composerValue(composer: HTMLTextAreaElement | HTMLElement): string {
  return normalizeText(
    composer instanceof HTMLTextAreaElement
      ? composer.value
      : (composer.innerText ?? composer.textContent),
  );
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function sendFollowUp(text: string): Promise<void> {
  if (!isT3ChatPage()) throw new Error("The bridge is only available on t3.chat.");
  const composer = findComposer();
  if (!composer) throw new Error("The T3 Chat composer could not be found.");

  const normalized = normalizeText(text);
  const messageCountBefore = readMessages().length;
  setComposerValue(composer, text);
  await nextFrame();

  const submit = findSubmitButton(composer);
  if (submit) {
    submit.click();
  } else {
    const form = composer.closest("form");
    if (form instanceof HTMLFormElement) {
      form.requestSubmit();
    } else {
      composer.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          bubbles: true,
          composed: true,
        }),
      );
    }
  }
  await nextFrame();
  await nextFrame();

  const stillDrafted = composerValue(composer) === normalized;
  const accepted =
    isStreaming() ||
    readMessages().length > messageCountBefore ||
    readMessages().some(
      (message) => message.role === "user" && normalizeText(message.text) === normalized,
    );
  if (stillDrafted && !accepted) {
    throw new Error("T3 Chat did not accept the follow-up message.");
  }
  // T3 Chat sometimes keeps the draft after a programmatic submit. Clear it so
  // the native composer does not get the text restored as a false failure.
  if (stillDrafted) {
    setComposerValue(composer, "");
  }
  scheduleSnapshot();
}

function interruptGeneration(): void {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) =>
      /\b(stop|stop generating|cancel response)\b/i.test(
        `${candidate.getAttribute("aria-label") ?? ""} ${candidate.title} ${candidate.innerText}`,
      ),
  );
  if (!button) throw new Error("T3 Chat is not currently streaming a response.");
  button.click();
  scheduleSnapshot();
}

ipcRenderer.on(T3_CHAT_BRIDGE_COMMAND_CHANNEL, (_event, value: unknown) => {
  if (!isT3ChatBridgeCommand(value)) return;
  const command = value;
  void (async () => {
    trace("command.received", { type: command.type, requestId: command.requestId });
    try {
      if (command.type === "send-message") {
        await sendFollowUp(command.text.trim());
      } else if (command.type === "interrupt") {
        interruptGeneration();
      } else if (command.type === "discover-models") {
        await discoverModels();
      } else if (command.type === "set-model") {
        await setSelectedModel({
          modelId: command.modelId,
          modelLabel: command.modelLabel,
          provider: command.provider,
        });
      } else if (command.type === "capture-diagnostics") {
        sendEvent({
          type: "diagnostics",
          requestId: command.requestId,
          report: await captureDiagnostics(),
        });
      } else {
        emitSnapshot(true);
      }
      sendEvent({
        type: "command-result",
        requestId: command.requestId,
        ok: true,
        error: null,
      });
    } catch (cause) {
      trace("command.failed", {
        type: command.type,
        requestId: command.requestId,
        error: cause instanceof Error ? cause.message : String(cause),
      });
      sendEvent({
        type: "command-result",
        requestId: command.requestId,
        ok: false,
        error: cause instanceof Error ? cause.message : "The T3 Chat bridge command failed.",
      });
    }
  })();
});

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", installObserver, { once: true });
} else {
  installObserver();
}
trace("preload.installed", { url: location.href, readyState: document.readyState });
window.addEventListener("pageshow", installObserver);
window.addEventListener("click", captureCopiedModelShortcut, true);
