import { describe, expect, it } from "vite-plus/test";

import { v2LifecycleRowKind } from "./v2LifecyclePresentation";

describe("v2LifecycleRowKind", () => {
  it("renders subagents as compact rows and other lifecycle items as dividers", () => {
    expect(v2LifecycleRowKind("subagent")).toBe("subagent");
    expect(v2LifecycleRowKind("handoff")).toBe("divider");
    expect(v2LifecycleRowKind("compaction")).toBe("divider");
    expect(v2LifecycleRowKind("fork")).toBe("divider");
    expect(v2LifecycleRowKind("thread_created")).toBe("divider");
    expect(v2LifecycleRowKind("run_interrupt_result")).toBe("divider");
  });

  it("skips the interrupt request while keeping the result divider", () => {
    expect(v2LifecycleRowKind("run_interrupt_request")).toBe("skip");
    expect(v2LifecycleRowKind("command_execution")).toBeNull();
  });
});
