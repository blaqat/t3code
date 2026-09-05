import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  APP_REBUILD_COMPLETION_MARKER,
  AppRebuildThreadTag,
  findAppRebuildTag,
  isAppRebuildThread,
  resolveAppRebuildTag,
} from "./appRebuild.ts";

describe("app rebuild thread tags", () => {
  it("keeps the completion marker exact and unique", () => {
    expect(APP_REBUILD_COMPLETION_MARKER).toBe(":give-rebuild-option:");
  });

  it("decodes a typed tag and finds it among others", () => {
    const tag = Schema.decodeUnknownSync(AppRebuildThreadTag)({
      type: "app_rebuild",
      reason: "manual_rebuild",
      repoRoot: "/repo",
      forkUpdateSessionId: null,
    });
    expect(isAppRebuildThread([tag])).toBe(true);
    expect(findAppRebuildTag([tag])?.reason).toBe("manual_rebuild");
    expect(isAppRebuildThread(undefined)).toBe(false);
  });

  it("falls back to a project checkout when the thread has no rebuild tag", () => {
    expect(resolveAppRebuildTag(undefined, "  /forks/t3code  ")).toEqual({
      type: "app_rebuild",
      reason: "manual_rebuild",
      repoRoot: "/forks/t3code",
      forkUpdateSessionId: null,
    });
    expect(resolveAppRebuildTag(undefined, "")).toBeUndefined();
  });
});
