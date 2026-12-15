import type { PipelineFunnelEntry } from "../../lib/widgetTypes";
import { BarList } from "./BarList";

export interface PipelineFunnelProps {
  entries: readonly PipelineFunnelEntry[];
}

export function PipelineFunnel({ entries }: PipelineFunnelProps) {
  return (
    <BarList
      label="Pipeline funnel"
      items={entries.map((entry) => ({ label: entry.stage, value: entry.count }))}
      emptyTitle="No opportunities yet"
    />
  );
}
