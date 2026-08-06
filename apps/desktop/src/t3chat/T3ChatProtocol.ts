import type { DesktopT3ChatBridgeCommand } from "@t3tools/contracts";

export const T3_CHAT_BRIDGE_COMMAND_CHANNEL = "t3chat:bridge-command";
export const T3_CHAT_BRIDGE_EVENT_CHANNEL = "t3chat:bridge-event";
export const T3_CHAT_ORIGIN = "https://t3.chat";

export function isT3ChatModelShortcutActionLabel(value: string): boolean {
  return /\b(?:copy\s+shortcut(?:\s+link)?|shortcut\s+(?:link|url)|(?:share|search)\s+url)\b/i.test(
    value,
  );
}

export function isT3ChatBridgeCommand(value: unknown): value is DesktopT3ChatBridgeCommand {
  if (typeof value !== "object" || value === null) return false;
  const command = value as Record<string, unknown>;
  if (typeof command.requestId !== "string" || command.requestId.length === 0) return false;
  if (
    command.type === "inspect" ||
    command.type === "interrupt" ||
    command.type === "discover-models" ||
    command.type === "capture-diagnostics"
  ) {
    return true;
  }
  if (command.type === "set-model") {
    return (
      typeof command.modelId === "string" &&
      command.modelId.trim().length > 0 &&
      command.modelId.length <= 200 &&
      typeof command.modelLabel === "string" &&
      command.modelLabel.trim().length > 0 &&
      command.modelLabel.length <= 200 &&
      typeof command.provider === "string" &&
      command.provider.length <= 100
    );
  }
  return (
    command.type === "send-message" &&
    typeof command.text === "string" &&
    command.text.trim().length > 0 &&
    command.text.length <= 100_000
  );
}
