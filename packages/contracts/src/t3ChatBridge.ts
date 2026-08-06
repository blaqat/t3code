import * as Schema from "effect/Schema";

export const T3_CHAT_BRIDGE_COMMAND_CHANNEL = "t3chat:bridge-command";
export const T3_CHAT_BRIDGE_EVENT_CHANNEL = "t3chat:bridge-event";

export const DesktopT3ChatMessageRole = Schema.Literals(["user", "assistant", "unknown"]);
export type DesktopT3ChatMessageRole = typeof DesktopT3ChatMessageRole.Type;

export const DesktopT3ChatMessageStats = Schema.Struct({
  modelLabel: Schema.NullOr(Schema.String),
  tokensPerSecond: Schema.NullOr(Schema.Number),
  tokenCount: Schema.NullOr(Schema.Number),
  timeToFirstSec: Schema.NullOr(Schema.Number),
});
export type DesktopT3ChatMessageStats = typeof DesktopT3ChatMessageStats.Type;

export const DesktopT3ChatMessage = Schema.Struct({
  id: Schema.String,
  role: DesktopT3ChatMessageRole,
  text: Schema.String,
  // Optional so persisted snapshots emitted before native transcript stats keep decoding.
  stats: Schema.optional(Schema.NullOr(DesktopT3ChatMessageStats)),
});
export type DesktopT3ChatMessage = typeof DesktopT3ChatMessage.Type;

export const DesktopT3ChatModel = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  provider: Schema.String,
  openRouterId: Schema.NullOr(Schema.String),
  shortcutUrl: Schema.String,
  capabilities: Schema.Array(Schema.String),
});
export type DesktopT3ChatModel = typeof DesktopT3ChatModel.Type;

export const DesktopT3ChatConversation = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  url: Schema.String,
  active: Schema.Boolean,
});
export type DesktopT3ChatConversation = typeof DesktopT3ChatConversation.Type;

export const DesktopT3ChatBridgeStatus = Schema.Literals([
  "loading",
  "challenge",
  "login-required",
  "ready",
  "unsupported",
]);
export type DesktopT3ChatBridgeStatus = typeof DesktopT3ChatBridgeStatus.Type;

export const DesktopT3ChatBridgeSnapshot = Schema.Struct({
  status: DesktopT3ChatBridgeStatus,
  url: Schema.String,
  title: Schema.String,
  composerAvailable: Schema.Boolean,
  streaming: Schema.Boolean,
  diagnostic: Schema.NullOr(Schema.String),
  messages: Schema.Array(DesktopT3ChatMessage),
  models: Schema.Array(DesktopT3ChatModel),
  conversations: Schema.Array(DesktopT3ChatConversation),
  activeConversationId: Schema.NullOr(Schema.String),
});
export type DesktopT3ChatBridgeSnapshot = typeof DesktopT3ChatBridgeSnapshot.Type;

export const DesktopT3ChatBridgeCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("send-message"),
    requestId: Schema.String,
    text: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("inspect"),
    requestId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("interrupt"),
    requestId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("discover-models"),
    requestId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("set-model"),
    requestId: Schema.String,
    modelId: Schema.String,
    modelLabel: Schema.String,
    provider: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("capture-diagnostics"),
    requestId: Schema.String,
  }),
]);
export type DesktopT3ChatBridgeCommand = typeof DesktopT3ChatBridgeCommand.Type;

export const DesktopT3ChatBridgeEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    snapshot: DesktopT3ChatBridgeSnapshot,
  }),
  Schema.Struct({
    type: Schema.Literal("command-result"),
    requestId: Schema.String,
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("diagnostics"),
    requestId: Schema.String,
    report: Schema.String,
  }),
]);
export type DesktopT3ChatBridgeEvent = typeof DesktopT3ChatBridgeEvent.Type;
