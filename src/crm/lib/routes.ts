import type { ComponentType } from "react";

import { isCrmObject, type CrmObject } from "../api/client";
import { ActivitiesPage } from "../pages/ActivitiesPage";
import { AnalyticsPage } from "../pages/AnalyticsPage";
import { CampaignsPage } from "../pages/CampaignsPage";
import { CompaniesPage } from "../pages/CompaniesPage";
import { ConnectionsPage } from "../pages/ConnectionsPage";
import { CrmOverviewPage } from "../pages/CrmOverviewPage";
import { CrmSettingsPage } from "../pages/CrmSettingsPage";
import { OpportunitiesPage } from "../pages/OpportunitiesPage";
import { OutboxPage } from "../pages/OutboxPage";
import { PeoplePage } from "../pages/PeoplePage";
import { RepliesPage } from "../pages/RepliesPage";
import { TasksPage } from "../pages/TasksPage";

export interface CrmRoute {
  path: string;
  label: string;
  element: ComponentType;
}

export const CRM_ROUTES: readonly CrmRoute[] = [
  { path: "/crm", label: "Overview", element: CrmOverviewPage },
  { path: "/crm/opportunities", label: "Opportunities", element: OpportunitiesPage },
  { path: "/crm/companies", label: "Companies", element: CompaniesPage },
  { path: "/crm/people", label: "People", element: PeoplePage },
  { path: "/crm/campaigns", label: "Campaigns", element: CampaignsPage },
  { path: "/crm/outbox", label: "Outbox", element: OutboxPage },
  { path: "/crm/replies", label: "Replies", element: RepliesPage },
  { path: "/crm/activities", label: "Activities", element: ActivitiesPage },
  { path: "/crm/tasks", label: "Tasks", element: TasksPage },
  { path: "/crm/analytics", label: "Analytics", element: AnalyticsPage },
  { path: "/crm/connections", label: "Connections", element: ConnectionsPage },
  { path: "/crm/settings", label: "Settings", element: CrmSettingsPage },
];

export interface CrmRecordRoute {
  object: CrmObject;
  id: string;
}

/** `/crm/:object/:id` for a real CRM object, with both segments decoded; null for anything else. */
export function parseCrmRecordPath(path: string): CrmRecordRoute | null {
  const match = /^\/crm\/([^/]+)\/([^/]+)$/u.exec(path);
  if (match === null) return null;
  try {
    const object = decodeURIComponent(match[1]!);
    const id = decodeURIComponent(match[2]!);
    return isCrmObject(object) ? { object, id } : null;
  } catch {
    return null;
  }
}
