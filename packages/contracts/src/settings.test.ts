import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { ProviderInstanceId } from "./providerInstance.ts";
import {
  ClientSettingsSchema,
  ClientSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
  ServerSettingsPatch,
} from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const decodeClientSettingsPatch = Schema.decodeUnknownSync(ClientSettingsPatch);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);

describe("ClientSettings word wrap", () => {
  it("defaults word wrap on", () => {
    expect(decodeClientSettings({}).wordWrap).toBe(true);
  });

  it("ignores obsolete wrapping preferences", () => {
    const decoded = decodeClientSettings({
      chatWordWrap: false,
      diffWordWrap: false,
    });

    expect(decoded.wordWrap).toBe(true);
    expect(decoded).not.toHaveProperty("chatWordWrap");
    expect(decoded).not.toHaveProperty("diffWordWrap");
  });
});

describe("ClientSettings glass opacity", () => {
  it("defaults to a readable translucent surface", () => {
    expect(decodeClientSettings({}).glassOpacity).toBe(80);
  });

  it.each([39, 101, 72.5])("rejects an invalid glass opacity: %s", (value) => {
    expect(() => decodeClientSettings({ glassOpacity: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ glassOpacity: value })).toThrow();
  });

  it.each([40, 75, 100])("accepts a glass opacity within the supported range: %s", (value) => {
    expect(decodeClientSettings({ glassOpacity: value }).glassOpacity).toBe(value);
    expect(decodeClientSettingsPatch({ glassOpacity: value }).glassOpacity).toBe(value);
  });
});

describe("ClientSettings environment identification", () => {
  it("defaults to artwork and accepts each presentation mode", () => {
    expect(decodeClientSettings({}).environmentIdentificationMode).toBe("artwork");

    for (const mode of ["artwork", "pill", "none"] as const) {
      expect(
        decodeClientSettingsPatch({ environmentIdentificationMode: mode })
          .environmentIdentificationMode,
      ).toBe(mode);
    }
  });

  it("rejects unsupported presentation modes", () => {
    expect(() => decodeClientSettings({ environmentIdentificationMode: "badge" })).toThrow();
    expect(() => decodeClientSettingsPatch({ environmentIdentificationMode: "badge" })).toThrow();
  });
});

describe("ClientSettings desktop font families", () => {
  it("defaults both desktop font preferences to empty (built-in stacks)", () => {
    const settings = decodeClientSettings({});
    expect(settings.desktopUiFontFamily).toBe("");
    expect(settings.desktopTerminalFontFamily).toBe("");
  });

  it("accepts and trims desktop font family patches", () => {
    expect(
      decodeClientSettingsPatch({ desktopUiFontFamily: "  Inter  " }).desktopUiFontFamily,
    ).toBe("Inter");
    expect(
      decodeClientSettingsPatch({ desktopTerminalFontFamily: "  JetBrains Mono  " })
        .desktopTerminalFontFamily,
    ).toBe("JetBrains Mono");
  });

  it("preserves empty strings as the restore-to-default signal", () => {
    expect(decodeClientSettings({ desktopUiFontFamily: "" }).desktopUiFontFamily).toBe("");
    expect(
      decodeClientSettingsPatch({ desktopTerminalFontFamily: "" }).desktopTerminalFontFamily,
    ).toBe("");
  });

  it("ignores unknown legacy keys while decoding desktop font fields", () => {
    const decoded = decodeClientSettings({
      desktopUiFontFamily: "SF Pro",
      obsoleteFontSetting: "Menlo",
    });
    expect(decoded.desktopUiFontFamily).toBe("SF Pro");
    expect(decoded).not.toHaveProperty("obsoleteFontSetting");
  });
});

describe("ClientSettings syntax highlight themes", () => {
  it("defaults to Pierre light and dark themes", () => {
    const settings = decodeClientSettings({});
    expect(settings.syntaxHighlightThemeLight).toBe("pierre-light");
    expect(settings.syntaxHighlightThemeDark).toBe("pierre-dark");
  });

  it("accepts bundled theme names and custom theme URLs", () => {
    expect(
      decodeClientSettingsPatch({ syntaxHighlightThemeLight: "  github-light  " })
        .syntaxHighlightThemeLight,
    ).toBe("github-light");
    expect(
      decodeClientSettingsPatch({
        syntaxHighlightThemeDark: "https://example.com/themes/dracula.json",
      }).syntaxHighlightThemeDark,
    ).toBe("https://example.com/themes/dracula.json");
  });

  it("rejects empty theme refs", () => {
    expect(() => decodeClientSettings({ syntaxHighlightThemeLight: "" })).toThrow();
    expect(() => decodeClientSettingsPatch({ syntaxHighlightThemeDark: "   " })).toThrow();
  });
});

