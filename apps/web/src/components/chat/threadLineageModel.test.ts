import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import {
  describeThreadLineageModel,
  threadLineageModelMetaText,
  threadLineageOpenTooltip,
} from "./threadLineageModel";

function entry(input: {
  readonly driver?: string;
  readonly instanceId?: string;
  readonly displayName?: string;
  readonly models?: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly shortName?: string;
    readonly optionDescriptors?: ReadonlyArray<
      | {
          readonly id: string;
          readonly label: string;
          readonly type: "select";
          readonly options?: ReadonlyArray<{ readonly id: string; readonly label: string }>;
          readonly currentValue?: string;
        }
      | {
          readonly id: string;
          readonly label: string;
          readonly type: "boolean";
          readonly currentValue?: boolean;
        }
    >;
  }>;
}) {
  return deriveProviderInstanceEntries([
    {
      driver: ProviderDriverKind.make(input.driver ?? "grok"),
      instanceId: ProviderInstanceId.make(input.instanceId ?? "grok"),
      ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      version: null,
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: (input.models ?? []).map((model) => ({
        slug: model.slug,
        name: model.name,
        ...(model.shortName === undefined ? {} : { shortName: model.shortName }),
        isCustom: false,
        capabilities:
          model.optionDescriptors === undefined
            ? null
            : {
                optionDescriptors: model.optionDescriptors.map((descriptor) =>
                  descriptor.type === "boolean"
                    ? {
                        id: descriptor.id,
                        label: descriptor.label,
                        type: "boolean" as const,
                        ...(descriptor.currentValue === undefined
                          ? {}
                          : { currentValue: descriptor.currentValue }),
                      }
                    : {
                        id: descriptor.id,
                        label: descriptor.label,
                        type: "select" as const,
                        options: [...(descriptor.options ?? [])],
                        ...(descriptor.currentValue === undefined
                          ? {}
                          : { currentValue: String(descriptor.currentValue) }),
                      },
                ),
              },
      })),
      slashCommands: [],
      skills: [],
    },
  ])[0]!;
}

const grok = entry({
  displayName: "Grok",
  models: [
    {
      slug: "grok-4-6",
      name: "Grok 4.6",
      shortName: "4.6",
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
          currentValue: "high",
        },
      ],
    },
  ],
});

describe("describeThreadLineageModel", () => {
  it("uses the catalog display name and effort label", () => {
    const summary = describeThreadLineageModel({
      modelSelection: {
        instanceId: grok.instanceId,
        model: "grok-4-6",
        options: [{ id: "effort", value: "high" }],
      },
      providerEntry: grok,
      instanceEntries: [grok],
    });

    expect(summary.modelLabel).toBe("4.6");
    expect(summary.effortLabel).toBe("High");
    expect(threadLineageModelMetaText(summary)).toBe("4.6 · High");
  });

  it("falls back to the raw slug and title-cases a stored effort", () => {
    const summary = describeThreadLineageModel({
      modelSelection: {
        instanceId: ProviderInstanceId.make("missing"),
        model: "mystery-model",
        options: [{ id: "reasoningEffort", value: "xhigh" }],
      },
      providerEntry: null,
      instanceEntries: [grok],
    });

    expect(summary.modelLabel).toBe("mystery-model");
    expect(summary.effortLabel).toBe("Xhigh");
  });

  it("appends Fast when that trait is on", () => {
    const summary = describeThreadLineageModel({
      modelSelection: {
        instanceId: grok.instanceId,
        model: "grok-4-6",
        options: [
          { id: "effort", value: "low" },
          { id: "fastMode", value: true },
        ],
      },
      providerEntry: grok,
      instanceEntries: [grok],
    });

    expect(summary.effortLabel).toBe("Low · Fast");
  });

  it("uses the model default effort when the thread did not persist options", () => {
    const summary = describeThreadLineageModel({
      modelSelection: { instanceId: grok.instanceId, model: "grok-4-6" },
      providerEntry: grok,
      instanceEntries: [grok],
    });

    expect(summary.effortLabel).toBe("High");
  });
});

describe("threadLineageOpenTooltip", () => {
  it("keeps the open action and adds the model line", () => {
    const summary = describeThreadLineageModel({
      modelSelection: {
        instanceId: grok.instanceId,
        model: "grok-4-6",
        options: [{ id: "effort", value: "high" }],
      },
      providerEntry: grok,
      instanceEntries: [grok],
    });

    expect(
      threadLineageOpenTooltip({
        relationship: "Subagent",
        missing: false,
        summary,
      }),
    ).toEqual({
      action: "Open subagent in this chat",
      detail: "4.6 · High",
    });
  });

  it("does not invent model details for a missing thread", () => {
    expect(
      threadLineageOpenTooltip({
        relationship: "Subagent",
        missing: true,
        summary: null,
      }),
    ).toEqual({
      action: "This related thread is unavailable",
      detail: null,
    });
  });
});
