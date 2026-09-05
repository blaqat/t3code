"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  PROVIDER_UPGRADE_COMMAND_MAX_ARGS,
  PROVIDER_UPGRADE_COMMAND_MAX_CHARS,
  providerUpgradeCommandLength,
  type ProviderUpgradeCommand,
} from "@t3tools/contracts";

import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";

export { PROVIDER_UPGRADE_COMMAND_MAX_ARGS };

/**
 * Argv words carry no control characters (see the contracts schema). A pasted
 * multi-line value collapses to spaces rather than being split: this editor
 * only ever produces literal argv, so splitting on whitespace would be shell
 * word-splitting by another name and would mishandle quoted paths.
 */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

export function sanitizeProviderUpgradeCommandWord(value: string): string {
  return value.replace(CONTROL_CHARACTERS, " ").trim().slice(0, PROVIDER_UPGRADE_COMMAND_MAX_CHARS);
}

export interface ProviderUpgradeCommandDraft {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
}

/**
 * Turn the editor's rows into the value persisted on the instance envelope.
 * A blank executable means "no custom command", which is what restores the
 * driver's ownership-derived maintenance. Blank argument rows are dropped so
 * a half-typed row never becomes an empty argv word.
 */
export function buildProviderUpgradeCommand(
  draft: ProviderUpgradeCommandDraft,
): ProviderUpgradeCommand | undefined {
  const executable = sanitizeProviderUpgradeCommandWord(draft.executable);
  if (executable.length === 0) {
    return undefined;
  }
  const args = draft.args
    .map(sanitizeProviderUpgradeCommandWord)
    .filter((arg) => arg.length > 0)
    .slice(0, PROVIDER_UPGRADE_COMMAND_MAX_ARGS);
  return { executable, args };
}

/**
 * Why the draft cannot be saved, or null when it can. The server applies the
 * same limits through the schema; stating them here keeps an over-budget
 * command from being silently truncated on its way to settings.
 */
export function providerUpgradeCommandDraftIssue(
  draft: ProviderUpgradeCommandDraft,
): string | null {
  const command = buildProviderUpgradeCommand(draft);
  if (!command) {
    return null;
  }
  if (
    draft.args.filter((arg) => sanitizeProviderUpgradeCommandWord(arg).length > 0).length >
    PROVIDER_UPGRADE_COMMAND_MAX_ARGS
  ) {
    return `An upgrade command takes at most ${PROVIDER_UPGRADE_COMMAND_MAX_ARGS} arguments.`;
  }
  if (providerUpgradeCommandLength(command) > PROVIDER_UPGRADE_COMMAND_MAX_CHARS) {
    return `An upgrade command may not exceed ${PROVIDER_UPGRADE_COMMAND_MAX_CHARS} characters.`;
  }
  return null;
}

let argumentDraftId = 0;
const nextArgumentDraftId = () => `provider-upgrade-arg-${argumentDraftId++}`;

interface ArgumentRow {
  readonly id: string;
  readonly value: string;
}

function makeArgumentRows(args: ReadonlyArray<string>): ReadonlyArray<ArgumentRow> {
  return args.map((value, index) => ({ id: `${index}:${value}`, value }));
}

function commandsEqual(
  left: ProviderUpgradeCommand | undefined,
  right: ProviderUpgradeCommand | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }
  return (
    left.executable === right.executable &&
    left.args.length === right.args.length &&
    left.args.every((arg, index) => arg === right.args[index])
  );
}

/**
 * Editor for a provider instance's upgrade command.
 *
 * The executable and each argument are separate fields on purpose. T3 Code
 * spawns them directly, so there is no command line for a shell to re-parse
 * and nothing an argument can do beyond being one argument.
 */