describe("ClientSettings fork update upstream branch", () => {
  it("defaults to main", () => {
    expect(decodeClientSettings({}).forkUpdateUpstreamBranch).toBe("main");
  });

  it("accepts and trims an upstream branch patch", () => {
    expect(
      decodeClientSettingsPatch({ forkUpdateUpstreamBranch: "  feature/foo  " })
        .forkUpdateUpstreamBranch,
    ).toBe("feature/foo");
  });
});

describe("ClientSettings sidebar v2", () => {
  it("defaults the beta off with a three-day auto-settle threshold", () => {
    const settings = decodeClientSettings({});
    expect(settings.sidebarV2Enabled).toBe(false);
    expect(settings.sidebarAutoSettleAfterDays).toBe(3);
  });

  it("treats settings written before the beta had a per-channel default as unconfigured", () => {
    // The stored blob always carries `sidebarV2Enabled`, so only the companion
    // flag can distinguish "user opted out" from "never touched it".
    expect(decodeClientSettings({ sidebarV2Enabled: false }).sidebarV2ConfiguredByUser).toBe(false);
    expect(decodeClientSettings({ sidebarV2Enabled: true }).sidebarV2ConfiguredByUser).toBe(false);
  });

  it("preserves an explicit beta choice", () => {
    const settings = decodeClientSettings({
      sidebarV2Enabled: false,
      sidebarV2ConfiguredByUser: true,
    });
    expect(settings.sidebarV2Enabled).toBe(false);
    expect(settings.sidebarV2ConfiguredByUser).toBe(true);
  });

  it("carries an explicit beta opt-out through the patch the beta toggle writes", () => {
    const patch = decodeClientSettingsPatch({
      sidebarV2Enabled: false,
      sidebarV2ConfiguredByUser: true,
    });
    expect(patch.sidebarV2Enabled).toBe(false);
    expect(patch.sidebarV2ConfiguredByUser).toBe(true);
  });

  it("allows auto-settle by inactivity to be disabled", () => {
    expect(
      decodeClientSettings({ sidebarAutoSettleAfterDays: null }).sidebarAutoSettleAfterDays,
    ).toBeNull();
  });

  it.each([-1, 0, 91])("rejects an auto-settle threshold outside 1..90: %s", (value) => {
    expect(() => decodeClientSettings({ sidebarAutoSettleAfterDays: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ sidebarAutoSettleAfterDays: value })).toThrow();
  });
});

describe("ServerSettings.providerInstances (slice-2 invariant)", () => {
  it("defaults text generation to Luna at low reasoning effort", () => {
    expect(DEFAULT_SERVER_SETTINGS.textGenerationModelSelection).toEqual({
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.6-luna",
      options: [{ id: "reasoningEffort", value: "low" }],
    });
  });

  it("defaults to an empty record so legacy configs without the key still decode", () => {
    expect(DEFAULT_SERVER_SETTINGS.providerInstances).toEqual({});
  });

  it("decodes a fully empty config (legacy on-disk shape) without complaint", () => {
    const decoded = decodeServerSettings({});
    expect(decoded.providerInstances).toEqual({});
    // Legacy `providers` struct is still hydrated with its per-driver defaults
    // so existing call sites keep working through the migration.
    expect(decoded.providers.codex.enabled).toBe(true);
  });

  it("decodes a multi-instance map mixing first-party and fork drivers", () => {
    const decoded = decodeServerSettings({
      providerInstances: {
        codex_personal: {
          driver: "codex",
          displayName: "Codex (personal)",
          config: { homePath: "~/.codex_personal" },
        },
        codex_work: {
          driver: "codex",
          config: { homePath: "~/.codex_work" },
        },
        ollama_local: {
          driver: "ollama",
          displayName: "Ollama (local)",
          config: { endpoint: "http://localhost:11434" },
        },
      },
    });
    const personalId = ProviderInstanceId.make("codex_personal");
    const workId = ProviderInstanceId.make("codex_work");
    const ollamaId = ProviderInstanceId.make("ollama_local");

    expect(decoded.providerInstances[personalId]?.driver).toBe("codex");
    expect(decoded.providerInstances[workId]?.config).toEqual({ homePath: "~/.codex_work" });
    // Critical: a config naming a driver this build does not know about
    // (`ollama` is not in `ProviderDriverKind`) must round-trip without loss.
    // The runtime handles "driver not installed" — the schema must not.
    expect(decoded.providerInstances[ollamaId]?.driver).toBe("ollama");
    expect(decoded.providerInstances[ollamaId]?.config).toEqual({
      endpoint: "http://localhost:11434",
    });
  });

  it("rejects instance keys that violate the slug pattern", () => {
    expect(() =>
      decodeServerSettings({
        providerInstances: { "1bad": { driver: "codex" } },
      }),
    ).toThrow();
  });
});

