import { formatPercent } from "../../lib/format";
import { NUMERIC } from "../../lib/ui";
import type { DeliverabilityWidget } from "../../lib/widgetTypes";

const RADIUS = 42;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export interface DeliverabilityGaugeProps {
  data: DeliverabilityWidget;
}

export function DeliverabilityGauge({ data }: DeliverabilityGaugeProps) {
  const delivered = Math.max(0, data.attempted - data.bounced);

  return (
    <div className="flex items-center gap-4">
      <svg
        viewBox="0 0 100 100"
        role="img"
        aria-label={`Deliverability ${formatPercent(data.rate, 1)}: ${delivered} of ${data.attempted} sends delivered, ${data.bounced} bounced`}
        className="h-24 w-24 shrink-0 -rotate-90"
      >
        <circle cx="50" cy="50" r={RADIUS} fill="none" strokeWidth="10" className="stroke-ink/10" />
        <circle
          cx="50"
          cy="50"
          r={RADIUS}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${data.rate * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
          className="stroke-accent"
        />
      </svg>
      <div>
        <p className={`text-[24px] font-semibold leading-none text-ink ${NUMERIC}`}>
          {formatPercent(data.rate, 1)}
        </p>
        <p className="mt-1 text-[12px] text-ink-secondary">
          {delivered} delivered · {data.bounced} bounced
        </p>
        <p className="text-[12px] text-ink-tertiary">{data.attempted} attempts</p>
      </div>
    </div>
  );
}
