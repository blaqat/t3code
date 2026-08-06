import type { DesktopT3ChatModel } from "@t3tools/contracts";
import { SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { cn } from "~/lib/utils";
import { T3_CHAT_PROVIDER_ORDER } from "~/t3chat/defaultT3ChatModels";

import { ComposerControl, ComposerControlChevron } from "../chat/ComposerControl";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { t3ChatProviderIcon, t3ChatProviderLabel } from "./T3ChatProviderIcons";

export function resolveT3ChatModelProvider(
  model: Pick<DesktopT3ChatModel, "provider"> & {
    readonly id?: string;
    readonly label?: string;
  },
): string {
  const provider = model.provider.trim();
  if (provider.length > 0) return provider;
  return "Other";
}

function providerSortIndex(provider: string): number {
  const index = T3_CHAT_PROVIDER_ORDER.indexOf(provider);
  return index === -1 ? T3_CHAT_PROVIDER_ORDER.length : index;
}

export function T3ChatModelPicker(props: {
  readonly model: string;
  readonly models: ReadonlyArray<DesktopT3ChatModel>;
  readonly onModelChange: (model: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedModel = props.models.find((model) => model.id === props.model) ?? null;
  const selectedProviderId = selectedModel
    ? resolveT3ChatModelProvider(selectedModel)
    : props.models[0]
      ? resolveT3ChatModelProvider(props.models[0])
      : "OpenAI";
  const availableProviders = useMemo(() => {
    const ids = new Set(props.models.map(resolveT3ChatModelProvider));
    return Array.from(ids).sort(
      (left, right) => providerSortIndex(left) - providerSortIndex(right),
    );
  }, [props.models]);
  const [providerId, setProviderId] = useState(selectedProviderId);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleModels = props.models.filter((model) => {
    const matchesQuery =
      !normalizedQuery ||
      `${model.label} ${model.id} ${model.provider} ${model.openRouterId ?? ""} ${model.capabilities.join(" ")}`
        .toLowerCase()
        .includes(normalizedQuery);
    return matchesQuery && (normalizedQuery || resolveT3ChatModelProvider(model) === providerId);
  });
  const TriggerIcon = t3ChatProviderIcon(selectedProviderId);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          setProviderId(selectedProviderId);
          setQuery("");
        }
      }}
    >
      <PopoverTrigger
        render={
          <ComposerControl
            className="max-w-56 min-w-0 shrink justify-between whitespace-nowrap font-medium"
            aria-label="Choose T3 Chat model"
          />
        }
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <TriggerIcon className="size-4 shrink-0" />
          <span className="truncate">{selectedModel?.label ?? props.model}</span>
        </span>
        <ComposerControlChevron />
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        className="border-0 bg-transparent p-0 shadow-none before:hidden [-webkit-backdrop-filter:none]! [--viewport-inline-padding:0] [backdrop-filter:none]!"
        viewportClassName="rounded-lg !overflow-hidden p-0"
      >
        <div
          className="dropdown-glass model-picker-surface flex h-screen max-h-86.5 w-screen max-w-90 overflow-hidden rounded-lg"
          data-model-picker-content
        >
          {availableProviders.length > 1 && !normalizedQuery ? (
            <div className="w-11 shrink-0 overflow-y-auto border-r border-border/70 bg-muted/30 p-1">
              <div className="flex min-h-full flex-col gap-1">
                {availableProviders.map((provider) => {
                  const ProviderIcon = t3ChatProviderIcon(provider);
                  const selected = provider === providerId;
                  return (
                    <Tooltip key={provider}>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            className={cn(
                              "relative flex aspect-square w-full items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                              selected && "bg-accent text-foreground",
                            )}
                            onClick={() => setProviderId(provider)}
                            aria-label={t3ChatProviderLabel(provider)}
                          />
                        }
                      >
                        <ProviderIcon className="size-5" />
                        {selected ? (
                          <span className="absolute -right-1 top-1/2 h-5 w-0.75 -translate-y-1/2 rounded-l-full bg-primary" />
                        ) : null}
                      </TooltipTrigger>
                      <TooltipPopup side="left">{t3ChatProviderLabel(provider)}</TooltipPopup>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="flex min-w-0 flex-1 flex-col bg-muted/40">
            <div className="relative border-b border-border/70 p-2">
              <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search models…"
                className="border-0 bg-transparent pl-8 shadow-none focus-visible:ring-0"
                autoFocus
              />
            </div>
            <ScrollArea className="min-h-0 flex-1">
              <div className="grid gap-1 p-2">
                {visibleModels.length > 0 ? (
                  visibleModels.map((model) => {
                    const provider = resolveT3ChatModelProvider(model);
                    const ModelProviderIcon = t3ChatProviderIcon(provider);
                    const selected = model.id === props.model;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        className={cn(
                          "flex min-w-0 items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-accent",
                          selected && "bg-foreground/[0.08]",
                        )}
                        onClick={() => {
                          props.onModelChange(model.id);
                          setOpen(false);
                        }}
                      >
                        <ModelProviderIcon className="size-5 shrink-0" />
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <span className="truncate font-medium">{model.label}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {provider}
                            {model.openRouterId ? ` · ${model.openRouterId}` : ""}
                          </span>
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <div className="px-3 py-10 text-center text-sm text-muted-foreground">
                    No matching models.
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
