import { ArrowLeftIcon, ChartNoAxesColumnIcon, SettingsIcon } from "lucide-react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { FridayBrandMark } from "../friday/FridayBrandMark";
import { Badge } from "../ui/badge";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
  useSidebarMobile,
  useSidebarVisibility,
} from "../ui/sidebar";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { collapseMode, setCollapseMode } = useSidebar();
  const isSidebarVisible = useSidebarVisibility();
  const gt = useGT();
  const shortcutLabel = shortcutLabelForCommand(keybindings, "sidebar.toggle");
  const toggleLabel = isSidebarVisible ? gt("Hide sidebar") : gt("Show sidebar");
  const toggleTooltip = shortcutLabel
    ? isSidebarVisible
      ? gt("Hide sidebar ({shortcut})", { shortcut: shortcutLabel })
      : gt("Show sidebar ({shortcut})", { shortcut: shortcutLabel })
    : toggleLabel;

  const handleToggleContextMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    void api.contextMenu
      .show(
        [
          {
            id: "offcanvas",
            label: gt("Hide sidebar completely"),
            checked: collapseMode === "offcanvas",
          },
          {
            id: "icon",
            label: gt("Collapse to icon rail"),
            checked: collapseMode === "icon",
          },
        ],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then((choice) => {
        if (choice === "offcanvas" || choice === "icon") {
          setCollapseMode(choice);
        }
      });
  };

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0",
        isElectron && "drag-region",
      )}
    >
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)+1px-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant="ghost"
          className="relative top-auto translate-y-0"
          aria-label={toggleLabel}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 items-center gap-1.5 overflow-hidden py-0.5 group-data-[collapsible=icon]:hidden">
        <SidebarBrand />
      </div>
      <div className="relative z-10 hidden shrink-0 items-center md:flex">
        <SharedTooltipTrigger
          render={
            <SidebarTrigger
              variant="ghost"
              aria-label={toggleLabel}
              onContextMenu={handleToggleContextMenu}
            />
          }
          label={toggleTooltip}
          side="bottom"
        />
      </div>
    </div>
  );
});

export function SidebarBrandWidthProbe({
  isElectron: _isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-2"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-controls-left)] flex items-center gap-2">
        <SidebarBrandMark />
        <div className="w-[var(--workspace-titlebar-control-size)] shrink-0" />
      </div>
    </div>
  );
}

function SidebarBrand() {
  const gt = useGT();
  return (
    <Link
      aria-label={gt("Friday home")}
      className="relative z-10 ml-[var(--workspace-controls-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center gap-1.5 overflow-hidden rounded-md text-foreground [-webkit-app-region:no-drag] outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex"
      to="/"
    >
      <SidebarBrandMark />
    </Link>
  );
}

function SidebarBrandMark() {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <FridayBrandMark showWordmark size="sm" />
      <Badge size="sm" variant="outline">
        <T>BETA</T>
      </Badge>
    </span>
  );
}

function SidebarUtilityItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton aria-label={label} onClick={onClick} size="icon">
            {icon}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  const handleUsageClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  return (
    <SidebarMenu className="flex-row items-center group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-center">
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          <SidebarUtilityItem
            icon={<SettingsIcon />}
            label={gt("Settings")}
            onClick={handleSettingsClick}
          />
          <SidebarUtilityItem
            icon={<ChartNoAxesColumnIcon />}
            label={gt("Usage")}
            onClick={handleUsageClick}
          />
        </>
      )}
      <SidebarThreadUndoNotice />
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  return (
    <SidebarFooter>
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden group-data-[collapsible=icon]:hidden">
        <SidebarHostPressureWarning />
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <SidebarUtilityMenu />
    </SidebarFooter>
  );
});
