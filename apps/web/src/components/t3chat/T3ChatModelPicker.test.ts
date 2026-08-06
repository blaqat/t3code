import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_T3_CHAT_MODELS, T3_CHAT_PROVIDER_ORDER } from "~/t3chat/defaultT3ChatModels";

import { resolveT3ChatModelProvider } from "./T3ChatModelPicker";

describe("resolveT3ChatModelProvider", () => {
  it("uses the catalog developer/provider field as the rail key", () => {
    expect(
      resolveT3ChatModelProvider({
        id: "claude-4.6-sonnet",
        label: "Claude Sonnet 4.6",
        provider: "Anthropic",
      }),
    ).toBe("Anthropic");
    expect(
      resolveT3ChatModelProvider({
        id: "mimo-v2.5",
        label: "MiMo v2.5",
        provider: "Xiaomi",
      }),
    ).toBe("Xiaomi");
    expect(
      resolveT3ChatModelProvider({
        id: "glm-5.1",
        label: "GLM 5.1",
        provider: "Z.ai",
      }),
    ).toBe("Z.ai");
  });
});

describe("DEFAULT_T3_CHAT_MODELS", () => {
  it("covers the twelve T3 Chat developer rails", () => {
    const providers = new Set(DEFAULT_T3_CHAT_MODELS.map((model) => model.provider));
    expect([...providers].sort()).toEqual([...T3_CHAT_PROVIDER_ORDER].sort());
    expect(providers.size).toBe(12);
  });
});
