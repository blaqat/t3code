import { describe, expect, it } from "vite-plus/test";

import { resolveForkUpdateProject } from "./forkUpdateProject.js";

describe("resolveForkUpdateProject", () => {
  it("prefers the project whose workspace matches the server cwd", () => {
    const matched = {
      id: "t3code",
      environmentId: "env-1",
      workspaceRoot: "/work/t3code",
    };
    const other = { id: "other", environmentId: "env-1", workspaceRoot: "/work/other" };
    expect(
      resolveForkUpdateProject({
        projects: [other, matched],
        environmentId: "env-1",
        serverCwd: "/work/t3code",
      }),
    ).toEqual({ matched, hint: matched });
  });

  it("does not treat the oldest project as the fork when cwd does not match", () => {
    const first = {
      id: "first",
      environmentId: "env-1",
      workspaceRoot: "/work/first",
    };
    expect(
      resolveForkUpdateProject({
        projects: [first, { id: "other", environmentId: "env-1", workspaceRoot: "/work/other" }],
        environmentId: "env-1",
        serverCwd: "/unrelated",
      }),
    ).toEqual({ matched: null, hint: first });
  });
});
