import type { DesktopInstalledFont } from "@t3tools/contracts";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "~/components/ui/combobox";
import { isElectron } from "~/env";
import { quoteCssFontFamily } from "~/lib/fontFamily";
import { cn } from "~/lib/utils";

const DEFAULT_OPTION_VALUE = "__t3-default-font__";

export interface DesktopFontOption {
  readonly value: string;
  readonly label: string;
  readonly monospace: boolean;
  readonly unavailable?: boolean;
}

export function buildDesktopFontOptions(input: {
  readonly fonts: readonly DesktopInstalledFont[];
  readonly selectedFamily: string;
  readonly preferMonospace: boolean;
  readonly defaultLabel: string;
}): DesktopFontOption[] {
  const options: DesktopFontOption[] = [
    {
      value: DEFAULT_OPTION_VALUE,
      label: input.defaultLabel,
      monospace: input.preferMonospace,
    },
  ];

  const sorted = [...input.fonts].sort((left, right) => {
    if (input.preferMonospace && left.monospace !== right.monospace) {
      return left.monospace ? -1 : 1;
    }
    return left.family.localeCompare(right.family, undefined, { sensitivity: "base" });
  });

  const seen = new Set<string>([DEFAULT_OPTION_VALUE.toLocaleLowerCase()]);
  for (const font of sorted) {
    const key = font.family.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      value: font.family,
      label: font.family,
      monospace: font.monospace,
    });
  }

  const selected = input.selectedFamily.trim();
  if (
    selected.length > 0 &&
    !options.some((option) => option.value.toLocaleLowerCase() === selected.toLocaleLowerCase())
  ) {
    options.splice(1, 0, {
      value: selected,
      label: `${selected} (unavailable)`,
      monospace: input.preferMonospace,
      unavailable: true,
    });
  }

  return options;
}

function resolvePickerValue(selectedFamily: string): string {
  return selectedFamily.trim().length === 0 ? DEFAULT_OPTION_VALUE : selectedFamily;
}

function resolvePersistedFamily(pickerValue: string): string {
  return pickerValue === DEFAULT_OPTION_VALUE ? "" : pickerValue;
}

interface DesktopFontFamilyPickerProps {
  readonly value: string;
  readonly onValueChange: (next: string) => void;
  readonly fonts: readonly DesktopInstalledFont[];
  readonly loading: boolean;
  readonly preferMonospace: boolean;
  readonly defaultLabel: string;
  readonly ariaLabel: string;
}

export function DesktopFontFamilyPicker({
  value,
  onValueChange,
  fonts,
  loading,
  preferMonospace,
  defaultLabel,
  ariaLabel,
}: DesktopFontFamilyPickerProps) {
  const [query, setQuery] = useState("");

  const options = useMemo(
    () =>
      buildDesktopFontOptions({
        fonts,
        selectedFamily: value,
        preferMonospace,
        defaultLabel,
      }),
    [defaultLabel, fonts, preferMonospace, value],
  );

  const selectedValue = resolvePickerValue(value);
  const selectedOption =
    options.find((option) => option.value === selectedValue) ??
    options.find(
      (option) => option.value.toLocaleLowerCase() === value.trim().toLocaleLowerCase(),
    ) ??
    options[0]!;

  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (normalizedQuery.length === 0) return options;
    return options.filter((option) => option.label.toLocaleLowerCase().includes(normalizedQuery));
  }, [options, query]);

  const selectedPreviewFamily =
    selectedOption.value === DEFAULT_OPTION_VALUE
      ? undefined
      : (quoteCssFontFamily(selectedOption.value) ?? undefined);

  return (
    <Combobox
      items={options.map((option) => option.value)}
      filteredItems={filteredOptions.map((option) => option.value)}
      value={selectedOption.value}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(next) => {
        if (typeof next !== "string") return;
        onValueChange(resolvePersistedFamily(next));
        setQuery("");
      }}
    >
      <ComboboxTrigger
        className={cn(
          "inline-flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-left text-sm outline-none transition-colors",
          "hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring sm:w-56",
        )}
        aria-label={ariaLabel}
      >
        <span
          className="min-w-0 flex-1 truncate leading-none"
          style={selectedPreviewFamily ? { fontFamily: selectedPreviewFamily } : undefined}
        >
          {selectedOption.label}
        </span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
      </ComboboxTrigger>
      <ComboboxPopup align="end" className="flex w-80 flex-col overflow-hidden">
        <div className="min-w-0 shrink-0 px-3 pt-2.5">
          <div className="relative -translate-y-px border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1.5 left-0 size-4 shrink-0 text-muted-foreground/55"
            />
            <ComboboxInput
              className="[&_input]:h-6.5 [&_input]:ps-5 [&_input]:font-sans [&_input]:leading-6.5"
              inputClassName="rounded-none bg-transparent text-sm shadow-none ring-0"
              placeholder={loading ? "Loading fonts…" : "Search fonts…"}
              showTrigger={false}
              size="sm"
              unstyled
              aria-label={`${ariaLabel} search`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
        <ComboboxEmpty className="empty:h-0 empty:p-0 not-empty:px-3 not-empty:py-6 text-xs">
          {loading ? "Loading fonts…" : "No matching fonts."}
        </ComboboxEmpty>
        <ComboboxList className="max-h-64 min-w-0 overflow-x-hidden not-empty:px-1 not-empty:pt-0.5 not-empty:pb-1 not-empty:scroll-py-0">
          {filteredOptions.map((option) => {
            const previewFamily =
              option.value === DEFAULT_OPTION_VALUE
                ? undefined
                : (quoteCssFontFamily(option.value) ?? undefined);
            return (
              <ComboboxItem
                hideIndicator
                key={option.value}
                value={option.value}
                className="min-h-8 py-1.5 pe-2"
                contentClassName="flex min-w-0 items-center overflow-hidden"
              >
                <div className="flex w-full min-w-0 items-center justify-between gap-3 overflow-hidden">
                  <span
                    className={cn(
                      "block min-w-0 flex-1 truncate text-sm leading-5",
                      option.unavailable && "text-muted-foreground",
                    )}
                    style={previewFamily ? { fontFamily: previewFamily } : undefined}
                  >
                    {option.label}
                  </span>
                  {option.monospace && option.value !== DEFAULT_OPTION_VALUE ? (
                    <span className="shrink-0 font-sans text-[10px] leading-5 tracking-wide text-muted-foreground/55">
                      mono
                    </span>
                  ) : null}
                </div>
              </ComboboxItem>
            );
          })}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

export function useDesktopInstalledFonts(enabled: boolean) {
  const [fonts, setFonts] = useState<readonly DesktopInstalledFont[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !isElectron) {
      setFonts([]);
      setLoading(false);
      return;
    }

    const bridge = window.desktopBridge;
    if (!bridge?.getInstalledFonts) {
      setFonts([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void bridge
      .getInstalledFonts()
      .then((next) => {
        if (!cancelled) setFonts(Array.isArray(next) ? next : []);
      })
      .catch(() => {
        if (!cancelled) setFonts([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { fonts, loading };
}
