import { NUMERIC } from "../../lib/ui";
import type { CampaignPerformanceEntry } from "../../lib/widgetTypes";
import { EmptyState } from "../EmptyState";
import { StatusBadge } from "../StatusBadge";

export interface CampaignTableProps {
  rows: readonly CampaignPerformanceEntry[];
}

const HEAD = "px-3 py-2 text-start text-[11px] font-medium uppercase tracking-wide text-ink-tertiary";
const CELL = "px-3 py-2 text-[12px] text-ink-secondary";
const NUMBER = `${CELL} text-end ${NUMERIC}`;

export function CampaignTable({ rows }: CampaignTableProps) {
  if (rows.length === 0) return <EmptyState compact title="No campaigns yet" />;

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <caption className="sr-only">Campaign performance</caption>
        <thead>
          <tr>
            <th scope="col" className={HEAD}>
              Campaign
            </th>
            <th scope="col" className={HEAD}>
              Status
            </th>
            <th scope="col" className={`${HEAD} text-end`}>
              Messages
            </th>
            <th scope="col" className={`${HEAD} text-end`}>
              Sent
            </th>
            <th scope="col" className={`${HEAD} text-end`}>
              Replied
            </th>
            <th scope="col" className={`${HEAD} text-end`}>
              Bounced
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-hairline">
              <th scope="row" className="max-w-[16rem] truncate px-3 py-2 text-start text-[12px] font-medium text-ink">
                {row.name}
              </th>
              <td className={CELL}>
                <StatusBadge status={row.status} />
              </td>
              <td className={NUMBER}>{row.messages}</td>
              <td className={NUMBER}>{row.sent}</td>
              <td className={NUMBER}>{row.replied}</td>
              <td className={NUMBER}>{row.bounced}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
