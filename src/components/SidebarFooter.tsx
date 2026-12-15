import { ChevronDown, ChevronRight, LayoutDashboard, Sparkles } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { SidebarConnectApps } from "./SidebarConnectApps";
import { openDashboard, SidebarBottomButtons, SidebarFooterNav, useAutomationsNeedYou } from "./SidebarFooterNav";
import { StorageNotice } from "./StorageNotice";
import { SidebarProfileMenu, useSimpleAccount, type ArchivedBots } from "./SidebarProfileMenu";
import { SIMPLE_TOP_BUTTON } from "./SidebarSimpleTop";
import { UpdateIndicator } from "./UpdateIndicator";

export interface WorkspacePlace {
  name: string;
  kind: "computer";
  error?: string | null;
  switchable?: boolean;
  current?: { home?: boolean; local?: boolean; color?: string | null; name: string } | null;
  cloudHome?: boolean;
  openMenu?: () => void;
  bridge?: unknown;
}

export function useSimplePlace(): WorkspacePlace {
  return { name: "ORIN Workstation", kind: "computer", error: null };
}

export function SidebarPlaceStatus({ place, className }: { place: WorkspacePlace; className?: string }) {
  if (place.error) return <p role="alert" className={cn("text-[12px] text-danger", className)}>{place.error}</p>;
  return null;
}

function SimpleSkillsButton() {
  const active = useStoreSelector((state) => state.activeView === "skills");
  const dispatch = useStoreDispatch();
  const label = t("sidebar.nav.skills");
  return (
    <button
      type="button"
      data-sidebar-nav="skills"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={() => dispatch({ type: "showSkills" })}
      className={cn(SIMPLE_TOP_BUTTON, active && "bg-raised text-accent-text")}
    >
      <Sparkles size={16} aria-hidden="true" />
    </button>
  );
}

function SimpleDashboardButton() {
  const label = t("sidebar.nav.dashboard");
  return (
    <button
      type="button"
      data-sidebar-nav="dashboard"
      aria-label={label}
      title={label}
      onClick={openDashboard}
      className={SIMPLE_TOP_BUTTON}
    >
      <LayoutDashboard size={16} aria-hidden="true" />
    </button>
  );
}

function SimpleSidebarFooter({ archived }: { archived?: ArchivedBots }) {
  const place = useSimplePlace();
  const account = useSimpleAccount(place, archived);
  return (
    <div data-sidebar-footer="simple" className="px-4 pb-4 pt-2">
      <SidebarPlaceStatus place={place} className="mb-2 px-1" />
      <StorageNotice className="mb-2 px-1" />
      <div className="flex items-center gap-2 not-first:mt-2">
        <SidebarProfileMenu simple={account} />
        <SidebarConnectApps />
        <SimpleDashboardButton />
        <SimpleSkillsButton />
        <UpdateIndicator />
      </div>
    </div>
  );
}

function ToolsFoldButton({ collapsed, alert, onToggle }: { collapsed: boolean; alert: boolean; onToggle?: () => void }) {
  if (!onToggle) return null;
  const label = t(collapsed ? "sidebar.section.expand" : "sidebar.section.collapse", { name: t("sidebar.tools") });
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <button
      type="button"
      data-sidebar-tools-fold=""
      data-tour={collapsed ? "tools" : undefined}
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className="relative mx-auto flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink"
    >
      <Chevron size={18} aria-hidden="true" />
      {alert && <span data-testid="section-alert" aria-hidden="true" className="absolute end-2 top-2 size-2 rounded-full bg-danger" />}
    </button>
  );
}

export function SidebarFooter({ density, simple = false, archived, toolsCollapsed, onToggleTools }: {
  density: SidebarDensity;
  simple?: boolean;
  archived?: ArchivedBots;
  toolsCollapsed: boolean;
  onToggleTools?: () => void;
}) {
  const automationsNeedYou = useAutomationsNeedYou();
  if (simple) return <SimpleSidebarFooter archived={archived} />;
  const icons = density === "icons";
  const toolsOpen = !icons || !toolsCollapsed;
  return (
    <div className={cn("pb-3 pt-2", icons ? "flex flex-col items-center gap-1 px-2" : "px-3")}>
      {icons && <ToolsFoldButton collapsed={toolsCollapsed} alert={toolsCollapsed && automationsNeedYou} onToggle={onToggleTools} />}
      {toolsOpen && <SidebarFooterNav density={density} collapsed={toolsCollapsed} onToggleCollapsed={onToggleTools} />}
      {icons ? (
        <>
          <div className="flex flex-col items-center justify-center gap-1">
            <UpdateIndicator />
            <SidebarProfileMenu iconOnly />
          </div>
        </>
      ) : (
        <>
          <StorageNotice className="px-2" />
          <div className="flex items-center gap-1 not-first:mt-3">
            <div className="min-w-0 flex-1">
              <SidebarProfileMenu />
            </div>
            <SidebarBottomButtons />
          </div>
        </>
      )}
    </div>
  );
}
