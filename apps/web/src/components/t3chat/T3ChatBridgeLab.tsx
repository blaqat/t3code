import {
  T3_CHAT_BRIDGE_COMMAND_CHANNEL,
  T3_CHAT_BRIDGE_EVENT_CHANNEL,
  type DesktopT3ChatConversation,
  type DesktopT3ChatBridgeSnapshot,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  BugIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  MessageCircleIcon,
  PanelRightOpenIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { usePreviewWebviewConfig } from "~/browser/previewWebviewConfigState";
import { isElectron } from "~/env";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { DEFAULT_T3_CHAT_MODEL_ID, DEFAULT_T3_CHAT_MODELS } from "~/t3chat/defaultT3ChatModels";
import {
  buildT3ChatLaunchUrl,
  canSendT3ChatMessage,
  dedupeT3ChatMessages,
  isBlankT3ChatUrl,
  isDesktopT3ChatBridgeEvent,
  isSameT3ChatLaunch,
  isSameT3ChatPage,
  isT3ChatConversationUrl,
  isT3ChatModelSettingsUrl,
  isT3ChatSettingsUrl,
  mergeT3ChatModelCatalog,
  resolveT3ChatWebviewPresentation,
} from "~/t3chat/t3ChatBridge.logic";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";

import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { T3ChatComposer } from "./T3ChatComposer";
import { T3ChatConversationTabs } from "./T3ChatConversationTabs";
import { T3ChatMessages } from "./T3ChatMessages";

const EMPTY_SNAPSHOT: DesktopT3ChatBridgeSnapshot = {
  status: "loading",
  url: "https://t3.chat/",
  title: "T3 Chat",
  composerAvailable: false,
  streaming: false,
  diagnostic: "Loading the T3 Chat web session…",
  messages: [],
  models: DEFAULT_T3_CHAT_MODELS,
  conversations: [],
  activeConversationId: null,
};

interface WebviewIpcMessageEvent extends Event {
  readonly channel: string;
  readonly args: ReadonlyArray<unknown>;
}

interface PendingFollowUp {
  readonly text: string;
  readonly targetUrl: string;
}

interface PendingLaunch {
  readonly text: string;
  readonly targetUrl: string;
}

type PendingCommand =
  | { readonly type: "send-message"; readonly text: string }
  | {
      readonly type: "set-model";
      readonly modelId: string;
      readonly modelLabel: string;
      readonly provider: string;
    }
  | {
      readonly type: "inspect" | "interrupt" | "discover-models" | "capture-diagnostics";
    };

function statusLabel(snapshot: DesktopT3ChatBridgeSnapshot): string {
  if (snapshot.streaming) return "Streaming";
  switch (snapshot.status) {
    case "challenge":
      return "Browser check";
    case "login-required":
      return "Login required";
    case "ready":
      return "Connected";
    case "unsupported":
      return "Needs inspection";
    default:
      return "Loading";
  }
}

export function T3ChatBridgeLab() {
  const environmentId = usePrimaryEnvironmentId();

  if (!isElectron) {
    return (
      <SidebarInset className="grid h-dvh place-items-center bg-background px-8 text-center">
        <div className="max-w-md">
          <MessageCircleIcon className="mx-auto mb-4 size-8 text-muted-foreground" />
          <h1 className="text-lg font-semibold">T3 Chat bridge is desktop-only</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Open this route in T3 Code Desktop to use the persistent web session.
          </p>
        </div>
      </SidebarInset>
    );
  }

  if (!environmentId) {
    return (
      <SidebarInset className="grid h-dvh place-items-center bg-background text-sm text-muted-foreground">
        Waiting for the desktop environment…
      </SidebarInset>
    );
  }

  return <ConnectedT3ChatBridgeLab key={environmentId} environmentId={environmentId} />;
}

function ConnectedT3ChatBridgeLab({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const config = usePreviewWebviewConfig(environmentId);
  const webviewRef = useRef<HTMLElementTagNameMap["webview"] | null>(null);
  const requestSequenceRef = useRef(0);
  const pendingFollowUpRef = useRef<PendingFollowUp | null>(null);
  const pendingLaunchRef = useRef<PendingLaunch | null>(null);
  const pendingCommandsRef = useRef(new Map<string, PendingCommand>());
  const navigationTargetUrlRef = useRef<string | null>(null);
  const discoverModelsOnReadyRef = useRef(false);
  const latestModelCountRef = useRef(0);
  const [snapshot, setSnapshot] = useState<DesktopT3ChatBridgeSnapshot>(EMPTY_SNAPSHOT);
  const [webSessionVisible, setWebSessionVisible] = useState(true);
  const [webviewReady, setWebviewReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [conversationStarted, setConversationStarted] = useState(false);
  const [activeConversationUrl, setActiveConversationUrl] = useState<string | null>(null);
  const [navigationTargetUrl, setNavigationTargetUrl] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState(DEFAULT_T3_CHAT_MODEL_ID);
  const [effort, setEffort] = useState("high");
  const [searchEnabled, setSearchEnabled] = useState(false);
  const [syncingModels, setSyncingModels] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [diagnosticsReport, setDiagnosticsReport] = useState<string | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [capturingDiagnostics, setCapturingDiagnostics] = useState(false);
  const [diagnosticsCopied, setDiagnosticsCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const messages = useMemo(() => dedupeT3ChatMessages(snapshot.messages), [snapshot.messages]);
  const activeConversationId =
    snapshot.activeConversationId ??
    snapshot.conversations.find((conversation) => conversation.url === activeConversationUrl)?.id ??
    null;
  const sendTargetAvailable =
    authenticated && (snapshot.composerAvailable || activeConversationUrl !== null);
  const webviewPresentation = useMemo(
    () => resolveT3ChatWebviewPresentation(webSessionVisible),
    [webSessionVisible],
  );
  const canSend = canSendT3ChatMessage({
    prompt,
    sending,
    authenticated,
    snapshot,
    activeConversationUrl,
  });
  const nextRequestId = useCallback(() => {
    requestSequenceRef.current += 1;
    return `t3chat-${requestSequenceRef.current}`;
  }, []);
  const sendBridgeCommand = useCallback(
    (command: PendingCommand) => {
      const webview = webviewRef.current;
      if (!webview) return;
      const requestId = nextRequestId();
      if (command.type !== "inspect") pendingCommandsRef.current.set(requestId, command);
      webview.send(T3_CHAT_BRIDGE_COMMAND_CHANNEL, {
        ...command,
        requestId,
      });
    },
    [nextRequestId],
  );
  const applyModelSelection = useCallback(
    (nextModelId: string) => {
      setModel(nextModelId);
      const catalog = snapshot.models.length > 0 ? snapshot.models : DEFAULT_T3_CHAT_MODELS;
      const selected = catalog.find((entry) => entry.id === nextModelId);
      if (
        !selected ||
        !webviewReady ||
        !authenticated ||
        isT3ChatSettingsUrl(snapshot.url) ||
        syncingModels
      ) {
        return;
      }
      setCommandError(null);
      sendBridgeCommand({
        type: "set-model",
        modelId: selected.id,
        modelLabel: selected.label,
        provider: selected.provider,
      });
    },
    [authenticated, sendBridgeCommand, snapshot.models, snapshot.url, syncingModels, webviewReady],
  );
  const setNavigationTarget = useCallback((url: string | null) => {
    navigationTargetUrlRef.current = url;
    setNavigationTargetUrl(url);
  }, []);
  const cancelPendingSend = useCallback(() => {
    const pendingCommand = Array.from(pendingCommandsRef.current.values()).find(
      (command) => command.type === "send-message",
    );
    const pendingText =
      pendingFollowUpRef.current?.text ??
      pendingLaunchRef.current?.text ??
      (pendingCommand?.type === "send-message" ? pendingCommand.text : null);
    pendingFollowUpRef.current = null;
    pendingLaunchRef.current = null;
    for (const [requestId, command] of pendingCommandsRef.current) {
      if (command.type === "send-message") pendingCommandsRef.current.delete(requestId);
    }
    if (pendingText) setPrompt((current) => current || pendingText);
    setSending(false);
  }, []);

  useEffect(() => {
    const firstVerifiedModel = snapshot.models[0];
    if (firstVerifiedModel && !snapshot.models.some((entry) => entry.id === model)) {
      setModel(firstVerifiedModel.id);
    }
  }, [model, snapshot.models]);

  const requestInspection = useCallback(() => {
    if (!webviewReady) return;
    sendBridgeCommand({ type: "inspect" });
  }, [sendBridgeCommand, webviewReady]);

  const handleNewChat = useCallback(() => {
    const webview = webviewRef.current;
    if (!webview) return;
    cancelPendingSend();
    setConversationStarted(false);
    setActiveConversationUrl(null);
    setNavigationTarget("https://t3.chat/");
    setCommandError(null);
    setSnapshot((current) => ({
      ...EMPTY_SNAPSHOT,
      models: current.models,
      conversations: current.conversations.map((conversation) => ({
        ...conversation,
        active: false,
      })),
    }));
    void webview.loadURL("https://t3.chat/").catch((cause: unknown) => {
      setNavigationTarget(null);
      setCommandError(cause instanceof Error ? cause.message : "Could not open a new T3 Chat.");
    });
  }, [cancelPendingSend, setNavigationTarget]);

  const handleSend = useCallback(() => {
    const text = prompt.trim();
    const webview = webviewRef.current;
    if (!text || !webview || !canSend) return;

    setSending(true);
    setCommandError(null);
    setPrompt("");
    if (!conversationStarted) {
      setConversationStarted(true);
      const url = buildT3ChatLaunchUrl({
        query: text,
        model,
        effort,
        search: searchEnabled,
      });
      pendingLaunchRef.current = { text, targetUrl: url };
      setNavigationTarget(url);
      void webview.loadURL(url).catch((cause: unknown) => {
        pendingLaunchRef.current = null;
        setNavigationTarget(null);
        setConversationStarted(false);
        setSending(false);
        setPrompt(text);
        setCommandError(cause instanceof Error ? cause.message : "Could not open a new T3 Chat.");
      });
      return;
    }

    if (
      snapshot.composerAvailable &&
      snapshot.status === "ready" &&
      navigationTargetUrl === null &&
      (!activeConversationUrl || isSameT3ChatPage(snapshot.url, activeConversationUrl))
    ) {
      sendBridgeCommand({ type: "send-message", text });
      return;
    }

    if (activeConversationUrl) {
      pendingFollowUpRef.current = { text, targetUrl: activeConversationUrl };
      setNavigationTarget(activeConversationUrl);
      void webview.loadURL(activeConversationUrl).catch((cause: unknown) => {
        pendingFollowUpRef.current = null;
        setNavigationTarget(null);
        setSending(false);
        setPrompt(text);
        setCommandError(
          cause instanceof Error ? cause.message : "Could not reopen the T3 Chat conversation.",
        );
      });
      return;
    }

    setSending(false);
    setPrompt(text);
    setCommandError("Open a T3 Chat conversation before sending a follow-up.");
  }, [
    activeConversationUrl,
    canSend,
    conversationStarted,
    effort,
    model,
    navigationTargetUrl,
    prompt,
    searchEnabled,
    sendBridgeCommand,
    setNavigationTarget,
    snapshot.composerAvailable,
    snapshot.status,
    snapshot.url,
  ]);

  const handleInterrupt = useCallback(() => {
    sendBridgeCommand({ type: "interrupt" });
  }, [sendBridgeCommand]);

  const handleDiscoverModels = useCallback(() => {
    const webview = webviewRef.current;
    if (!webview) return;
    cancelPendingSend();
    setCommandError(null);
    setSyncingModels(true);
    setSyncFeedback("Checking T3 Chat for catalog updates…");
    if (isT3ChatModelSettingsUrl(snapshot.url)) {
      setSyncFeedback("Inspecting model catalog…");
      sendBridgeCommand({ type: "discover-models" });
      return;
    }
    discoverModelsOnReadyRef.current = true;
    setNavigationTarget("https://t3.chat/settings/models");
    void webview.loadURL("https://t3.chat/settings/models").catch((cause: unknown) => {
      discoverModelsOnReadyRef.current = false;
      setSyncingModels(false);
      setSyncFeedback("Catalog update failed before settings opened.");
      setNavigationTarget(null);
      setCommandError(cause instanceof Error ? cause.message : "Could not open T3 Chat models.");
    });
  }, [cancelPendingSend, sendBridgeCommand, setNavigationTarget, snapshot.url]);

  const handleActivateConversation = useCallback(
    (conversation: DesktopT3ChatConversation) => {
      const webview = webviewRef.current;
      if (!webview) return;
      const previousActiveConversationUrl = activeConversationUrl;
      cancelPendingSend();
      setConversationStarted(true);
      setActiveConversationUrl(conversation.url);
      setNavigationTarget(conversation.url);
      void webview.loadURL(conversation.url).catch((cause: unknown) => {
        setNavigationTarget(null);
        setActiveConversationUrl(previousActiveConversationUrl);
        setConversationStarted(previousActiveConversationUrl !== null);
        setCommandError(
          cause instanceof Error ? cause.message : "Could not open the conversation.",
        );
      });
    },
    [activeConversationUrl, cancelPendingSend, setNavigationTarget],
  );

  const handleCaptureDiagnostics = useCallback(() => {
    if (!webviewReady) return;
    setCapturingDiagnostics(true);
    setDiagnosticsReport(null);
    setDiagnosticsCopied(false);
    setDiagnosticsOpen(true);
    sendBridgeCommand({ type: "capture-diagnostics" });
  }, [sendBridgeCommand, webviewReady]);

  const handleCopyDiagnostics = useCallback(() => {
    if (!diagnosticsReport) return;
    void navigator.clipboard.writeText(diagnosticsReport).then(() => {
      setDiagnosticsCopied(true);
    });
  }, [diagnosticsReport]);

  const setWebviewRef = useCallback((node: HTMLElement | null) => {
    webviewRef.current = node as HTMLElementTagNameMap["webview"] | null;
  }, []);

  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    const handleDomReady = () => {
      setWebviewReady(true);
      sendBridgeCommand({ type: "inspect" });
    };
    const handleNavigationStart = () => {
      setWebviewReady(false);
      for (const [requestId, command] of pendingCommandsRef.current) {
        if (command.type === "discover-models") {
          pendingCommandsRef.current.delete(requestId);
          setSyncingModels(false);
          setSyncFeedback("Model sync was interrupted by navigation.");
        } else if (command.type === "capture-diagnostics") {
          pendingCommandsRef.current.delete(requestId);
          setCapturingDiagnostics(false);
          setDiagnosticsReport(
            JSON.stringify({ captureError: "Diagnostics capture was interrupted by navigation." }),
          );
        }
      }
      setSnapshot((current) => ({
        ...current,
        status: "loading",
        composerAvailable: false,
        streaming: false,
        diagnostic: "Loading the T3 Chat web session…",
      }));
    };
    const handleNavigationStop = () => {
      setWebviewReady(true);
      if (discoverModelsOnReadyRef.current && !isT3ChatModelSettingsUrl(webview.getURL())) {
        discoverModelsOnReadyRef.current = false;
        setSyncingModels(false);
        setSyncFeedback("Model sync failed because T3 Chat redirected away from model settings.");
      }
      sendBridgeCommand({ type: "inspect" });
    };
    const handleIpcMessage = (event: Event) => {
      const ipcEvent = event as WebviewIpcMessageEvent;
      if (ipcEvent.channel !== T3_CHAT_BRIDGE_EVENT_CHANNEL) return;
      const value = ipcEvent.args[0];
      if (!isDesktopT3ChatBridgeEvent(value)) return;
      if (value.type === "snapshot") {
        const settingsPage = isT3ChatSettingsUrl(value.snapshot.url);
        setSnapshot((current) => {
          const models = mergeT3ChatModelCatalog(
            current.models,
            value.snapshot.models,
            DEFAULT_T3_CHAT_MODELS,
          );
          latestModelCountRef.current = models.length;
          return {
            ...value.snapshot,
            messages: settingsPage ? current.messages : value.snapshot.messages,
            models,
            conversations:
              value.snapshot.conversations.length > 0
                ? value.snapshot.conversations
                : current.conversations,
          };
        });
        const navigationTarget = navigationTargetUrlRef.current;
        if (navigationTarget && isSameT3ChatPage(value.snapshot.url, navigationTarget)) {
          setNavigationTarget(null);
        }
        if (isT3ChatModelSettingsUrl(value.snapshot.url) && discoverModelsOnReadyRef.current) {
          discoverModelsOnReadyRef.current = false;
          setSyncFeedback("Inspecting model shortcut controls…");
          sendBridgeCommand({ type: "discover-models" });
        }
        if (value.snapshot.status === "ready" && value.snapshot.composerAvailable) {
          setAuthenticated(true);
        } else if (
          value.snapshot.status === "login-required" ||
          value.snapshot.status === "challenge"
        ) {
          setAuthenticated(false);
        }
        if (
          isBlankT3ChatUrl(value.snapshot.url) &&
          !settingsPage &&
          pendingLaunchRef.current === null
        ) {
          setConversationStarted(false);
          setActiveConversationUrl(null);
        }
        if (isT3ChatConversationUrl(value.snapshot.url)) {
          setConversationStarted(true);
          setActiveConversationUrl(value.snapshot.url);
        } else if (value.snapshot.activeConversationId) {
          const activeConversation = value.snapshot.conversations.find(
            (conversation) => conversation.id === value.snapshot.activeConversationId,
          );
          if (activeConversation) setActiveConversationUrl(activeConversation.url);
        } else if (
          value.snapshot.messages.length > 0 &&
          value.snapshot.composerAvailable &&
          !settingsPage
        ) {
          setConversationStarted(true);
          setActiveConversationUrl(value.snapshot.url);
        }

        const pendingLaunch = pendingLaunchRef.current;
        if (pendingLaunch) {
          if (value.snapshot.status === "login-required" || value.snapshot.status === "challenge") {
            pendingLaunchRef.current = null;
            setConversationStarted(false);
            setNavigationTarget(null);
            setPrompt((current) => current || pendingLaunch.text);
            setSending(false);
          } else if (
            value.snapshot.status === "ready" &&
            (isSameT3ChatLaunch(value.snapshot.url, pendingLaunch.targetUrl) ||
              isT3ChatConversationUrl(value.snapshot.url) ||
              value.snapshot.messages.length > 0)
          ) {
            pendingLaunchRef.current = null;
            setNavigationTarget(null);
            setSending(false);
          }
        }

        const pendingFollowUp = pendingFollowUpRef.current;
        if (
          pendingFollowUp &&
          value.snapshot.status === "ready" &&
          value.snapshot.composerAvailable &&
          isSameT3ChatPage(value.snapshot.url, pendingFollowUp.targetUrl)
        ) {
          pendingFollowUpRef.current = null;
          setNavigationTarget(null);
          sendBridgeCommand({ type: "send-message", text: pendingFollowUp.text });
        }
        return;
      }

      if (value.type === "diagnostics") {
        setDiagnosticsReport(value.report);
        setDiagnosticsOpen(true);
        return;
      }

      const command = pendingCommandsRef.current.get(value.requestId);
      if (!command) return;
      pendingCommandsRef.current.delete(value.requestId);
      if (command.type === "send-message") {
        setSending(false);
        if (!value.ok) {
          setPrompt((current) => current || command.text);
          setCommandError(value.error ?? "The T3 Chat bridge command failed.");
        }
      } else {
        if (command.type === "set-model" && !value.ok) {
          setCommandError(value.error ?? "Could not change the T3 Chat model.");
        }
        if (command.type === "discover-models") {
          setSyncingModels(false);
          setSyncFeedback(
            value.ok
              ? `Updated catalog (${latestModelCountRef.current} models).`
              : `Model update failed: ${value.error ?? "Unknown bridge error"}`,
          );
        }
        if (command.type === "capture-diagnostics") {
          setCapturingDiagnostics(false);
          if (!value.ok) {
            setDiagnosticsReport(
              JSON.stringify(
                { captureError: value.error ?? "The bridge could not capture diagnostics." },
                null,
                2,
              ),
            );
          }
        }
        if (!value.ok) {
          setCommandError(value.error ?? "The T3 Chat bridge command failed.");
        }
      }
    };

    webview.addEventListener("dom-ready", handleDomReady);
    webview.addEventListener("did-start-loading", handleNavigationStart);
    webview.addEventListener("did-stop-loading", handleNavigationStop);
    webview.addEventListener("ipc-message", handleIpcMessage);
    return () => {
      webview.removeEventListener("dom-ready", handleDomReady);
      webview.removeEventListener("did-start-loading", handleNavigationStart);
      webview.removeEventListener("did-stop-loading", handleNavigationStop);
      webview.removeEventListener("ipc-message", handleIpcMessage);
    };
  }, [config, sendBridgeCommand, setNavigationTarget]);

  return (
    <SidebarInset className="relative h-dvh min-h-0 overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 flex-1 flex-col">
        <header
          className={`flex h-[52px] shrink-0 items-center gap-3 border-b border-border px-4 ${COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS}`}
        >
          <MessageCircleIcon className="size-4 text-muted-foreground" />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">T3 Chat bridge</h1>
            <p className="truncate text-[11px] text-muted-foreground">
              Experimental native UI over a persistent web session
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
              {statusLabel(snapshot)}
            </span>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setWebSessionVisible((visible) => !visible)}
            >
              {webSessionVisible ? (
                <EyeOffIcon className="size-3.5" />
              ) : (
                <EyeIcon className="size-3.5" />
              )}
              {webSessionVisible ? "Hide web session" : "Show web session"}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              aria-label="Open T3 Chat DevTools"
              title="Open T3 Chat DevTools"
              disabled={!webviewReady}
              onClick={() => webviewRef.current?.openDevTools()}
            >
              <PanelRightOpenIcon className="size-3.5" />
              Webview DevTools
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!webviewReady || capturingDiagnostics}
              onClick={handleCaptureDiagnostics}
            >
              <BugIcon className="size-3.5" />
              {capturingDiagnostics ? "Capturing…" : "Bridge diagnostics"}
            </Button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(280px,45%)]">
          <section className="flex min-h-0 flex-col border-r border-border">
            <T3ChatConversationTabs
              conversations={snapshot.conversations}
              activeConversationId={activeConversationId}
              onActivate={handleActivateConversation}
              onNewChat={handleNewChat}
            />
            {snapshot.diagnostic || commandError ? (
              <button
                type="button"
                className="border-b border-border/70 px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground"
                onClick={requestInspection}
              >
                {commandError ?? snapshot.diagnostic}
              </button>
            ) : null}
            {syncFeedback ? (
              <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-2 text-xs text-muted-foreground">
                <span>{syncFeedback}</span>
                {syncFeedback.startsWith("Model sync failed") ? (
                  <button
                    type="button"
                    className="shrink-0 text-primary hover:underline"
                    onClick={handleCaptureDiagnostics}
                  >
                    Capture diagnostics
                  </button>
                ) : null}
              </div>
            ) : null}

            <T3ChatMessages messages={messages} streaming={snapshot.streaming} />

            <div className="shrink-0 px-4 pb-4 pt-2">
              <T3ChatComposer
                prompt={prompt}
                model={model}
                models={mergeT3ChatModelCatalog(snapshot.models, [], DEFAULT_T3_CHAT_MODELS)}
                effort={effort}
                searchEnabled={searchEnabled}
                authenticated={authenticated}
                canSend={canSend}
                sendTargetAvailable={sendTargetAvailable}
                sending={sending}
                streaming={snapshot.streaming}
                syncingModels={syncingModels}
                onPromptChange={setPrompt}
                onModelChange={applyModelSelection}
                onEffortChange={setEffort}
                onSearchEnabledChange={setSearchEnabled}
                onDiscoverModels={handleDiscoverModels}
                onSend={handleSend}
                onInterrupt={handleInterrupt}
              />
            </div>
          </section>

          <section className="relative min-h-0 overflow-hidden bg-muted/20">
            {!webSessionVisible ? (
              <div className="absolute inset-0 z-20 grid place-items-center px-8 text-center">
                <div className="max-w-sm">
                  <EyeOffIcon className="mx-auto mb-3 size-6 text-muted-foreground/60" />
                  <p className="text-sm font-medium">Web session hidden</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The guest remains active behind this notice and continues pushing DOM changes.
                  </p>
                </div>
              </div>
            ) : null}
            {config?.t3ChatPreloadUrl ? (
              <div style={webviewPresentation}>
                <webview
                  ref={setWebviewRef}
                  src="https://t3.chat/"
                  partition={config.partition}
                  preload={config.t3ChatPreloadUrl}
                  webpreferences={config.t3ChatWebPreferences}
                  className="size-full bg-background"
                />
              </div>
            ) : (
              <div className="grid h-full place-items-center text-sm text-muted-foreground">
                Loading the desktop bridge…
              </div>
            )}
          </section>
        </div>
      </div>
      {diagnosticsOpen ? (
        <div className="absolute inset-0 z-50 grid place-items-center bg-background/70 p-6 backdrop-blur-sm">
          <section className="flex h-full max-h-[760px] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl">
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
              <BugIcon className="size-4 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">T3 Chat bridge diagnostics</h2>
                <p className="truncate text-[11px] text-muted-foreground">
                  Includes selector counts, model controls, code-block DOM, and the bridge trace.
                </p>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={!diagnosticsReport}
                onClick={handleCopyDiagnostics}
              >
                <CopyIcon className="size-3.5" />
                {diagnosticsCopied ? "Copied" : "Copy report"}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Close diagnostics"
                onClick={() => setDiagnosticsOpen(false)}
              >
                <XIcon className="size-3.5" />
              </Button>
            </header>
            <div className="min-h-0 flex-1 p-3">
              {diagnosticsReport ? (
                <textarea
                  readOnly
                  spellCheck={false}
                  value={diagnosticsReport}
                  className="size-full resize-none rounded-lg border border-border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed outline-none"
                  aria-label="T3 Chat bridge diagnostics report"
                />
              ) : (
                <div className="grid h-full place-items-center text-sm text-muted-foreground">
                  Capturing the live webview state…
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </SidebarInset>
  );
}
