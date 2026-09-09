import { UI_SOUND_ONE_SHOT_CUES, type UiSoundCue } from "@t3tools/contracts";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";

import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "~/components/ui/combobox";
import { cn } from "~/lib/utils";

export function UiSoundCuePicker({
  value,
  onValueChange,
  ariaLabel,
  disabled,
}: {
  readonly value: UiSoundCue;
  readonly onValueChange: (next: UiSoundCue) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (normalized.length === 0) return UI_SOUND_ONE_SHOT_CUES;
    return UI_SOUND_ONE_SHOT_CUES.filter((cue) => cue.toLocaleLowerCase().includes(normalized));
  }, [query]);

  return (
    <Combobox
      disabled={disabled}
      items={[...UI_SOUND_ONE_SHOT_CUES]}
      filteredItems={[...filtered]}
      value={value}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(next) => {
        if (typeof next !== "string") return;
        if ((UI_SOUND_ONE_SHOT_CUES as readonly string[]).includes(next)) {
          onValueChange(next as UiSoundCue);
        }
        setQuery("");
      }}
    >
      <ComboboxTrigger
        className={cn(
          "inline-flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-left text-sm outline-none transition-colors",
          "hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring sm:w-40",
        )}
        aria-label={ariaLabel}
      >
        <span className="min-w-0 flex-1 truncate leading-none">{value}</span>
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
              placeholder="Search sounds…"
              showTrigger={false}
              size="sm"
              unstyled
              aria-label={`${ariaLabel} search`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
        <ComboboxEmpty className="empty:h-0 empty:p-0 not-empty:px-3 not-empty:py-6 text-center text-sm text-muted-foreground">
          No sounds match.
        </ComboboxEmpty>
        <ComboboxList className="max-h-64 min-w-0 overflow-y-auto overscroll-contain not-empty:px-1 not-empty:pt-0.5 not-empty:pb-1">
          {filtered.map((cue) => (
            <ComboboxItem key={cue} value={cue}>
              {cue}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
