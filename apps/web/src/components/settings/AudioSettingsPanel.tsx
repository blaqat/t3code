import {
  DEFAULT_UI_SOUND_EVENT_CUES,
  DEFAULT_UI_SOUND_EVENTS,
  DEFAULT_UI_SOUND_PACK,
  DEFAULT_UI_SOUND_VOLUME,
  MAX_UI_SOUND_VOLUME,
  MIN_UI_SOUND_VOLUME,
  UI_SOUND_EVENT_KEYS,
  UI_SOUND_EVENT_LABELS,
  UI_SOUND_ONE_SHOT_CUES,
  UI_SOUND_PACKS,
  type UiSoundCue,
  type UiSoundEventKey,
  type UiSoundPack,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { ChevronDownIcon, PlayIcon, SearchIcon } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";

import { previewUiSound } from "~/audio/desktopUiSounds";
import { Button } from "~/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "~/components/ui/combobox";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { isElectron } from "~/env";
import { usePrimarySettings, useUpdatePrimarySettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";

import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const PACK_LABELS = {
  minimal: "Minimal",
  soft: "Soft",
  organic: "Organic",
  dreamy: "Dreamy",
  zen: "Zen",
} as const satisfies Record<UiSoundPack, string>;

function CuePicker({
  value,
  onValueChange,
  ariaLabel,
}: {
  readonly value: UiSoundCue;
  readonly onValueChange: (next: UiSoundCue) => void;
  readonly ariaLabel: string;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (normalized.length === 0) return UI_SOUND_ONE_SHOT_CUES;
    return UI_SOUND_ONE_SHOT_CUES.filter((cue) => cue.toLocaleLowerCase().includes(normalized));
  }, [query]);

  return (
    <Combobox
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

export function AudioSettingsPanel() {
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();

  if (!isElectron) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="audio" title="Audio">
          <p className="px-1 text-sm text-muted-foreground">
            UI sound cues are available in the desktop app.
          </p>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  const volumeRatio =
    (settings.uiSoundVolume - MIN_UI_SOUND_VOLUME) /
    (MAX_UI_SOUND_VOLUME - MIN_UI_SOUND_VOLUME || 1);
  const volumeSliderStyle = {
    "--glass-slider-progress": `${volumeRatio * 100}%`,
    "--glass-slider-fill-offset": `${0.5 - volumeRatio}rem`,
  } as CSSProperties;

  const preview = (cue: UiSoundCue) => {
    previewUiSound({
      pack: settings.uiSoundPack,
      volume: settings.uiSoundVolume,
      cue,
    });
  };

  const patchEvent = (
    eventKey: UiSoundEventKey,
    patch: Partial<{ enabled: boolean; cue: UiSoundCue }>,
  ) => {
    updateSettings({
      uiSoundEvents: {
        ...settings.uiSoundEvents,
        [eventKey]: {
          ...settings.uiSoundEvents[eventKey],
          ...patch,
        },
      },
    });
  };

  return (
    <SettingsPageContainer>
      <SettingsSection id="audio" title="Audio">
        <SettingsRow
          {...searchableSetting("ui-sounds")}
          description="Opt-in short cues for thread and toast events. Off until enabled."
          resetAction={
            settings.uiSoundsEnabled !== DEFAULT_UNIFIED_SETTINGS.uiSoundsEnabled ? (
              <SettingResetButton
                label="UI sounds"
                onClick={() =>
                  updateSettings({ uiSoundsEnabled: DEFAULT_UNIFIED_SETTINGS.uiSoundsEnabled })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.uiSoundsEnabled}
              onCheckedChange={(checked) => updateSettings({ uiSoundsEnabled: Boolean(checked) })}
              aria-label="Enable UI sounds"
            />
          }
        />

        <SettingsRow
          {...searchableSetting("ui-sound-volume")}
          description="Independent of OS volume. Up to 200% for quieter packs."
          resetAction={
            settings.uiSoundVolume !== DEFAULT_UI_SOUND_VOLUME ? (
              <SettingResetButton
                label="sound volume"
                onClick={() => updateSettings({ uiSoundVolume: DEFAULT_UI_SOUND_VOLUME })}
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 sm:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="ui-sound-volume"
              >
                {settings.uiSoundVolume}%
              </output>
              <input
                aria-label="UI sound volume"
                className="glass-opacity-slider min-w-0 flex-1"
                id="ui-sound-volume"
                max={MAX_UI_SOUND_VOLUME}
                min={MIN_UI_SOUND_VOLUME}
                onChange={(event) => {
                  const uiSoundVolume = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(uiSoundVolume) &&
                    uiSoundVolume >= MIN_UI_SOUND_VOLUME &&
                    uiSoundVolume <= MAX_UI_SOUND_VOLUME
                  ) {
                    updateSettings({ uiSoundVolume });
                  }
                }}
                step={5}
                style={volumeSliderStyle}
                type="range"
                value={settings.uiSoundVolume}
              />
            </div>
          }
        />

        <SettingsRow
          {...searchableSetting("ui-sound-feel")}
          description="uisfx personality applied to every event."
          resetAction={
            settings.uiSoundPack !== DEFAULT_UI_SOUND_PACK ? (
              <SettingResetButton
                label="sound feel"
                onClick={() => updateSettings({ uiSoundPack: DEFAULT_UI_SOUND_PACK })}
              />
            ) : null
          }
          control={
            <div className="flex items-center gap-2">
              <Select
                value={settings.uiSoundPack}
                onValueChange={(value) => {
                  if (
                    typeof value === "string" &&
                    (UI_SOUND_PACKS as readonly string[]).includes(value)
                  ) {
                    updateSettings({ uiSoundPack: value as UiSoundPack });
                  }
                }}
              >
                <SelectTrigger className="w-full sm:w-36" aria-label="Sound feel">
                  <SelectValue>
                    {PACK_LABELS[settings.uiSoundPack] ?? settings.uiSoundPack}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {UI_SOUND_PACKS.map((pack) => (
                    <SelectItem hideIndicator key={pack} value={pack}>
                      {PACK_LABELS[pack]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-8 shrink-0"
                aria-label="Preview sound feel"
                onClick={() => preview(DEFAULT_UI_SOUND_EVENT_CUES.threadDone)}
              >
                <PlayIcon className="size-3.5" />
              </Button>
            </div>
          }
        />

        {UI_SOUND_EVENT_KEYS.map((eventKey) => {
          const event = settings.uiSoundEvents[eventKey];
          const defaultEvent = DEFAULT_UI_SOUND_EVENTS[eventKey];
          const searchId = `ui-sound-event-${eventKey}` as const;
          return (
            <SettingsRow
              key={eventKey}
              {...searchableSetting(searchId)}
              description={
                eventKey === "threadWake"
                  ? "Timer wake and manual unsnooze"
                  : eventKey === "threadDone"
                    ? "When a thread becomes ready, including the one you are viewing"
                    : eventKey === "threadStop"
                      ? "When you stop a running thread"
                      : eventKey === "threadCreate"
                        ? "New thread button and newly created threads"
                        : UI_SOUND_EVENT_LABELS[eventKey]
              }
              resetAction={
                event.enabled !== defaultEvent.enabled || event.cue !== defaultEvent.cue ? (
                  <SettingResetButton
                    label={UI_SOUND_EVENT_LABELS[eventKey]}
                    onClick={() =>
                      updateSettings({
                        uiSoundEvents: {
                          ...settings.uiSoundEvents,
                          [eventKey]: defaultEvent,
                        },
                      })
                    }
                  />
                ) : null
              }
              control={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Switch
                    checked={event.enabled}
                    onCheckedChange={(checked) =>
                      patchEvent(eventKey, { enabled: Boolean(checked) })
                    }
                    aria-label={`${UI_SOUND_EVENT_LABELS[eventKey]} enabled`}
                  />
                  <CuePicker
                    value={event.cue}
                    onValueChange={(cue) => patchEvent(eventKey, { cue })}
                    ariaLabel={`${UI_SOUND_EVENT_LABELS[eventKey]} sound`}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label={`Preview ${UI_SOUND_EVENT_LABELS[eventKey]}`}
                    onClick={() => preview(event.cue)}
                  >
                    <PlayIcon className="size-3.5" />
                  </Button>
                </div>
              }
            />
          );
        })}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
