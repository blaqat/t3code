import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";

import {
  buildMessageLink,
  collectMessageLinks,
  formatMessageReferenceChipLabel,
  parseMessageLink,
} from "./messageLink";

const REF = {
  environmentId: EnvironmentId.make("env one"),
  threadId: ThreadId.make("thread/one"),
  messageId: MessageId.make("message?one"),
};

describe("mobile message links", () => {
  it("builds app links for the paired environment and parses encoded refs", () => {
    const link = buildMessageLink(REF);

    expect(link).toBe("t3code://threads/env%20one/thread%2Fone?message=message%3Fone");
    expect(parseMessageLink(link)).toEqual(REF);
  });

  it("parses the triple-slash form and rejects non-app links", () => {
    expect(parseMessageLink("t3code:///threads/env/thread?message=message")).toEqual({
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make("message"),
    });
    expect(parseMessageLink("https://app.t3.codes/env/thread?message=message")).toBeNull();
    expect(parseMessageLink("t3code://settings/providers?message=message")).toBeNull();
  });

  it("collects app links from a draft", () => {
    const link = buildMessageLink(REF);
    expect(collectMessageLinks(`Explain this ${link} please`)).toEqual([link]);
  });

  it("formats the native reference chip label from message text", () => {
    expect(
      formatMessageReferenceChipLabel({
        text: "The refresh race is gone once concurrent 401s queue behind one promise.",
      }),
    ).toBe("The refresh race is gone once concurrent 401s queue behind one p…");
    expect(formatMessageReferenceChipLabel({ unavailable: true })).toBe("Message unavailable");
  });
});
