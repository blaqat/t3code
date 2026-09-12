import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", () => ({
  StackActions: {
    push: (name: string, params?: object) => ({
      type: "PUSH",
      payload: { name, params },
    }),
  },
}));

import { openSubagentSheet } from "./subagentSheetNavigation";

const params = {
  environmentId: "env-1",
  threadId: "child-1",
  nested: true as const,
  parentThreadId: "parent-1",
  parentThreadTitle: "Parent chat",
};

function navigation(state: {
  readonly index: number;
  readonly routes: ReadonlyArray<{
    readonly name: string;
    readonly params?: object;
  }>;
}) {
  return {
    dispatch: vi.fn(),
    getState: () => state,
  };
}

describe("openSubagentSheet", () => {
  it("pushes only the sheet when already on the parent thread", () => {
    const nav = navigation({
      index: 0,
      routes: [{ name: "Thread", params: { environmentId: "env-1", threadId: "parent-1" } }],
    });

    openSubagentSheet(nav, params);

    expect(nav.dispatch).toHaveBeenCalledTimes(1);
    expect(nav.dispatch.mock.calls[0]?.[0]).toEqual({
      type: "PUSH",
      payload: { name: "SubagentSheet", params },
    });
  });

  it("pushes the parent thread first when opened from Home", () => {
    const nav = navigation({
      index: 0,
      routes: [{ name: "Home" }],
    });

    openSubagentSheet(nav, params);

    expect(nav.dispatch).toHaveBeenCalledTimes(2);
    expect(nav.dispatch.mock.calls[0]?.[0]).toEqual({
      type: "PUSH",
      payload: {
        name: "Thread",
        params: { environmentId: "env-1", threadId: "parent-1" },
      },
    });
    expect(nav.dispatch.mock.calls[1]?.[0]).toEqual({
      type: "PUSH",
      payload: { name: "SubagentSheet", params },
    });
  });

  it("does not duplicate the parent when already in a nested sheet of that parent", () => {
    const nav = navigation({
      index: 1,
      routes: [
        { name: "Thread", params: { environmentId: "env-1", threadId: "parent-1" } },
        {
          name: "SubagentSheet",
          params: { environmentId: "env-1", threadId: "sibling", parentThreadId: "parent-1" },
        },
      ],
    });

    openSubagentSheet(nav, params);

    expect(nav.dispatch).toHaveBeenCalledTimes(1);
    expect(nav.dispatch.mock.calls[0]?.[0]).toEqual({
      type: "PUSH",
      payload: { name: "SubagentSheet", params },
    });
  });
});
