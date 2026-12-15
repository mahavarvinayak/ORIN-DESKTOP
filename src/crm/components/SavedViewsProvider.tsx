import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import {
  useSavedViews,
  type SavedView,
  type UseSavedViewsResult,
} from "../hooks/useSavedViews";

export interface SavedViewsContextValue extends UseSavedViewsResult {
  activeView: SavedView | null;
  selectView: (view: SavedView | null) => void;
}

const SavedViewsContext = createContext<SavedViewsContextValue | null>(null);

/** One saved-view store for the whole CRM shell, so the sidebar and the list pages agree. */
export function SavedViewsProvider({ children }: { children: ReactNode }) {
  const saved = useSavedViews();
  const [activeView, setActiveView] = useState<SavedView | null>(null);
  const value = useMemo<SavedViewsContextValue>(
    () => ({ ...saved, activeView, selectView: setActiveView }),
    [saved, activeView],
  );
  return <SavedViewsContext.Provider value={value}>{children}</SavedViewsContext.Provider>;
}

export function useSavedViewsContext(): SavedViewsContextValue {
  const value = useContext(SavedViewsContext);
  if (value === null) throw new Error("useSavedViewsContext must be used within SavedViewsProvider");
  return value;
}
