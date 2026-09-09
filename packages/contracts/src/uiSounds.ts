import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Desktop Settings → Audio pack subset (uisfx personalities). */
export const UI_SOUND_PACKS = ["minimal", "soft", "organic", "dreamy", "zen"] as const;
export const UiSoundPack = Schema.Literals(UI_SOUND_PACKS);
export type UiSoundPack = typeof UiSoundPack.Type;
export const DEFAULT_UI_SOUND_PACK: UiSoundPack = "zen";

/**
 * uisfx one-shot cues (excludes loops: loading/processing/recording/connecting/scanning/streaming).
 * Keep in sync with `uisfx` CUES where `loop === false`.
 */
export const UI_SOUND_ONE_SHOT_CUES = [
  "hover",
  "press",
  "release",
  "double-click",
  "focus",
  "long-press",
  "select",
  "deselect",
  "toggle-on",
  "toggle-off",
  "check",
  "uncheck",
  "delete",
  "cancel",
  "undo",
  "redo",
  "copy",
  "paste",
  "open",
  "close",
  "back",
  "forward",
  "expand",
  "collapse",
  "drag-start",
  "drop",
  "snap",
  "swipe",
  "reorder",
  "invalid-drop",
  "send",
  "receive",
  "notification",
  "mention",
  "typing",
  "reaction",
  "success",
  "error",
  "warning",
  "info",
  "blocked",
  "retry",
  "start",
  "stop",
  "progress-step",
  "complete",
  "queued",
  "checkpoint",
  "play",
  "pause",
  "seek",
  "volume-change",
  "skip-next",
  "skip-previous",
  "connect",
  "disconnect",
  "lock",
  "unlock",
  "wake",
  "sleep",
  "reward",
  "level-up",
  "achievement",
  "streak",
  "badge",
  "bonus",
  "add-to-cart",
  "remove-from-cart",
  "checkout",
  "purchase",
  "coupon",
  "refund",
] as const;
export const UiSoundCue = Schema.Literals(UI_SOUND_ONE_SHOT_CUES);
export type UiSoundCue = typeof UiSoundCue.Type;

export const UI_SOUND_EVENT_KEYS = [
  "threadWake",
  "threadSleep",
  "threadDone",
  "threadStop",
  "threadSettle",
  "threadUnsettle",
  "threadPin",
  "threadUnpin",
  "threadCreate",
  "notificationError",
  "notificationDefault",
  "snapShotCapture",
] as const;
export const UiSoundEventKey = Schema.Literals(UI_SOUND_EVENT_KEYS);
export type UiSoundEventKey = typeof UiSoundEventKey.Type;

export const DEFAULT_UI_SOUND_EVENT_CUES = {
  threadWake: "wake",
  threadSleep: "sleep",
  threadDone: "level-up",
  threadStop: "stop",
  threadSettle: "collapse",
  // Reverse of settle's collapse — bring the thread back out.
  threadUnsettle: "expand",
  threadPin: "snap",
  threadUnpin: "release",
  threadCreate: "start",
  notificationError: "error",
  notificationDefault: "notification",
  snapShotCapture: "snap",
} as const satisfies Record<UiSoundEventKey, UiSoundCue>;

export const MIN_UI_SOUND_VOLUME = 0;
export const MAX_UI_SOUND_VOLUME = 200;
export const DEFAULT_UI_SOUND_VOLUME = 80;
export const UiSoundVolume = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_UI_SOUND_VOLUME,
    maximum: MAX_UI_SOUND_VOLUME,
  }),
);
export type UiSoundVolume = typeof UiSoundVolume.Type;

export const UiSoundEventSetting = Schema.Struct({
  enabled: Schema.Boolean,
  cue: UiSoundCue,
});
export type UiSoundEventSetting = typeof UiSoundEventSetting.Type;

const makeDefaultUiSoundEvent = (cue: UiSoundCue): UiSoundEventSetting => ({
  enabled: true,
  cue,
});

// Per-key defaults so older persisted maps survive when new events are added.
export const UiSoundEventsSettings = Schema.Struct({
  threadWake: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadWake)),
    ),
  ),
  threadSleep: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadSleep)),
    ),
  ),
  threadDone: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadDone)),
    ),
  ),
  threadStop: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadStop)),
    ),
  ),
  threadSettle: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadSettle)),
    ),
  ),
  threadUnsettle: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadUnsettle)),
    ),
  ),
  threadPin: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadPin)),
    ),
  ),
  threadUnpin: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadUnpin)),
    ),
  ),
  threadCreate: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.threadCreate)),
    ),
  ),
  notificationError: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.notificationError)),
    ),
  ),
  notificationDefault: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.notificationDefault)),
    ),
  ),
  snapShotCapture: UiSoundEventSetting.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(makeDefaultUiSoundEvent(DEFAULT_UI_SOUND_EVENT_CUES.snapShotCapture)),
    ),
  ),
});
export type UiSoundEventsSettings = typeof UiSoundEventsSettings.Type;

export const DEFAULT_UI_SOUND_EVENTS: UiSoundEventsSettings = Schema.decodeSync(
  UiSoundEventsSettings,
)({});

export const UI_SOUND_EVENT_LABELS = {
  threadWake: "Thread wake",
  threadSleep: "Thread sleep",
  threadDone: "Thread done / ready",
  threadStop: "Thread stop",
  threadSettle: "Thread settle",
  threadUnsettle: "Thread unsettle",
  threadPin: "Thread pin",
  threadUnpin: "Thread unpin",
  threadCreate: "New thread",
  notificationError: "Error notifications",
  notificationDefault: "Default notifications",
  snapShotCapture: "SnapShot capture",
} as const satisfies Record<UiSoundEventKey, string>;

/** Capture sound is opted in on SnapShots, not the Audio master toggle. */
export function patchSnapShotCaptureSound(
  events: UiSoundEventsSettings,
  snapShotPlaySound: boolean,
  patch: Partial<UiSoundEventSetting>,
): {
  readonly snapShotPlaySound: boolean;
  readonly uiSoundEvents: UiSoundEventsSettings;
} {
  const enabled = patch.enabled ?? snapShotPlaySound;
  return {
    snapShotPlaySound: enabled,
    uiSoundEvents: {
      ...events,
      snapShotCapture: {
        enabled,
        cue: patch.cue ?? events.snapShotCapture.cue,
      },
    },
  };
}
