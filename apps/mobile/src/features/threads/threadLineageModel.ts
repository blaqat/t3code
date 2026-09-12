import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import type { ThreadRelationshipEdge } from "@t3tools/client-runtime/state/thread-relationships";
import type {
  EnvironmentId,
  ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderModel,
  ThreadId,
} from "@t3tools/contracts";
import {
  createModelCapabilities,
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";

const EFFORT_OPTION_IDS = ["effort", "reasoningEffort", "variant"] as const;

export type ThreadLineageProviderEntry = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string;
  readonly models: ReadonlyArray<ServerProviderModel>;
};

export type ThreadLineageModelSummary = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind | null;
  readonly providerLabel: string;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly accentColor?: string;
  readonly showInstanceBadge: boolean;
};

export type RelatedThreadOpenParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly nested?: true;
  readonly parentThreadId?: ThreadId;
};

function titleCaseToken(value: string): string {
  if (value.length === 0) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingQualifier(value: string, qualifier: string | null | undefined): string {
  const trimmedQualifier = qualifier?.trim();
  if (!trimmedQualifier) {
    return value;
  }

  const pattern = new RegExp(`^${escapeRegExp(trimmedQualifier)}(?:\\s*[.:/-]\\s*|\\s+)`, "iu");
  return value.replace(pattern, "").trim() || value;
}

function triggerDisplayModelName(model: ServerProviderModel): string {
  const name = model.shortName ? model.shortName : model.name;
  return stripLeadingQualifier(name, model.subProvider);
}

function effortLabelFromSelection(
  selection: ModelSelection,
  entry: ThreadLineageProviderEntry | null,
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

export function threadLineageProviderEntries(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ThreadLineageProviderEntry> {
  return providers.map((snapshot) => {
    const accentColor = normalizeProviderAccentColor(snapshot.accentColor);
    return {
      instanceId: snapshot.instanceId,
      driverKind: snapshot.driver,
      displayName: resolveProviderInstanceDisplayName(snapshot),
      ...(accentColor === undefined ? {} : { accentColor }),
      models: snapshot.models,
    };
  });
}

export function describeThreadLineageModel(input: {
  readonly modelSelection: ModelSelection;
  readonly providerEntry: ThreadLineageProviderEntry | null | undefined;
  readonly instanceEntries: ReadonlyArray<ThreadLineageProviderEntry>;
}): ThreadLineageModelSummary {
  const entry = input.providerEntry ?? null;
  const model = entry?.models.find((candidate) => candidate.slug === input.modelSelection.model);
  const effortLabel = effortLabelFromSelection(input.modelSelection, entry);
  const fastMode = getModelSelectionBooleanOptionValue(input.modelSelection, "fastMode") === true;
  return {
    instanceId: input.modelSelection.instanceId,
    driverKind: entry?.driverKind ?? null,
    providerLabel: entry?.displayName ?? input.modelSelection.instanceId,
    modelLabel: model ? triggerDisplayModelName(model) : input.modelSelection.model,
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

export function relatedThreadOpenParams(input: {
  readonly environmentId: EnvironmentId;
  readonly currentThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly edge: Pick<ThreadRelationshipEdge, "kind" | "sourceThreadId">;
}): RelatedThreadOpenParams {
  const openingSubagent =
    input.edge.kind === "subagent" && input.edge.sourceThreadId === input.currentThreadId;
  if (!openingSubagent) {
    return {
      environmentId: input.environmentId,
      threadId: input.targetThreadId,
    };
  }
  return {
    environmentId: input.environmentId,
    threadId: input.targetThreadId,
    nested: true,
    parentThreadId: input.currentThreadId,
  };
}
