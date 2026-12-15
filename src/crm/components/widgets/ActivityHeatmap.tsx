import type { ActivityHeatmapWidget } from "../../lib/widgetTypes";

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const HOUR_LABELS = [0, 6, 12, 18] as const;
const CELL = 12;
const GAP = 3;
const LEFT = 30;
const TOP = 14;

export interface ActivityHeatmapProps {
  data: ActivityHeatmapWidget;
}

export function ActivityHeatmap({ data }: ActivityHeatmapProps) {
  const max = Math.max(1, data.max);
  const width = LEFT + 24 * (CELL + GAP);
  const height = TOP + 7 * (CELL + GAP);

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Activity heatmap by weekday and hour; the busiest cell has ${data.max} events`}
        className="h-auto w-full"
      >
        {DAY_LABELS.map((day, dow) => (
          <text
            key={day}
            x="0"
            y={TOP + dow * (CELL + GAP) + CELL - 2}
            className="fill-current text-[8px] text-ink-tertiary"
          >
            {day}
          </text>
        ))}
        {HOUR_LABELS.map((hour) => (
          <text
            key={hour}
            x={LEFT + hour * (CELL + GAP)}
            y={9}
            className="fill-current text-[8px] text-ink-tertiary"
          >
            {hour}:00
          </text>
        ))}
        {data.cells.map((cell) => (
          <rect
            key={`${cell.dow}:${cell.hour}`}
            x={LEFT + cell.hour * (CELL + GAP)}
            y={TOP + cell.dow * (CELL + GAP)}
            width={CELL}
            height={CELL}
            rx={2}
            fill="currentColor"
            fillOpacity={cell.count === 0 ? 0.06 : 0.2 + 0.8 * (cell.count / max)}
            className="text-accent"
          >
            <title>{`${DAY_LABELS[cell.dow]} ${cell.hour}:00 – ${cell.count} events`}</title>
          </rect>
        ))}
      </svg>
      <p className="text-[12px] text-ink-tertiary">
        Peak {data.max} events · darker means busier
      </p>
    </div>
  );
}
