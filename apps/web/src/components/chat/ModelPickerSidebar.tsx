import { Toolbar } from "@base-ui/react/toolbar";
import { type ProviderInstanceId } from "@t3tools/contracts";
import { memo, type Dispatch, type SetStateAction, useState } from "react";
import { msg, T, useMessages } from "gt-react";
import { LayersIcon, StarIcon } from "lucide-react";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import type { MessageResolver } from "../../i18n/messages";
import {
  isProviderInstancePickerReady,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";

export type ModelPickerSubProviderSelection = `sub:${string}`;
export type ModelPickerSidebarSelection =
  | ProviderInstanceId
  | "all"
  | "favorites"
  | ModelPickerSubProviderSelection;

export function isSubProviderSelection(
  selection: ModelPickerSidebarSelection,
): selection is ModelPickerSubProviderSelection {
  return selection.startsWith("sub:");
}

export interface ModelPickerSubProviderTab {
  readonly selection: ModelPickerSubProviderSelection;
  readonly label: string;
  readonly badge: string;
  readonly count: number;
}

function describeUnavailableInstance(
  entry: ProviderInstanceEntry,
  resolve: MessageResolver,
): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return resolve(msg("{label}: Disabled in settings.", { label }));
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const message = entry.snapshot.message?.trim();
  if (message) {
    return resolve(
      entry.status === "error"
        ? msg("{label}: Unavailable. {message}", { label, message })
        : entry.status === "warning"
          ? msg("{label}: Limited. {message}", { label, message })
          : msg("{label}: Not ready. {message}", { label, message }),
    );
  }
  return resolve(
    entry.status === "error"
      ? msg("{label}: Unavailable.", { label })
      : entry.status === "warning"
        ? msg("{label}: Limited.", { label })
        : msg("{label}: Not ready.", { label }),
  );
}

const PICKER_TOOLTIP_SIDE = "left" as const;
const PICKER_TOOLTIP_SIDE_OFFSET = 8;

const RAIL_ROW_BASE =
  "relative isolate flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

