import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_PRIMARY_HUE,
  formatPrimaryHueForStorage,
  isDefaultPrimaryHue,
  normalizePrimaryHue,
  parseStoredPrimaryHue,
} from "./primaryHue.logic";

describe("normalizePrimaryHue", () => {
  it("keeps values already in range", () => {
    expect(normalizePrimaryHue(0)).toBe(0);
    expect(normalizePrimaryHue(5.8)).toBe(5.8);
    expect(normalizePrimaryHue(180)).toBe(180);
    expect(normalizePrimaryHue(359.9)).toBe(359.9);
  });

  it("wraps values outside [0, 360)", () => {
    expect(normalizePrimaryHue(360)).toBe(0);
    expect(normalizePrimaryHue(365.8)).toBe(5.8);
    expect(normalizePrimaryHue(-1)).toBe(359);
    expect(normalizePrimaryHue(-5.8)).toBe(354.2);
  });

  it("falls back to the default for non-finite input", () => {
    expect(normalizePrimaryHue(Number.NaN)).toBe(DEFAULT_PRIMARY_HUE);
    expect(normalizePrimaryHue(Number.POSITIVE_INFINITY)).toBe(DEFAULT_PRIMARY_HUE);
    expect(normalizePrimaryHue(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_PRIMARY_HUE);
  });
});

describe("parseStoredPrimaryHue", () => {
  it("parses finite numeric strings", () => {
    expect(parseStoredPrimaryHue("5.8")).toBe(5.8);
    expect(parseStoredPrimaryHue(" 180 ")).toBe(180);
    expect(parseStoredPrimaryHue("365.8")).toBe(5.8);
  });

  it("rejects missing or invalid values", () => {
    expect(parseStoredPrimaryHue(null)).toBeNull();
    expect(parseStoredPrimaryHue(undefined)).toBeNull();
    expect(parseStoredPrimaryHue("")).toBeNull();
    expect(parseStoredPrimaryHue("   ")).toBeNull();
    expect(parseStoredPrimaryHue("hue")).toBeNull();
  });
});

describe("formatPrimaryHueForStorage", () => {
  it("stores the normalized hue as a string", () => {
    expect(formatPrimaryHueForStorage(5.8)).toBe("5.8");
    expect(formatPrimaryHueForStorage(365.8)).toBe("5.8");
  });
});

describe("isDefaultPrimaryHue", () => {
  it("detects the default pink hue", () => {
    expect(isDefaultPrimaryHue(DEFAULT_PRIMARY_HUE)).toBe(true);
    expect(isDefaultPrimaryHue(5.8)).toBe(true);
    expect(isDefaultPrimaryHue(264)).toBe(false);
    expect(isDefaultPrimaryHue(0)).toBe(false);
  });
});
