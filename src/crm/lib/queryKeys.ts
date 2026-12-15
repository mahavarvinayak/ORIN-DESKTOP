import type { CrmObject } from "../api/client";

export interface CrmListKeyParams {
  limit?: number;
  offset?: number;
}

/** Stable identities for CRM reads: hooks compare them, saved views store them. */
export const crmKeys = {
  all: () => ["crm"] as const,
  object: (object: CrmObject) => ["crm", object] as const,
  lists: (object: CrmObject) => ["crm", object, "list"] as const,
  list: (object: CrmObject, params: CrmListKeyParams = {}) =>
    ["crm", object, "list", params.limit ?? null, params.offset ?? null] as const,
  details: (object: CrmObject) => ["crm", object, "detail"] as const,
  detail: (object: CrmObject, id: string | number) =>
    ["crm", object, "detail", String(id)] as const,
  settings: () => ["crm", "settings"] as const,
};
