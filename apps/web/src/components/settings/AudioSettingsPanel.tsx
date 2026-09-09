import {
  DEFAULT_UI_SOUND_EVENT_CUES,
  DEFAULT_UI_SOUND_EVENTS,
  DEFAULT_UI_SOUND_PACK,
  DEFAULT_UI_SOUND_VOLUME,
  MAX_UI_SOUND_VOLUME,
  MIN_UI_SOUND_VOLUME,
  UI_SOUND_EVENT_KEYS,
  UI_SOUND_EVENT_LABELS,
  UI_SOUND_PACKS,
  patchSnapShotCaptureSound,
  type UiSoundCue,
  type UiSoundEventKey,
  type UiSoundPack,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { PlayIcon } from "lucide-react";
import { type CSSProperties } from "react";

import { previewUiSound } from "~/audio/desktopUiSounds";
import { Button } from "~/components/ui/button";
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

import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { UiSoundCuePicker } from "./UiSoundCuePicker";

const PACK_LABELS = {
  minimal: "Minimal",
  soft: "Soft",
  organic: "Organic",
  dreamy: "Dreamy",
  zen: "Zen",
} as const satisfies Record<UiSoundPack, string>;

function uiSoundEventDescription(eventKey: UiSoundEventKey): string {
  switch (eventKey) {
    case "threadWake":
      return "Timer wake and manual unsnooze";
    case "threadDone":
      return "When a thread becomes ready, including the one you are viewing";
    case "threadStop":
      return "When you stop a running thread";
    case "threadCreate":
      return "New thread button and newly created threads";
    case "snapShotCapture":
      return "When you capture a window. Uses sound feel even if UI sounds are off.";
    default:
      return UI_SOUND_EVENT_LABELS[eventKey];
  }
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
    if (eventKey === "snapShotCapture") {
      updateSettings(
        patchSnapShotCaptureSound(settings.uiSoundEvents, settings.snapShotPlaySound, patch),
      );
      return;
    }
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
          const enabled =
            eventKey === "snapShotCapture" ? settings.snapShotPlaySound : event.enabled;
          return (
            <SettingsRow
              key={eventKey}
              {...searchableSetting(searchId)}
              description={uiSoundEventDescription(eventKey)}
              resetAction={
                enabled !== defaultEvent.enabled || event.cue !== defaultEvent.cue ? (
                  <SettingResetButton
                    label={UI_SOUND_EVENT_LABELS[eventKey]}
                    onClick={() =>
                      eventKey === "snapShotCapture"
                        ? updateSettings(
                            patchSnapShotCaptureSound(
                              settings.uiSoundEvents,
                              settings.snapShotPlaySound,
                              defaultEvent,
                            ),
                          )
                        : updateSettings({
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
                    checked={enabled}
                    onCheckedChange={(checked) =>
                      patchEvent(eventKey, { enabled: Boolean(checked) })
                    }
                    aria-label={`${UI_SOUND_EVENT_LABELS[eventKey]} enabled`}
                  />
                  <UiSoundCuePicker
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
