import { describe, expect, it } from "vite-plus/test";

import { parseT3ChatModelCatalog } from "./T3ChatModelCatalog.ts";

describe("parseT3ChatModelCatalog", () => {
  it("extracts active T3 IDs, providers, OpenRouter mappings, and capabilities", () => {
    const source = [
      "{id:`claude-4.6-sonnet`,aaIdentifier:`claude-sonnet-4-6`,name:`Claude Sonnet 4.6`,provider:`Anthropic`,providerIds:{openrouter:`anthropic/claude-sonnet-4.6`},developer:`Anthropic`,legacy:false,disabled:false,features:new Set([`images`,`nativePDFs`,`toolCalling`])},",
      "{id:`gemini-3.1-pro`,aaIdentifier:`gemini-3-1-pro`,name:`Gemini 3.1 Pro`,provider:`Google`,providerIds:{openrouter:`google/gemini-3.1-pro-preview`},developer:`Google`,legacy:false,disabled:false,features:new Set([`images`,`reasoning`,`reasoningEffort`])},",
      "{id:`old-model`,aaIdentifier:null,name:`Old Model`,provider:`Other`,developer:`Other`,legacy:true,disabled:false,features:new Set([])},",
    ].join("");

    expect(parseT3ChatModelCatalog(source)).toEqual([
      {
        id: "claude-4.6-sonnet",
        label: "Claude Sonnet 4.6",
        provider: "Anthropic",
        openRouterId: "anthropic/claude-sonnet-4.6",
        shortcutUrl: "https://t3.chat/new?model=claude-4.6-sonnet",
        capabilities: ["images", "nativePDFs", "toolCalling"],
      },
      {
        id: "gemini-3.1-pro",
        label: "Gemini 3.1 Pro",
        provider: "Google",
        openRouterId: "google/gemini-3.1-pro-preview",
        shortcutUrl: "https://t3.chat/new?model=gemini-3.1-pro",
        capabilities: ["images", "reasoning", "reasoningEffort"],
      },
    ]);
  });
});
