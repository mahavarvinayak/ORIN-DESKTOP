import { NUMERIC } from "../../lib/ui";
import type { OutboxQueueEntry } from "../../lib/widgetTypes";
import { EmptyState } from "../EmptyState";
import { StatusBadge } from "../StatusBadge";

export interface OutboxQueueProps {
  entries: readonly OutboxQueueEntry[];
}

export function OutboxQueue({ entries }: OutboxQueueProps) {
  const queued = entries.filter((entry) => entry.count > 0);
  if (queued.length === 0) {
    return (
      <EmptyState
        compact
        title="Outbox is empty"
        description="Approved messages appear here before they send."
      />
    );
  }

  return (
    <ul aria-label="Outbox queue" className="space-y-2">
      {queued.map((entry) => (
        <li key={entry.status} className="flex items-center justify-between gap-2">
          <StatusBadge status={entry.status} />
          <span className={`text-[13px] font-medium text-ink ${NUMERIC}`}>{entry.count}</span>
        </li>
      ))}
    </ul>
  );
}
