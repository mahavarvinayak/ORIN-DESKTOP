import { useCallback, useEffect, useRef, useState } from "react";

import {
  CrmApiError,
  crmApiError,
  crmClient,
  isCrmObject,
  type CrmObject,
  type SavedViewDto,
} from "../api/client";

export const SAVED_VIEWS_STORAGE_KEY = "orin.crm.savedViews";

export interface SavedView {
  id: string;
  name: string;
  object: CrmObject;
  /** JSON text of the list filters this view reapplies. */
  query: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SavedViewInput {
  name: string;
  object: CrmObject;
  query: string;
  pinned?: boolean;
}

export type SavedViewsStatus = "loading" | "ready" | "offline";

export interface UseSavedViewsResult {
  views: SavedView[];
  status: SavedViewsStatus;
  save: (input: SavedViewInput) => Promise<SavedView>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
}

function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isOfflineError(cause: unknown): boolean {
  return cause instanceof CrmApiError && cause.status === 0;
}

function storageAvailable(): boolean {
  return typeof localStorage !== "undefined";
}

function fromDto(dto: SavedViewDto): SavedView {
  return {
    id: dto.id,
    name: dto.name,
    object: dto.object,
    query: dto.query,
    pinned: dto.pinned,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

function readViews(): SavedView[] {
  if (!storageAvailable()) return [];
  try {
    const raw = localStorage.getItem(SAVED_VIEWS_STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const views: SavedView[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
      const view = item as Record<string, unknown>;
      if (
        typeof view.id !== "string" ||
        typeof view.name !== "string" ||
        typeof view.object !== "string" ||
        !isCrmObject(view.object) ||
        typeof view.query !== "string"
      ) {
        continue;
      }
      const createdAt = typeof view.createdAt === "string" ? view.createdAt : new Date().toISOString();
      views.push({
        id: view.id,
        name: view.name,
        object: view.object,
        query: view.query,
        pinned: view.pinned === true,
        createdAt,
        updatedAt: typeof view.updatedAt === "string" ? view.updatedAt : createdAt,
      });
    }
    return views;
  } catch {
    return [];
  }
}

function writeViews(views: SavedView[]): void {
  if (!storageAvailable()) return;
  const text = JSON.stringify(views);
  try {
    if (localStorage.getItem(SAVED_VIEWS_STORAGE_KEY) !== text) {
      localStorage.setItem(SAVED_VIEWS_STORAGE_KEY, text);
    }
  } catch {
    // Private mode or a full quota: the views stay in memory for this session.
  }
}

function newViewId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `view_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Saved CRM views on the server; localStorage keeps them usable when offline. */
export function useSavedViews(): UseSavedViewsResult {
  const [views, setViews] = useState<SavedView[]>(() => (browserOffline() ? readViews() : []));
  const [status, setStatus] = useState<SavedViewsStatus>(() =>
    browserOffline() ? "offline" : "loading",
  );
  const offline = useRef(browserOffline());

  const goOffline = useCallback(() => {
    if (offline.current) return;
    offline.current = true;
    setStatus("offline");
    setViews((current) => (current.length === 0 ? readViews() : current));
  }, []);

  useEffect(() => {
    if (offline.current) return;
    let active = true;
    void crmClient.savedViews
      .list()
      .then((rows) => {
        if (!active) return;
        setViews(rows.map(fromDto));
        setStatus("ready");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (isOfflineError(cause)) {
          goOffline();
          return;
        }
        setViews([]);
        setStatus("ready");
      });
    return () => {
      active = false;
    };
  }, [goOffline]);

  useEffect(() => {
    if (status === "offline") writeViews(views);
  }, [status, views]);

  const addLocal = useCallback((input: SavedViewInput): SavedView => {
    const now = new Date().toISOString();
    const view: SavedView = {
      ...input,
      pinned: input.pinned ?? false,
      id: newViewId(),
      createdAt: now,
      updatedAt: now,
    };
    setViews((current) => [...current, view]);
    return view;
  }, []);

  const save = useCallback(
    async (input: SavedViewInput): Promise<SavedView> => {
      if (offline.current) return addLocal(input);
      try {
        const dto = await crmClient.savedViews.create({
          object: input.object,
          name: input.name,
          query: input.query,
          ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
        });
        const view = fromDto(dto);
        setViews((current) => [...current, view]);
        return view;
      } catch (cause) {
        if (!isOfflineError(cause)) throw crmApiError(cause);
        goOffline();
        return addLocal(input);
      }
    },
    [addLocal, goOffline],
  );

  const rename = useCallback(
    async (id: string, name: string): Promise<void> => {
      if (offline.current) {
        setViews((current) =>
          current.map((view) => (view.id === id ? { ...view, name } : view)),
        );
        return;
      }
      try {
        const dto = await crmClient.savedViews.update(id, { name });
        const updated = fromDto(dto);
        setViews((current) => current.map((view) => (view.id === id ? updated : view)));
      } catch (cause) {
        if (!isOfflineError(cause)) throw crmApiError(cause);
        goOffline();
        setViews((current) =>
          current.map((view) => (view.id === id ? { ...view, name } : view)),
        );
      }
    },
    [goOffline],
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      if (!offline.current) {
        try {
          await crmClient.savedViews.remove(id);
        } catch (cause) {
          if (!isOfflineError(cause)) throw crmApiError(cause);
          goOffline();
        }
      }
      setViews((current) => current.filter((view) => view.id !== id));
    },
    [goOffline],
  );

  const clear = useCallback(async (): Promise<void> => {
    if (!offline.current) {
      try {
        await Promise.all(views.map((view) => crmClient.savedViews.remove(view.id)));
      } catch (cause) {
        if (!isOfflineError(cause)) throw crmApiError(cause);
        goOffline();
      }
    }
    setViews([]);
  }, [views, goOffline]);

  return { views, status, save, rename, remove, clear };
}
