import { useId, type ReactNode } from "react";

import { Search } from "lucide-react";

import { cn } from "@/lib/cn";

import { FOCUS_RING, MOTION_HOVER } from "../lib/ui";

export interface FilterChip {
  id: string;
  label: string;
  active?: boolean;
}

export interface FilterBarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  filters?: readonly FilterChip[];
  onFilterToggle?: (id: string) => void;
  onClear?: () => void;
  clearLabel?: string;
  actions?: ReactNode;
  className?: string;
}

export function FilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search…",
  searchLabel = "Search",
  filters = [],
  onFilterToggle,
  onClear,
  clearLabel = "Clear",
  actions,
  className,
}: FilterBarProps) {
  const searchId = useId();

  return (
    <div
      role="search"
      aria-label="Filters"
      className={cn(
        "flex flex-wrap items-center gap-2 border-b border-hairline px-4 py-3 min-[1100px]:px-6",
        className,
      )}
    >
      <div className="relative min-w-[200px] flex-1">
        <Search
          size={14}
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-ink-tertiary"
        />
        <input
          id={searchId}
          type="search"
          value={searchValue}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          className={cn(
            "h-8 w-full rounded-lg border border-hairline bg-inset ps-8 pe-3 text-[13px] text-ink placeholder:text-ink-tertiary",
            "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus",
          )}
        />
      </div>

      {filters.map((filter) => (
        <button
          key={filter.id}
          type="button"
          aria-pressed={filter.active ?? false}
          onClick={() => onFilterToggle?.(filter.id)}
          className={cn(
            "h-7 rounded-full border px-3 text-[12px]",
            MOTION_HOVER,
            FOCUS_RING,
            filter.active
              ? "border-accent/50 bg-accent/10 text-accent-text"
              : "border-hairline text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
          )}
        >
          {filter.label}
        </button>
      ))}

      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className={cn(
            "h-7 rounded-full px-2 text-[12px] text-ink-tertiary hover:text-ink",
            MOTION_HOVER,
            FOCUS_RING,
          )}
        >
          {clearLabel}
        </button>
      ) : null}

      {actions ? <div className="ms-auto flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