describe("ServerSettings worktree defaults", () => {
  it("defaults start-from-origin on for legacy configs", () => {
    expect(decodeServerSettings({}).newWorktreesStartFromOrigin).toBe(true);
  });

  it("accepts start-from-origin updates", () => {
    expect(
      decodeServerSettingsPatch({ newWorktreesStartFromOrigin: false }).newWorktreesStartFromOrigin,
    ).toBe(false);
  });
});

describe("ServerSettings.sourceControlWritingStyle", () => {
  it("defaults all style settings for legacy configs", () => {
    const settings = decodeServerSettings({});

    expect(settings.sourceControlWritingStyle).toEqual({
      mode: "repo_conventions",
      customInstructions: "",
      followChangeRequestTemplates: true,
    });
    expect(settings.sourceControlWriterModelSelection).toBeNull();
  });

  it("trims partial style updates", () => {
    const patch = decodeServerSettingsPatch({
      sourceControlWritingStyle: {
        mode: "custom",
        customInstructions: "  Prefer concise wording.  ",
      },
    });

    expect(patch.sourceControlWritingStyle).toEqual({
      mode: "custom",
      customInstructions: "Prefer concise wording.",
    });
  });
});

describe("ServerSettingsPatch.providerInstances", () => {
  it("treats providerInstances as an optional whole-map replacement", () => {
    const patch = decodeServerSettingsPatch({});
    expect(patch.providerInstances).toBeUndefined();

    const replacement = decodeServerSettingsPatch({
      providerInstances: {
        codex_personal: { driver: "codex", config: { homePath: "~/.codex" } },
      },
    });
    expect(replacement.providerInstances).toBeDefined();
    expect(replacement.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.driver).toBe(
      "codex",
    );
  });

  it("preserves a fork-defined driver entry through patch decoding", () => {
    const patch = decodeServerSettingsPatch({
      providerInstances: {
        ollama_local: {
          driver: "ollama",
          config: { endpoint: "http://localhost:11434" },
        },
      },
    });
    const ollamaId = ProviderInstanceId.make("ollama_local");
    expect(patch.providerInstances?.[ollamaId]?.driver).toBe("ollama");
  });
});

