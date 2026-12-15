import { cn } from "@/lib/cn";

import { humanizeStatus } from "../../lib/statusTones";
import { NUMERIC } from "../../lib/ui";
import { EmptyState } from "../EmptyState";

export interface BarDatum {
  readonly label: string;
  readonly value: number;
}

export interface BarListProps {
  items: readonly BarDatum[];
  label: string;
  formatLabel?: (label: string) => string;
  emptyTitle?: string;
}

/** A labelled horizontal bar per item; the accessible text is the label and value. */
export function BarList({
  items,
  label,
  formatLabel = humanizeStatus,
  emptyTitle = "No data yet",
}: BarListProps) {
  if (items.length === 0) return <EmptyState compact title={emptyTitle} />;
  const max = Math.max(1, ...items.map((item) => item.value));

  return (
    <ul aria-label={label} className="space-y-2">
      {items.map((item) => (
        <li
          key={item.label}
          className="grid grid-cols-[minmax(5rem,7rem)_1fr_auto] items-center gap-2"
        >
          <span className="truncate text-[12px] text-ink-secondary">{formatLabel(item.label)}</span>
          <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-ink/[0.06]">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: `${(item.value / max) * 100}%` }}
            />
          </span>
          <span className={cn("min-w-6 text-end text-[12px] text-ink", NUMERIC)}>
            {item.value}
          </span>
        </li>
      ))}
    </ul>
  );
}
