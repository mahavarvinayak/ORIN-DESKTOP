import { useState } from "react";

import { Bookmark, Save, Trash2 } from "lucide-react";

import { cn } from "@/lib/cn";

import type { CrmObject } from "../api/client";
import type { SavedView } from "../hooks/useSavedViews";
import { FOCUS_RING_INSET, MOTION_HOVER } from "../lib/ui";
import { useSavedViewsContext } from "./SavedViewsProvider";

export interface SavedViewsBarProps {
  object: CrmObject;
  query: string;
  activeViewId?: string;
  onApply?: (view: SavedView) => void;
  className?: string;
}

/** Save the current list query as a named view, then reapply or delete it. */
export function SavedViewsBar({
  object,
  query,
  activeViewId,
  onApply,
  className,
}: SavedViewsBarProps) {
  const { views, save, remove, activeView } = useSavedViewsContext();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const objectViews = views.filter((view) => view.object === object);
  const selectedId = activeViewId ?? activeView?.id;

  const saveCurrent = () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    setError(null);
    void save({ name: trimmed, object, query })
      .then((view) => {
        setName("");
        onApply?.(view);
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Could not save this view");
      });
  };

  const deleteView = (id: string) => {
    setError(null);
    void remove(id).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Could not delete this view");
    });
  };

  return (
    <div
      className={className ?? "flex flex-wrap items-center gap-2 border-b border-hairline px-4 py-2"}
    >
      <Bookmark size={14} aria-hidden="true" className="text-ink-tertiary" />
      {objectViews.length === 0 ? (
        <span className="text-[12px] text-ink-tertiary">No saved views</span>
      ) : (
        <ul className="flex flex-wrap items-center gap-1.5">
          {objectViews.map((view) => (
            <li
              key={view.id}
              className="inline-flex items-center overflow-hidden rounded-full border border-hairline"
            >
              <button
                type="button"
                aria-pressed={view.id === selectedId}
                onClick={() => onApply?.(view)}
                className={cn(
                  "h-7 px-3 text-[12px]",
                  MOTION_HOVER,
                  FOCUS_RING_INSET,
                  view.id === selectedId
                    ? "bg-raised font-medium text-ink"
                    : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
                )}
              >
                {view.name}
              </button>
              <button
                type="button"
                aria-label={`Delete ${view.name}`}
                title={`Delete ${view.name}`}
                onClick={() => deleteView(view.id)}
                className={cn(
                  "flex h-7 items-center border-s border-hairline px-2 text-ink-tertiary hover:text-danger",
                  MOTION_HOVER,
                  FOCUS_RING_INSET,
                )}
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="ms-auto flex items-center gap-1.5">
        <input
          type="text"
          value={name}
          aria-label="View name"
          placeholder="Name this view…"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              saveCurrent();
            }
          }}
          className="h-8 w-44 rounded-lg border border-hairline bg-inset px-2.5 text-[12px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        />
        <button
          type="button"
          className="ui-button ui-button-sm"
          disabled={name.trim().length === 0}
          onClick={saveCurrent}
        >
          <Save size={13} aria-hidden="true" />
          Save view
        </button>
      </div>
      {error === null ? null : (
        <p role="alert" className="w-full text-[12px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