const ModelPickerSidebarItem = memo(function ModelPickerSidebarItem(props: {
  entry: ProviderInstanceEntry;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  selected: boolean;
  hovered: boolean;
  modelCount: number | undefined;
  disabledInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  selectableUnavailableInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  getDisabledInstanceTooltip: ((entry: ProviderInstanceEntry) => string) | undefined;
  messageResolver: MessageResolver;
  onSelectInstance: (instanceId: ModelPickerSidebarSelection) => void;
  setHoveredInstanceId: Dispatch<SetStateAction<ProviderInstanceId | null>>;
}) {
  const isUnavailable = !isProviderInstancePickerReady(props.entry);
  const isContextDisabled = props.disabledInstanceIds?.has(props.entry.instanceId) ?? false;
  const unavailableSelectionIsReachable =
    props.selectableUnavailableInstanceIds?.has(props.entry.instanceId) ?? false;
  const isDisabled = (isUnavailable && !unavailableSelectionIsReachable) || isContextDisabled;
  const showInstanceBadge = shouldShowInstanceBadge(props.entry, props.instanceEntries);
  const tooltip = isUnavailable
    ? describeUnavailableInstance(props.entry, props.messageResolver)
    : isContextDisabled
      ? (props.getDisabledInstanceTooltip?.(props.entry) ?? props.entry.displayName)
      : props.entry.displayName;

  const button = (
    <Toolbar.Button
      className={cn(
        RAIL_ROW_BASE,
        props.selected
          ? "bg-accent font-medium text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60 focus-visible:text-foreground",
        isDisabled &&
          "cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted-foreground",
      )}
      data-provider-accent-color={props.entry.accentColor}
      onClick={() => !isDisabled && props.onSelectInstance(props.entry.instanceId)}
      onMouseEnter={() => props.setHoveredInstanceId(props.entry.instanceId)}
      onMouseLeave={() =>
        props.setHoveredInstanceId((current) =>
          current === props.entry.instanceId ? null : current,
        )
      }
      onFocus={() => props.setHoveredInstanceId(props.entry.instanceId)}
      onBlur={() =>
        props.setHoveredInstanceId((current) =>
          current === props.entry.instanceId ? null : current,
        )
      }
      disabled={isDisabled}
      focusableWhenDisabled={!isDisabled}
      aria-pressed={props.selected}
      type="button"
      aria-label={isUnavailable || isContextDisabled ? tooltip : props.entry.displayName}
    >
      <ProviderInstanceIcon
        driverKind={props.entry.driverKind}
        displayName={props.entry.displayName}
        accentColor={props.entry.accentColor}
        acpRegistryAgentId={props.entry.acpRegistryAgentId}
        acpRegistryIconUrl={props.entry.acpRegistryIconUrl}
        showBadge={showInstanceBadge}
        className="z-30 size-4 shrink-0"
        iconClassName="size-3.5"
        indicatorBackground={
          props.hovered && !isDisabled
            ? "var(--muted)"
            : props.selected
              ? "var(--accent)"
              : "var(--popover)"
        }
        {...(props.entry.accentColor ? { badgeClassName: "h-2.5 min-w-2.5 px-0.5 text-5xs" } : {})}
      />
      <span className="min-w-0 flex-1 truncate text-left">{props.entry.displayName}</span>
      {props.modelCount !== undefined && props.modelCount > 0 ? (
        <span className="ms-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
          {props.modelCount}
        </span>
      ) : null}
    </Toolbar.Button>
  );

  const trigger = isDisabled ? <span className="relative block w-full">{button}</span> : button;

  return (
    <div className="relative w-full" data-model-picker-provider={props.entry.instanceId}>
      <Tooltip>
        <TooltipTrigger render={trigger} />
        <TooltipPopup
          side={PICKER_TOOLTIP_SIDE}
          sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
          align="center"
        >
          {tooltip}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
});

export const ModelPickerSidebar = memo(function ModelPickerSidebar(props: {
  selectedInstanceId: ModelPickerSidebarSelection;
  onSelectInstance: (instanceId: ModelPickerSidebarSelection) => void;
  onFocusSearch: () => void;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  showAll?: boolean;
  showFavorites?: boolean;
  favoritesCount?: number;
  modelCountsByInstance?: ReadonlyMap<ProviderInstanceId, number>;
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>;
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>;
  getDisabledInstanceTooltip?: (entry: ProviderInstanceEntry) => string;
  /** One engine serving several providers lists those providers instead of its instance. */
  subProviderTabs?: ReadonlyArray<ModelPickerSubProviderTab>;
}) {
  const m = useMessages();
  const showAll = props.showAll ?? false;
  const showFavorites = props.showFavorites ?? true;
  const [hoveredInstanceId, setHoveredInstanceId] = useState<ProviderInstanceId | null>(null);

  return (
    <Toolbar.Root
      className="w-40 shrink-0 overflow-hidden border-r border-border/70 bg-muted/20 sm:w-48"
      data-model-picker-sidebar="true"
      aria-label={m(msg("Providers"))}
      orientation="vertical"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowRight") {
          event.preventDefault();
          props.onFocusSearch();
          return;
        }
      }}
    >
      <div className="h-full overflow-y-auto overscroll-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="relative flex min-h-full flex-col gap-0.5 p-1.5">
          {showAll ? (
            <div className="relative w-full" data-model-picker-provider="all">
              <Toolbar.Button
                className={cn(
                  RAIL_ROW_BASE,
                  props.selectedInstanceId === "all"
                    ? "bg-accent font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60 focus-visible:text-foreground",
                )}
                onClick={() => props.onSelectInstance("all")}
                type="button"
                aria-label={m(
                  msg("All", { $context: "model picker tab showing models from every provider" }),
                )}
                aria-pressed={props.selectedInstanceId === "all"}
              >
                <LayersIcon className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-left">
                  <T context="model picker tab showing models from every provider">All</T>
                </span>
              </Toolbar.Button>
            </div>
          ) : null}
          {showFavorites ? (
            <>
              <div className="relative w-full" data-model-picker-provider="favorites">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Toolbar.Button
                        className={cn(
                          RAIL_ROW_BASE,
                          props.selectedInstanceId === "favorites"
                            ? "bg-accent font-medium text-foreground"
                            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60 focus-visible:text-foreground",
                        )}
                        onClick={() => props.onSelectInstance("favorites")}
                        type="button"
                        aria-label={m(msg("Favorites"))}
                        aria-pressed={props.selectedInstanceId === "favorites"}
                      >
                        <StarIcon
                          className={cn(
                            "size-3.5 shrink-0",
                            props.selectedInstanceId === "favorites" && "fill-current text-warning",
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-left">
                          <T>Favorites</T>
                        </span>
                        {props.favoritesCount !== undefined && props.favoritesCount > 0 ? (
                          <span className="ms-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
                            {props.favoritesCount}
                          </span>
                        ) : null}
                      </Toolbar.Button>
                    }
                  />
                  <TooltipPopup
                    side={PICKER_TOOLTIP_SIDE}
                    sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
                    align="center"
                  >
                    <T>Favorites</T>
                  </TooltipPopup>
                </Tooltip>
              </div>
              <div className="my-1 border-b border-border/60" aria-hidden="true" />
            </>
          ) : null}

          {props.subProviderTabs?.map((tab) => (
            <div
              key={tab.selection}
              className="relative w-full"
              data-model-picker-provider={tab.selection}
            >
              <Toolbar.Button
                className={cn(
                  RAIL_ROW_BASE,
                  props.selectedInstanceId === tab.selection
                    ? "bg-accent font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60 focus-visible:text-foreground",
                )}
                onClick={() => props.onSelectInstance(tab.selection)}
                type="button"
                aria-label={tab.label}
                aria-pressed={props.selectedInstanceId === tab.selection}
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-4 shrink-0 items-center justify-center text-3xs font-semibold tracking-tight"
                >
                  {tab.badge}
                </span>
                <span className="min-w-0 flex-1 truncate text-left">{tab.label}</span>
                <span className="ms-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
                  {tab.count}
                </span>
              </Toolbar.Button>
            </div>
          ))}
          {(props.subProviderTabs ? [] : props.instanceEntries).map((entry) => (
            <ModelPickerSidebarItem
              key={entry.instanceId}
              entry={entry}
              instanceEntries={props.instanceEntries}
              selected={props.selectedInstanceId === entry.instanceId}
              hovered={hoveredInstanceId === entry.instanceId}
              modelCount={props.modelCountsByInstance?.get(entry.instanceId)}
              disabledInstanceIds={props.disabledInstanceIds}
              selectableUnavailableInstanceIds={props.selectableUnavailableInstanceIds}
              getDisabledInstanceTooltip={props.getDisabledInstanceTooltip}
              messageResolver={m}
              onSelectInstance={props.onSelectInstance}
              setHoveredInstanceId={setHoveredInstanceId}
            />
          ))}
        </div>
      </div>
    </Toolbar.Root>
  );
});
