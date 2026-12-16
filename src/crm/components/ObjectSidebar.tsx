import type { ReactNode } from "react";

import {
  Activity,
  BarChart3,
  Bookmark,
  Building2,
  CheckSquare,
  Columns3,
  Inbox,
  LayoutDashboard,
  Megaphone,
  Plug,
  Send,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/cn";

import { FOCUS_RING_INSET, MOTION_HOVER } from "../lib/ui";

export type CrmObjectId =
  | "overview"
  | "pipeline"
  | "companies"
  | "people"
  | "campaigns"
  | "inbox"
  | "tasks"
  | "analytics"
  | "connections"
  | "settings";

export interface CrmObjectNavItem {
  id: CrmObjectId;
  label: string;
  icon: LucideIcon;
  /** The route this object opens; the sidebar model covers every CRM route. */
  path: string;
  count?: number;
}

export const CRM_OBJECTS: readonly CrmObjectNavItem[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, path: "/crm" },
  { id: "pipeline", label: "Pipeline", icon: Columns3, path: "/crm/opportunities" },
  { id: "companies", label: "Companies", icon: Building2, path: "/crm/companies" },
  { id: "people", label: "People", icon: Users, path: "/crm/people" },
  { id: "campaigns", label: "Campaigns", icon: Megaphone, path: "/crm/campaigns" },
  { id: "inbox", label: "Inbox", icon: Inbox, path: "/crm/replies" },
  { id: "tasks", label: "Tasks", icon: CheckSquare, path: "/crm/tasks" },
  { id: "analytics", label: "Analytics", icon: BarChart3, path: "/crm/analytics" },
  { id: "connections", label: "Connections", icon: Plug, path: "/crm/connections" },
  { id: "settings", label: "Settings", icon: Settings, path: "/crm/settings" },
];

/** Routes with no object id of their own, reached directly by path. */
export interface CrmRouteNavItem {
  path: string;
  label: string;
  icon: LucideIcon;
}

export const CRM_ROUTE_LINKS: readonly CrmRouteNavItem[] = [
  { path: "/crm/outbox", label: "Outbox", icon: Send },
  { path: "/crm/activities", label: "Activities", icon: Activity },
];

/** Trimmed from the default v1 sidebar to keep navigation focused (routes remain reachable directly). */
const HIDDEN_OBJECT_IDS: ReadonlySet<CrmObjectId> = new Set(["tasks", "analytics"]);
const HIDDEN_ROUTE_PATHS: ReadonlySet<string> = new Set(["/crm/activities"]);

export interface SavedView {
  id: string;
  label: string;
}

export interface ObjectSidebarProps {
  activeId: CrmObjectId;
  onSelect: (id: CrmObjectId) => void;
  items?: readonly CrmObjectNavItem[];
  /** Opens a route that has no object id; defaults to an SPA navigation. */
  onNavigate?: (path: string) => void;
  /** The current route, for highlighting; defaults to the browser's pathname. */
  activePath?: string;
  savedViews?: readonly SavedView[];
  activeViewId?: string;
  onSelectView?: (id: string) => void;
  footer?: ReactNode;
  className?: string;
}

const ROW_CLASSES = cn(
  "relative flex h-8 w-full items-center gap-2 rounded-xl px-3 text-start text-[13px]",
  MOTION_HOVER,
  FOCUS_RING_INSET,
);

function ActiveMark({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute start-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full transition-opacity duration-[120ms] motion-reduce:transition-none",
        active ? "bg-accent opacity-100" : "opacity-0",
      )}
    />
  );
}

export function ObjectSidebar({
  activeId,
  onSelect,
  items = CRM_OBJECTS,
  onNavigate,
  activePath,
  savedViews = [],
  activeViewId,
  onSelectView,
  footer,
  className,
}: ObjectSidebarProps) {
  const currentPath =
    activePath ?? (typeof window === "undefined" ? "" : window.location.pathname);
  const visibleItems = items.filter((item) => !HIDDEN_OBJECT_IDS.has(item.id));
  const visibleRouteLinks = CRM_ROUTE_LINKS.filter((item) => !HIDDEN_ROUTE_PATHS.has(item.path));

  const navigate = (path: string) => {
    if (onNavigate) {
      onNavigate(path);
      return;
    }
    if (typeof window === "undefined") return;
    window.history.pushState(null, "", path);
    window.dispatchEvent(new Event("popstate"));
  };

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className="px-4 pb-2 pt-4">
        <p className="text-[15px] font-semibold tracking-[-0.01em] text-ink">ORIN CRM</p>
      </div>

      <nav aria-label="CRM objects" className="px-2">
        <ul className="space-y-0.5">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    ROW_CLASSES,
                    active
                      ? "bg-raised font-medium text-ink"
                      : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
                  )}
                >
                  <ActiveMark active={active} />
                  <Icon size={16} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {typeof item.count === "number" ? (
                    <span className="ms-auto text-[12px] tabular-nums text-ink-tertiary">
                      {item.count}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
          {visibleRouteLinks.map((item) => {
            const Icon = item.icon;
            const active = item.path === currentPath;
            return (
              <li key={item.path}>
                <button
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => navigate(item.path)}
                  className={cn(
                    ROW_CLASSES,
                    active
                      ? "bg-raised font-medium text-ink"
                      : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
                  )}
                >
                  <ActiveMark active={active} />
                  <Icon size={16} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {savedViews.length > 0 ? (
        <div className="mt-4 border-t border-hairline px-2 pt-3">
          <div className="flex items-center justify-between px-1 pb-1">
            <h2 className="text-[11px] font-medium text-ink-tertiary">Saved views</h2>
            <Bookmark size={12} aria-hidden="true" className="text-ink-tertiary" />
          </div>
          <ul aria-label="Saved views" className="space-y-0.5">
            {savedViews.map((view) => {
              const active = view.id === activeViewId;
              return (
                <li key={view.id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => onSelectView?.(view.id)}
                    className={cn(
                      ROW_CLASSES,
                      active
                        ? "bg-raised font-medium text-ink"
                        : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
                    )}
                  >
                    <ActiveMark active={active} />
                    <span className="truncate">{view.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {footer ? <div className="mt-auto border-t border-hairline p-3">{footer}</div> : null}
    </div>
  );
}
