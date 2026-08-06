import { describe, expect, it } from "vite-plus/test";

import { isConversationTitlePlaceholder, pickConversationTitle } from "./T3ChatDiscovery.ts";

describe("pickConversationTitle", () => {
  it("skips editable placeholders in favor of the visible conversation title", () => {
    expect(
      pickConversationTitle(
        ["Double Click to edit", "Loop Syntax Across Languages", "Open menu"],
        "T3 Chat",
      ),
    ).toBe("Loop Syntax Across Languages");
  });

  it("retains a previously discovered title when the editable control shows its placeholder", () => {
    expect(
      pickConversationTitle(["Double Click to edit", "Previous conversation title"], "T3 Chat"),
    ).toBe("Previous conversation title");
    expect(isConversationTitlePlaceholder("Double click to edit")).toBe(true);
  });
});
