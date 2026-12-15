import type { IcpDistributionEntry } from "../../lib/widgetTypes";
import { BarList } from "./BarList";

export interface IcpBarsProps {
  entries: readonly IcpDistributionEntry[];
}

export function IcpBars({ entries }: IcpBarsProps) {
  return (
    <BarList
      label="ICP score distribution"
      items={entries.map((entry) => ({ label: entry.bucket, value: entry.count }))}
      formatLabel={(bucket) => `ICP ${bucket}`}
      emptyTitle="No scored opportunities yet"
    />
  );
}
