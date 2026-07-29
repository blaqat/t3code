import { describe, expect, it } from "vite-plus/test";

import { resolveSidebarStageBackdropVariant } from "./SidebarStageBackdrop";

describe("resolveSidebarStageBackdropVariant", () => {
  it("maps litter and local to the litter fade backdrop", () => {
    expect(resolveSidebarStageBackdropVariant("Litter")).toBe("litter");
    expect(resolveSidebarStageBackdropVariant("local")).toBe("litter");
    expect(resolveSidebarStageBackdropVariant(" Litter ")).toBe("litter");
  });

  it("maps nightly to the night-sky backdrop", () => {
    expect(resolveSidebarStageBackdropVariant("Nightly")).toBe("nightly");
  });

  it("maps dev to the blueprint backdrop", () => {
    expect(resolveSidebarStageBackdropVariant("Dev")).toBe("dev");
  });

  it("returns null for stages without backdrop art", () => {
    expect(resolveSidebarStageBackdropVariant("Alpha")).toBeNull();
    expect(resolveSidebarStageBackdropVariant("Latest")).toBeNull();
    expect(resolveSidebarStageBackdropVariant("")).toBeNull();
  });
});
