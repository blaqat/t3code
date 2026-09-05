import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { pickForkUpdateTarget, type ForkUpdateTargetCandidate } from "./ForkUpdateTarget.ts";

const candidate = (
  id: string,
  repoRoot: string,
  hasManifest: boolean,
): ForkUpdateTargetCandidate => ({
  projectId: ProjectId.make(id),
  repoRoot,
  hasManifest,
});

describe("pickForkUpdateTarget", () => {
  it("keeps the preferred checkout when it has a manifest", () => {
    const preferred = candidate("t3code", "/forks/t3code", true);
    expect(
      pickForkUpdateTarget({
        preferred,
        candidates: [candidate("daisyjs", "/projects/daisyjs", false), preferred],
      }),
    ).toEqual(preferred);
  });

  it("uses the only checkout that has a manifest when the preferred one does not", () => {
    const t3code = candidate("t3code", "/forks/t3code", true);
    expect(
      pickForkUpdateTarget({
        preferred: candidate("daisyjs", "/projects/daisyjs", false),
        candidates: [candidate("daisyjs", "/projects/daisyjs", false), t3code],
      }),
    ).toEqual(t3code);
  });

  it("does not guess when several checkouts have a manifest", () => {
    expect(
      pickForkUpdateTarget({
        preferred: candidate("daisyjs", "/projects/daisyjs", false),
        candidates: [
          candidate("t3code", "/forks/t3code", true),
          candidate("other-fork", "/forks/other", true),
        ],
      }),
    ).toBe("ambiguous");
  });

  it("returns the preferred checkout so the missing-manifest error names it", () => {
    const preferred = candidate("daisyjs", "/projects/daisyjs", false);
    expect(
      pickForkUpdateTarget({
        preferred,
        candidates: [preferred, candidate("gofetch", "/projects/gofetch", false)],
      }),
    ).toEqual(preferred);
  });
});