describe("ServerSettingsPatch string normalization", () => {
  it("trims string settings while decoding patches", () => {
    const patch = decodeServerSettingsPatch({
      addProjectBaseDirectory: "  ~/Development  ",
      textGenerationModelSelection: { model: "  gpt-5.4-mini  " },
      observability: {
        otlpTracesUrl: "  http://localhost:4318/v1/traces  ",
      },
      providers: {
        codex: {
          binaryPath: "  /opt/homebrew/bin/codex  ",
          homePath: "  ~/.codex  ",
          launchArgs: "  --strict-config --enable foo  ",
        },
      },
      providerInstances: {
        codex_personal: {
          driver: "  codex  ",
          displayName: "  Codex Personal  ",
          config: { homePath: "  ~/.codex-personal  " },
        },
      },
    });

    expect(patch.addProjectBaseDirectory).toBe("~/Development");
    expect(patch.textGenerationModelSelection?.model).toBe("gpt-5.4-mini");
    expect(patch.observability?.otlpTracesUrl).toBe("http://localhost:4318/v1/traces");
    expect(patch.providers?.codex?.binaryPath).toBe("/opt/homebrew/bin/codex");
    expect(patch.providers?.codex?.homePath).toBe("~/.codex");
    expect(patch.providers?.codex?.launchArgs).toBe("--strict-config --enable foo");
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.driver).toBe(
      "codex",
    );
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.displayName).toBe(
      "Codex Personal",
    );
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.config).toEqual({
      homePath: "  ~/.codex-personal  ",
    });
  });

  it("trims encoded server settings values before validation", () => {
    const defaultSettings = decodeServerSettings({});
    const encoded = encodeServerSettings({
      ...defaultSettings,
      addProjectBaseDirectory: "  ~/Development  ",
      providers: {
        ...defaultSettings.providers,
        codex: {
          ...defaultSettings.providers.codex,
          binaryPath: "  /opt/homebrew/bin/codex  ",
          launchArgs: "  --strict-config  ",
        },
      },
    });

    expect(encoded.addProjectBaseDirectory).toBe("~/Development");
    expect(encoded.providers?.codex?.binaryPath).toBe("/opt/homebrew/bin/codex");
    expect(encoded.providers?.codex?.launchArgs).toBe("--strict-config");
  });
});

describe("ClientSettings keepAwake", () => {
  it("defaults to off", () => {
    expect(decodeClientSettings({}).keepAwake).toBe(false);
  });

  it("accepts a keepAwake patch", () => {
    expect(decodeClientSettingsPatch({ keepAwake: true }).keepAwake).toBe(true);
  });
});

describe("ClientSettings UI sounds", () => {
  it("defaults to opt-in off with zen pack and locked cue map", () => {
    const settings = decodeClientSettings({});
    expect(settings.uiSoundsEnabled).toBe(false);
    expect(settings.uiSoundVolume).toBe(80);
    expect(settings.uiSoundPack).toBe("zen");
    expect(settings.uiSoundEvents).toEqual({
      threadWake: { enabled: true, cue: "wake" },
      threadSleep: { enabled: true, cue: "sleep" },
      threadDone: { enabled: true, cue: "level-up" },
      threadSettle: { enabled: true, cue: "collapse" },
      threadUnsettle: { enabled: true, cue: "expand" },
      threadCreate: { enabled: true, cue: "start" },
      notificationError: { enabled: true, cue: "error" },
      notificationDefault: { enabled: true, cue: "notification" },
    });
  });

  it("fills missing unsettle event when decoding older event maps", () => {
    const settings = decodeClientSettings({
      uiSoundEvents: {
        threadWake: { enabled: true, cue: "wake" },
        threadSleep: { enabled: true, cue: "sleep" },
        threadDone: { enabled: true, cue: "level-up" },
        threadSettle: { enabled: true, cue: "collapse" },
        threadCreate: { enabled: true, cue: "start" },
        notificationError: { enabled: true, cue: "error" },
        notificationDefault: { enabled: true, cue: "notification" },
      },
    });
    expect(settings.uiSoundEvents.threadUnsettle).toEqual({ enabled: true, cue: "expand" });
  });

  it("accepts pack and per-event patches", () => {
    expect(decodeClientSettingsPatch({ uiSoundsEnabled: true }).uiSoundsEnabled).toBe(true);
    expect(decodeClientSettingsPatch({ uiSoundPack: "soft" }).uiSoundPack).toBe("soft");
    expect(decodeClientSettingsPatch({ uiSoundVolume: 40 }).uiSoundVolume).toBe(40);
    expect(decodeClientSettingsPatch({ uiSoundVolume: 200 }).uiSoundVolume).toBe(200);
    expect(() => decodeClientSettingsPatch({ uiSoundVolume: 201 })).toThrow();
    const defaults = decodeClientSettings({}).uiSoundEvents;
    expect(
      decodeClientSettingsPatch({
        uiSoundEvents: {
          ...defaults,
          threadDone: { enabled: false, cue: "reward" },
        },
      }).uiSoundEvents?.threadDone,
    ).toEqual({ enabled: false, cue: "reward" });
  });

  it("rejects packs outside the desktop subset", () => {
    expect(() => decodeClientSettings({ uiSoundPack: "arcade" })).toThrow();
    expect(() => decodeClientSettingsPatch({ uiSoundPack: "rubber" })).toThrow();
  });
});
