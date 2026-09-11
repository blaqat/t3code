import { ChevronDownIcon, SearchIcon, UploadIcon } from "lucide-react";
import { Fragment, useMemo, useRef, useState, type ChangeEvent } from "react";

import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import {
  activeUiThemeHasSyntax,
  bundledShikiThemeLabel,
  bundledShikiThemesForAppearance,
  installImportedSyntaxTheme,
  isDefaultSyntaxHighlightingPreference,
  parseShikiSyntaxThemeFile,
  resetSyntaxHighlightingPreference,
  setSyntaxHighlightingChoice,
  syntaxHighlightingChoiceLabel,
  useImportedSyntaxThemes,
  useSyntaxHighlightingPreference,
  type SyntaxHighlightingChoice,
} from "../../syntaxHighlightingTheme";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "~/components/ui/combobox";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { describeOversizedThemeFile } from "./ThemeImportDialog";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

type SyntaxPickerOption = {
  readonly id: string;
  readonly label: string;
  readonly choice: SyntaxHighlightingChoice;
  readonly group: "Current" | "Imported" | "Shiki";
};

function optionId(choice: SyntaxHighlightingChoice): string {
  if (choice.type === "match") return "match";
  if (choice.type === "pierre") return "pierre";
  if (choice.type === "bundled") return `bundled:${choice.name}`;
  return `imported:${choice.id}`;
}

export function SyntaxHighlightingSettingsRow() {
  const { resolvedTheme } = useTheme();
  const preference = useSyntaxHighlightingPreference();
  const imported = useImportedSyntaxThemes();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const choice = preference[resolvedTheme];
  const matchingThemeHasSyntax = activeUiThemeHasSyntax(resolvedTheme);
  const description =
    choice.type === "match" && !matchingThemeHasSyntax
      ? `The current UI theme has no token colors, so Match theme uses Pierre in ${resolvedTheme} mode. Re-import that VS Code theme or pick a Shiki theme.`
      : `Colors for code in chat, diffs, and the file viewer. This applies to ${resolvedTheme} mode.`;

  const options = useMemo((): ReadonlyArray<SyntaxPickerOption> => {
    const current: SyntaxPickerOption[] = [
      {
        id: "match",
        label: matchingThemeHasSyntax ? "Match theme" : "Match theme (Pierre)",
        choice: { type: "match" },
        group: "Current",
      },
      { id: "pierre", label: "Pierre", choice: { type: "pierre" }, group: "Current" },
    ];
    const importedOptions = imported.map((theme) => ({
      id: `imported:${theme.id}`,
      label:
        theme.appearance === resolvedTheme ? theme.label : `${theme.label} (${theme.appearance})`,
      choice: { type: "imported" as const, id: theme.id },
      group: "Imported" as const,
    }));
    const shiki = bundledShikiThemesForAppearance(resolvedTheme).map((name) => ({
      id: `bundled:${name}`,
      label: bundledShikiThemeLabel(name),
      choice: { type: "bundled" as const, name },
      group: "Shiki" as const,
    }));
    return [...current, ...importedOptions, ...shiki];
  }, [imported, matchingThemeHasSyntax, resolvedTheme]);

  const selectedId = optionId(choice);
  const selectedLabel = syntaxHighlightingChoiceLabel(choice, resolvedTheme);
  const optionIds = useMemo(() => options.map((option) => option.id), [options]);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (normalized.length === 0) return options;
    return options.filter(
      (option) =>
        option.label.toLocaleLowerCase().includes(normalized) ||
        option.group.toLocaleLowerCase().includes(normalized),
    );
  }, [options, query]);

  const importFile = async (file: File) => {
    const oversized = describeOversizedThemeFile(file.size);
    if (oversized) {
      toastManager.add(stackedThreadToast({ type: "error", title: oversized }));
      return;
    }
    try {
      const value: unknown = JSON.parse(await file.text());
      const syntaxTheme = parseShikiSyntaxThemeFile(value);
      installImportedSyntaxTheme(syntaxTheme);
      setSyntaxHighlightingChoice(syntaxTheme.appearance, {
        type: "imported",
        id: syntaxTheme.id,
      });
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: `Using ${syntaxTheme.label} for code highlighting`,
        }),
      );
    } catch (cause) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: cause instanceof Error ? cause.message : "That highlighting theme is invalid.",
        }),
      );
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void importFile(file);
  };

  return (
    <SettingsRow
      {...searchableSetting("code-highlighting")}
      description={description}
      resetAction={
        !isDefaultSyntaxHighlightingPreference(preference) ? (
          <SettingResetButton
            label="code highlighting"
            onClick={() => resetSyntaxHighlightingPreference()}
          />
        ) : null
      }
      control={
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Combobox
            items={optionIds}
            filteredItems={filtered.map((option) => option.id)}
            value={optionIds.includes(selectedId) ? selectedId : "match"}
            onOpenChange={(open) => {
              if (!open) setQuery("");
            }}
            onValueChange={(next) => {
              if (typeof next !== "string") return;
              const selected = options.find((option) => option.id === next);
              if (!selected) return;
              setSyntaxHighlightingChoice(resolvedTheme, selected.choice);
              setQuery("");
            }}
          >
            <ComboboxTrigger
              className={cn(
                "inline-flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-left text-sm outline-none transition-colors",
                "hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring sm:w-52",
              )}
              aria-label="Code highlighting"
            >
              <span className="min-w-0 flex-1 truncate leading-none">{selectedLabel}</span>
              <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
            </ComboboxTrigger>
            <ComboboxPopup align="end" className="flex w-72 flex-col overflow-hidden">
              <div className="min-w-0 shrink-0 px-3 pt-2.5">
                <div className="relative -translate-y-px border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
                  <SearchIcon
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1.5 left-0 size-4 shrink-0 text-muted-foreground/55"
                  />
                  <ComboboxInput
                    className="[&_input]:h-6.5 [&_input]:ps-5 [&_input]:font-sans [&_input]:leading-6.5"
                    inputClassName="rounded-none bg-transparent text-sm shadow-none ring-0"
                    placeholder="Search highlighting…"
                    showTrigger={false}
                    size="sm"
                    unstyled
                    aria-label="Code highlighting search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
              </div>
              <ComboboxEmpty className="empty:h-0 empty:p-0 not-empty:px-3 not-empty:py-6 text-center text-sm text-muted-foreground">
                No highlighting themes match.
              </ComboboxEmpty>
              <ComboboxList className="max-h-64 min-w-0 overflow-y-auto overscroll-contain not-empty:px-1 not-empty:pt-0.5 not-empty:pb-1">
                {filtered.map((option, index) => {
                  const previous = filtered[index - 1];
                  return (
                    <Fragment key={option.id}>
                      {option.group !== previous?.group ? (
                        <div className="px-2 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          {option.group}
                        </div>
                      ) : null}
                      <ComboboxItem value={option.id}>{option.label}</ComboboxItem>
                    </Fragment>
                  );
                })}
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
          <input
            ref={fileInputRef}
            accept=".json,application/json"
            className="sr-only"
            onChange={handleFileChange}
            type="file"
          />
          <Button
            size="sm"
            variant="outline"
            aria-label="Import highlighting theme"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon />
            Import
          </Button>
        </div>
      }
    />
  );
}
