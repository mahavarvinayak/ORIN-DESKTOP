// Result shapes of `GET /api/crm/widgets/:key`, mirroring server/crm/widgets.ts.
//
// Kept in sync by hand like `types.ts`: the renderer never imports server code.
import type { CampaignStatus, MessageStatus, OpportunityStage } from "../types";

/** An open-ended ISO-8601 range; either bound may be omitted. */
export interface WidgetRange {
  readonly from?: string;
  readonly to?: string;
}

export const ICP_BUCKETS = ["0-19", "20-39", "40-59", "60-79", "80-100"] as const;
export type IcpBucket = (typeof ICP_BUCKETS)[number];

export interface PipelineFunnelEntry {
  readonly stage: OpportunityStage;
  readonly count: number;
}

export interface IcpDistributionEntry {
  readonly bucket: IcpBucket;
  readonly count: number;
}

export interface ReplyRateWidget {
  readonly inbound: number;
  readonly outbound: number;
  /** Inbound replies per outbound send; 0 when nothing was sent. */
  readonly rate: number;
}

export interface DeliverabilityWidget {
  readonly bounced: number;
  /** Sends that were accepted, replied to, or bounced. */
  readonly attempted: number;
  /** Share of attempts that did not bounce; 0 when nothing was attempted. */
  readonly rate: number;
}

export interface SourceAttributionEntry {
  readonly source: string;
  readonly count: number;
}

export interface ActivityHeatmapCell {
  /** 0 is Sunday, matching SQLite's %w. */
  readonly dow: number;
  readonly hour: number;
  readonly count: number;
}

export interface ActivityHeatmapWidget {
  readonly cells: readonly ActivityHeatmapCell[];
  readonly max: number;
}

export interface CampaignPerformanceEntry {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly messages: number;
  readonly sent: number;
  readonly replied: number;
  readonly bounced: number;
}

export interface OutboxQueueEntry {
  readonly status: MessageStatus;
  readonly count: number;
}

export interface WidgetResults {
  readonly pipeline_funnel: readonly PipelineFunnelEntry[];
  readonly icp_distribution: readonly IcpDistributionEntry[];
  readonly reply_rate: ReplyRateWidget;
  readonly deliverability: DeliverabilityWidget;
  readonly source_attribution: readonly SourceAttributionEntry[];
  readonly activity_heatmap: ActivityHeatmapWidget;
  readonly campaign_performance: readonly CampaignPerformanceEntry[];
  readonly outbox_queue: readonly OutboxQueueEntry[];
}

export type WidgetKey = keyof WidgetResults;
export type WidgetResult = WidgetResults[WidgetKey];

export const WIDGET_KEYS = [
  "pipeline_funnel",
  "icp_distribution",
  "reply_rate",
  "deliverability",
  "source_attribution",
  "activity_heatmap",
  "campaign_performance",
  "outbox_queue",
] as const satisfies readonly WidgetKey[];

export function isWidgetKey(value: string): value is WidgetKey {
  return (WIDGET_KEYS as readonly string[]).includes(value);
}
