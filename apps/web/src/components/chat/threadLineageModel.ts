import type { ModelSelection, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import {
  createModelCapabilities,
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";

import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { getTriggerDisplayModelName } from "./providerIconUtils";

const EFFORT_OPTION_IDS = ["effort", "reasoningEffort", "variant"] as const;

export type ThreadLineageModelSummary = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind | null;
  readonly providerLabel: string;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly accentColor?: string;
  readonly showInstanceBadge: boolean;
};

function titleCaseToken(value: string): string {
  if (value.length === 0) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function effortLabelFromSelection(
  selection: ModelSelection,
  entry: ProviderInstanceEntry | null,
): string | null {
  const model = entry?.models.find((candidate) => candidate.slug === selection.model);
  const descriptors =
    model?.capabilities?.optionDescriptors === undefined
      ? []
      : getProviderOptionDescriptors({
          caps: createModelCapabilities({
            optionDescriptors: model.capabilities.optionDescriptors,
          }),
          selections: selection.options,
        });
  for (const id of EFFORT_OPTION_IDS) {
    const descriptor = descriptors.find((candidate) => candidate.id === id);
    const fromDescriptor = getProviderOptionCurrentLabel(descriptor);
    if (fromDescriptor) return fromDescriptor;
    const raw = getModelSelectionStringOptionValue(selection, id);
    if (raw !== undefined) return titleCaseToken(raw);
  }
  return null;
}

export function describeThreadLineageModel(input: {
  readonly modelSelection: ModelSelection;
  readonly providerEntry: ProviderInstanceEntry | null | undefined;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
}): ThreadLineageModelSummary {
  const entry = input.providerEntry ?? null;
  const model = entry?.models.find((candidate) => candidate.slug === input.modelSelection.model);
  const effortLabel = effortLabelFromSelection(input.modelSelection, entry);
  const fastMode = getModelSelectionBooleanOptionValue(input.modelSelection, "fastMode") === true;
  return {
    instanceId: input.modelSelection.instanceId,
    driverKind: entry?.driverKind ?? null,
    providerLabel: entry?.displayName ?? input.modelSelection.instanceId,
    modelLabel: model ? getTriggerDisplayModelName(model) : input.modelSelection.model,
    effortLabel: fastMode ? (effortLabel === null ? "Fast" : `${effortLabel} · Fast`) : effortLabel,
    ...(entry?.accentColor === undefined ? {} : { accentColor: entry.accentColor }),
    showInstanceBadge: entry !== null && shouldShowInstanceBadge(entry, input.instanceEntries),
  };
}

export function threadLineageModelMetaText(summary: ThreadLineageModelSummary): string {
  return summary.effortLabel === null
    ? summary.modelLabel
    : `${summary.modelLabel} · ${summary.effortLabel}`;
}

export function threadLineageOpenTooltip(input: {
  readonly relationship: string;
  readonly missing: boolean;
  readonly summary: ThreadLineageModelSummary | null;
}): { readonly action: string; readonly detail: string | null } {
  if (input.missing) {
    return { action: "This related thread is unavailable", detail: null };
  }
  return {
    action: `Open ${input.relationship.toLowerCase()} in this chat`,
    detail: input.summary === null ? null : threadLineageModelMetaText(input.summary),
  };
}
