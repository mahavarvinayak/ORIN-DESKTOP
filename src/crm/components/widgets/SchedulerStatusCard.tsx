import type { CrmOutboxState } from "../../api/client";
import { useSchedulerStatus, type SchedulerTickSummary } from "../../hooks/useSchedulerStatus";
import { humanizeStatus } from "../../lib/statusTones";
import { NUMERIC } from "../../lib/ui";
import { WidgetState } from "./WidgetState";

const OUTBOX_ROWS: readonly CrmOutboxState[] = ["QUEUED", "SENDING", "SENT", "FAILED"];

function describeTick(lastTick: SchedulerTickSummary | null): string {
  if (lastTick === null) return "No tick yet";
  return `Last tick: ${lastTick.due} due · ${lastTick.sent} sent · ${lastTick.failed} failed`;
}

/** The outbox scheduler's queue counts and last pass, on the CRM overview. */
export function SchedulerStatusCard() {
  const scheduler = useSchedulerStatus();

  return (
    <WidgetState
      status={scheduler.status}
      error={scheduler.error}
      data={scheduler.data}
      onRetry={scheduler.refresh}
      emptyTitle="Scheduler has not run yet"
      emptyDescription="Outbox counts appear after the first scheduler pass."
    >
      {(data) => (
        <div className="space-y-3">
          <dl aria-label="Outbox states" className="grid grid-cols-2 gap-x-4 gap-y-2">
            {OUTBOX_ROWS.map((state) => (
              <div key={state} className="flex items-center justify-between gap-2">
                <dt className="text-[12px] text-ink-secondary">{humanizeStatus(state)}</dt>
                <dd className={`text-[13px] font-medium text-ink ${NUMERIC}`}>{data.outbox[state]}</dd>
              </div>
            ))}
          </dl>
          <p className="border-t border-hairline pt-2 text-[12px] text-ink-tertiary">
            {describeTick(data.last_tick)}
          </p>
        </div>
      )}
    </WidgetState>
  );
}