export function ProviderMaintenanceSettings({
  idPrefix,
  value,
  defaultCommand,
  onChange,
}: {
  readonly idPrefix: string;
  readonly value: ProviderUpgradeCommand | undefined;
  /** Command the server derived from the install, shown as the placeholder. */
  readonly defaultCommand?: string | null | undefined;
  readonly onChange: (next: ProviderUpgradeCommand | undefined) => void;
}) {
  const [executable, setExecutable] = useState(value?.executable ?? "");
  const [argumentRows, setArgumentRows] = useState<ReadonlyArray<ArgumentRow>>(() =>
    makeArgumentRows(value?.args ?? []),
  );
  const lastPublishedRef = useRef<ProviderUpgradeCommand | undefined>(undefined);
  const previousValueRef = useRef(value);

  // Reset the rows when the envelope changes underneath the editor (another
  // device wrote settings, or the user reset the instance), but not when the
  // change is the write this editor just made.
  useEffect(() => {
    const previousValue = previousValueRef.current;
    const lastPublished = lastPublishedRef.current;
    previousValueRef.current = value;
    lastPublishedRef.current = undefined;
    if (commandsEqual(previousValue, value) || commandsEqual(lastPublished, value)) {
      return;
    }
    setExecutable(value?.executable ?? "");
    setArgumentRows(makeArgumentRows(value?.args ?? []));
  }, [value]);

  const draft: ProviderUpgradeCommandDraft = {
    executable,
    args: argumentRows.map((row) => row.value),
  };
  const issue = providerUpgradeCommandDraftIssue(draft);

  const publish = (nextDraft: ProviderUpgradeCommandDraft) => {
    if (providerUpgradeCommandDraftIssue(nextDraft) !== null) {
      return;
    }
    const command = buildProviderUpgradeCommand(nextDraft);
    lastPublishedRef.current = command;
    onChange(command);
  };

  const commitExecutable = (next: string) => {
    const sanitized = sanitizeProviderUpgradeCommandWord(next);
    setExecutable(sanitized);
    publish({ ...draft, executable: sanitized });
  };

  const commitArgument = (id: string, next: string) => {
    const sanitized = sanitizeProviderUpgradeCommandWord(next);
    const nextRows = argumentRows.map((row) =>
      row.id === id ? { ...row, value: sanitized } : row,
    );
    setArgumentRows(nextRows);
    publish({ ...draft, args: nextRows.map((row) => row.value) });
  };

  const removeArgument = (id: string) => {
    const nextRows = argumentRows.filter((row) => row.id !== id);
    setArgumentRows(nextRows);
    publish({ ...draft, args: nextRows.map((row) => row.value) });
  };

  const addArgument = () =>
    setArgumentRows([...argumentRows, { id: nextArgumentDraftId(), value: "" }]);

  return (
    <div className="mt-3 min-w-0 space-y-2">
      <DraftInput
        id={`${idPrefix}-upgrade-executable`}
        size="sm"
        className="min-w-0 font-mono"
        value={executable}
        onCommit={commitExecutable}
        placeholder={defaultCommand ?? "Executable or absolute path"}
        spellCheck={false}
        aria-label="Upgrade command executable"
      />
      {argumentRows.map((row, index) => (
        <div key={row.id} className="flex min-w-0 items-center gap-1.5">
          <DraftInput
            size="sm"
            className="min-w-0 flex-1 font-mono"
            value={row.value}
            onCommit={(next) => commitArgument(row.id, next)}
            placeholder={`Argument ${index + 1}`}
            spellCheck={false}
            aria-label={`Upgrade command argument ${index + 1}`}
          />
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="[--control-icon-color:currentColor] hover:text-destructive"
            onClick={() => removeArgument(row.id)}
            aria-label={`Remove upgrade command argument ${index + 1}`}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ))}
      <div className="flex min-h-[1.875rem] flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <span className="mr-auto text-xs text-muted-foreground">
          {issue ??
            "Each field is one argument. T3 Code runs them directly, never through a shell."}
        </span>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          disabled={argumentRows.length >= PROVIDER_UPGRADE_COMMAND_MAX_ARGS}
          onClick={addArgument}
        >
          <PlusIcon className="size-3" />
          Add argument
        </Button>
      </div>
    </div>
  );
}
