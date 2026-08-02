import { describe, expect, it } from "vite-plus/test";

import { customSyntaxThemeKey, isSyntaxThemeUrl, resolveSyntaxThemeName } from "./syntaxTheme";

describe("syntaxTheme", () => {
  it("detects http(s) theme URLs", () => {
    expect(isSyntaxThemeUrl("https://example.com/theme.json")).toBe(true);
    expect(isSyntaxThemeUrl("http://localhost:3000/theme.json")).toBe(true);
    expect(isSyntaxThemeUrl("pierre-dark")).toBe(false);
    expect(isSyntaxThemeUrl("github-light")).toBe(false);
  });

  it("resolves bundled theme names directly", () => {
    expect(
      resolveSyntaxThemeName("light", {
        light: "github-light",
        dark: "dracula",
      }),
    ).toBe("github-light");
    expect(
      resolveSyntaxThemeName("dark", {
        light: "github-light",
        dark: "dracula",
      }),
    ).toBe("dracula");
  });

  it("maps custom URLs to stable theme keys", () => {
    const url = "https://example.com/themes/custom.json";
    const key = customSyntaxThemeKey(url);
    expect(key.startsWith("custom-")).toBe(true);
    expect(
      resolveSyntaxThemeName("dark", {
        light: "pierre-light",
        dark: url,
      }),
    ).toBe(key);
    expect(customSyntaxThemeKey(url)).toBe(key);
  });
});
