import type { WidgetRange } from "./widgetTypes";

export const RANGE_PRESETS = [
  { id: "all", label: "All time", days: null },
  { id: "7d", label: "Last 7 days", days: 7 },
  { id: "30d", label: "Last 30 days", days: 30 },
  { id: "90d", label: "Last 90 days", days: 90 },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]["id"];

export function isRangePreset(value: string): value is RangePreset {
  return RANGE_PRESETS.some((option) => option.id === value);
}

/** The range a preset selects, anchored at `now`; memoize it so a render does not move the bound. */
export function rangeForPreset(preset: RangePreset, now: Date = new Date()): WidgetRange {
  const option = RANGE_PRESETS.find((candidate) => candidate.id === preset);
  if (option === undefined || option.days === null) return {};
  return { from: new Date(now.getTime() - option.days * 86_400_000).toISOString() };
}
