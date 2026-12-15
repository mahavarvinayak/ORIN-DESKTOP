import { useId } from "react";

import { FOCUS_RING } from "../../lib/ui";
import { isRangePreset, RANGE_PRESETS, type RangePreset } from "../../lib/widgetRange";

export interface RangeSelectProps {
  value: RangePreset;
  onChange: (value: RangePreset) => void;
}

export function RangeSelect({ value, onChange }: RangeSelectProps) {
  const id = useId();

  return (
    <label htmlFor={id} className="flex items-center gap-2 text-[12px] text-ink-secondary">
      Range
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          if (isRangePreset(next)) onChange(next);
        }}
        className={`h-8 rounded-lg border border-hairline bg-inset px-2 text-[12px] text-ink ${FOCUS_RING}`}
      >
        {RANGE_PRESETS.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
