import type { SourceAttributionEntry } from "../../lib/widgetTypes";
import { BarList } from "./BarList";

export interface SourceBarsProps {
  entries: readonly SourceAttributionEntry[];
}

export function SourceBars({ entries }: SourceBarsProps) {
  return (
    <BarList
      label="Source attribution"
      items={entries.map((entry) => ({ label: entry.source, value: entry.count }))}
      emptyTitle="No source data yet"
    />
  );
}
