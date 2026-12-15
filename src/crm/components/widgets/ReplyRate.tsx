import { formatPercent } from "../../lib/format";
import { NUMERIC } from "../../lib/ui";
import type { ReplyRateWidget } from "../../lib/widgetTypes";

export interface ReplyRateProps {
  data: ReplyRateWidget;
}

export function ReplyRate({ data }: ReplyRateProps) {
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className={`text-[28px] font-semibold leading-none text-ink ${NUMERIC}`}>
          {formatPercent(data.rate, 1)}
        </p>
        <p className="mt-1 text-[12px] text-ink-secondary">
          {data.inbound} inbound replies on {data.outbound} outbound sends
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-[12px]">
        <div className="rounded-lg bg-ink/[0.04] px-3 py-2">
          <dt className="text-ink-tertiary">Inbound</dt>
          <dd className={`text-[15px] font-medium text-ink ${NUMERIC}`}>{data.inbound}</dd>
        </div>
        <div className="rounded-lg bg-ink/[0.04] px-3 py-2">
          <dt className="text-ink-tertiary">Outbound</dt>
          <dd className={`text-[15px] font-medium text-ink ${NUMERIC}`}>{data.outbound}</dd>
        </div>
      </dl>
    </div>
  );
}
