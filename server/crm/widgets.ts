// ORIN CRM dashboard widgets: one prepared, parameterised query per widget.
//
// Every widget takes an optional ISO range and filters rows on created_at. Range
// bounds are bound parameters, never interpolated, and a widget fills the empty
// buckets a chart needs (stages, ICP ranges, message statuses, heatmap cells).

import type { DatabaseSync, StatementSync } from "node:sqlite";

import {
  MESSAGE_STATUSES,
  OPPORTUNITY_STAGES,
  type CampaignStatus,
  type MessageStatus,
  type OpportunityStage,
} from "./types.ts";

/** ISO-8601 bounds; either side may be omitted for an open range. */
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

function parseBound(raw: string | null): string | undefined | null {
  if (raw === null || raw.trim() === "") return undefined;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** Parses from/to query values into a normalised range; null means an invalid or inverted bound. */
export function parseWidgetRange(from: string | null, to: string | null): WidgetRange | null {
  const start = parseBound(from);
  const end = parseBound(to);
  if (start === null || end === null) return null;
  if (start !== undefined && end !== undefined && start > end) return null;
  return {
    ...(start === undefined ? {} : { from: start }),
    ...(end === undefined ? {} : { to: end }),
  };
}

const SQL_PIPELINE_FUNNEL = `
  SELECT stage, COUNT(*) AS count
  FROM opportunities
  WHERE (? IS NULL OR created_at >= ?)
    AND (? IS NULL OR created_at <= ?)
  GROUP BY stage
`;

const SQL_ICP_DISTRIBUTION = `
  WITH buckets(label, min_score, max_score) AS (
    VALUES
      ('0-19', 0, 19),
      ('20-39', 20, 39),
      ('40-59', 40, 59),
      ('60-79', 60, 79),
      ('80-100', 80, 100)
  )
  SELECT b.label AS bucket, COUNT(o.id) AS count
  FROM buckets b
  LEFT JOIN opportunities o
    ON o.icp_score BETWEEN b.min_score AND b.max_score
   AND (? IS NULL OR o.created_at >= ?)
   AND (? IS NULL OR o.created_at <= ?)
  GROUP BY b.label, b.min_score
  ORDER BY b.min_score
`;

const SQL_REPLY_RATE = `
  SELECT
    COALESCE(SUM(CASE WHEN direction = 'IN' THEN 1 ELSE 0 END), 0) AS inbound,
    COALESCE(SUM(CASE WHEN direction = 'OUT' AND status IN ('SENT', 'REPLIED') THEN 1 ELSE 0 END), 0) AS outbound
  FROM messages
  WHERE (? IS NULL OR created_at >= ?)
    AND (? IS NULL OR created_at <= ?)
`;

const SQL_DELIVERABILITY = `
  SELECT
    COALESCE(SUM(CASE WHEN direction = 'OUT' AND status = 'BOUNCED' THEN 1 ELSE 0 END), 0) AS bounced,
    COALESCE(SUM(CASE WHEN direction = 'OUT' AND status IN ('SENT', 'REPLIED', 'BOUNCED') THEN 1 ELSE 0 END), 0) AS attempted
  FROM messages
  WHERE (? IS NULL OR created_at >= ?)
    AND (? IS NULL OR created_at <= ?)
`;

const SQL_SOURCE_ATTRIBUTION = `
  SELECT source, COUNT(*) AS count
  FROM opportunities
  WHERE (? IS NULL OR created_at >= ?)
    AND (? IS NULL OR created_at <= ?)
  GROUP BY source
  ORDER BY count DESC, source ASC
`;

const SQL_ACTIVITY_HEATMAP = `
  SELECT
    CAST(strftime('%w', created_at) AS INTEGER) AS dow,
    CAST(strftime('%H', created_at) AS INTEGER) AS hour,
    COUNT(*) AS count
  FROM activities
  WHERE strftime('%w', created_at) IS NOT NULL
    AND (? IS NULL OR created_at >= ?)
    AND (? IS NULL OR created_at <= ?)
  GROUP BY dow, hour
  ORDER BY dow, hour
`;

const SQL_CAMPAIGN_PERFORMANCE = `
  SELECT
    c.id AS id,
    c.name AS name,
    c.status AS status,
    COUNT(m.id) AS messages,
    COALESCE(SUM(CASE WHEN m.status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent,
    COALESCE(SUM(CASE WHEN m.status = 'REPLIED' THEN 1 ELSE 0 END), 0) AS replied,
    COALESCE(SUM(CASE WHEN m.status = 'BOUNCED' THEN 1 ELSE 0 END), 0) AS bounced
  FROM campaigns c
  LEFT JOIN messages m
    ON m.campaign_id = c.id
   AND (? IS NULL OR m.created_at >= ?)
   AND (? IS NULL OR m.created_at <= ?)
  GROUP BY c.id
  ORDER BY c.created_at DESC, c.id ASC
`;

const SQL_OUTBOX_QUEUE = `
  SELECT status, COUNT(*) AS count
  FROM messages
  WHERE direction = 'OUT'
    AND (? IS NULL OR created_at >= ?)
    AND (? IS NULL OR created_at <= ?)
  GROUP BY status
`;

type Param = string | number | null;

interface StageCountRow {
  readonly stage: string;
  readonly count: number;
}

interface IcpCountRow {
  readonly bucket: string;
  readonly count: number;
}

interface ReplyRateRow {
  readonly inbound: number;
  readonly outbound: number;
}

interface DeliverabilityRow {
  readonly bounced: number;
  readonly attempted: number;
}

interface SourceCountRow {
  readonly source: string;
  readonly count: number;
}

interface HeatmapRow {
  readonly dow: number;
  readonly hour: number;
  readonly count: number;
}

interface CampaignPerformanceRow {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly messages: number;
  readonly sent: number;
  readonly replied: number;
  readonly bounced: number;
}

interface StatusCountRow {
  readonly status: string;
  readonly count: number;
}

type WidgetQueries = {
  readonly [K in WidgetKey]: (range: WidgetRange) => WidgetResults[K];
};

const DAYS = 7;
const HOURS = 24;

export class CrmWidgets {
  readonly #db: DatabaseSync;
  readonly #statements = new Map<string, StatementSync>();
  readonly #queries: WidgetQueries;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#queries = {
      pipeline_funnel: (range) => this.#pipelineFunnel(range),
      icp_distribution: (range) => this.#icpDistribution(range),
      reply_rate: (range) => this.#replyRate(range),
      deliverability: (range) => this.#deliverability(range),
      source_attribution: (range) => this.#sourceAttribution(range),
      activity_heatmap: (range) => this.#activityHeatmap(range),
      campaign_performance: (range) => this.#campaignPerformance(range),
      outbox_queue: (range) => this.#outboxQueue(range),
    };
  }

  run<K extends WidgetKey>(key: K, range: WidgetRange = {}): WidgetResults[K] {
    return this.#queries[key](range);
  }

  #all<T>(sql: string, params: Param[]): T[] {
    let statement = this.#statements.get(sql);
    if (statement === undefined) {
      statement = this.#db.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement.all(...params) as T[];
  }

  /** Each range predicate binds its boundary twice: `(? IS NULL OR column >= ?)`. */
  #rangeParams(range: WidgetRange): Param[] {
    const from = range.from ?? null;
    const to = range.to ?? null;
    return [from, from, to, to];
  }

  #pipelineFunnel(range: WidgetRange): PipelineFunnelEntry[] {
    const rows = this.#all<StageCountRow>(SQL_PIPELINE_FUNNEL, this.#rangeParams(range));
    const counts = new Map(rows.map((row) => [row.stage, row.count]));
    return OPPORTUNITY_STAGES.map((stage) => ({ stage, count: counts.get(stage) ?? 0 }));
  }

  #icpDistribution(range: WidgetRange): IcpDistributionEntry[] {
    const rows = this.#all<IcpCountRow>(SQL_ICP_DISTRIBUTION, this.#rangeParams(range));
    const counts = new Map(rows.map((row) => [row.bucket, row.count]));
    return ICP_BUCKETS.map((bucket) => ({ bucket, count: counts.get(bucket) ?? 0 }));
  }

  #replyRate(range: WidgetRange): ReplyRateWidget {
    const [row] = this.#all<ReplyRateRow>(SQL_REPLY_RATE, this.#rangeParams(range));
    const inbound = row?.inbound ?? 0;
    const outbound = row?.outbound ?? 0;
    return { inbound, outbound, rate: outbound === 0 ? 0 : inbound / outbound };
  }

  #deliverability(range: WidgetRange): DeliverabilityWidget {
    const [row] = this.#all<DeliverabilityRow>(SQL_DELIVERABILITY, this.#rangeParams(range));
    const bounced = row?.bounced ?? 0;
    const attempted = row?.attempted ?? 0;
    return { bounced, attempted, rate: attempted === 0 ? 0 : (attempted - bounced) / attempted };
  }

  #sourceAttribution(range: WidgetRange): SourceAttributionEntry[] {
    return this.#all<SourceCountRow>(SQL_SOURCE_ATTRIBUTION, this.#rangeParams(range));
  }

  #activityHeatmap(range: WidgetRange): ActivityHeatmapWidget {
    const rows = this.#all<HeatmapRow>(SQL_ACTIVITY_HEATMAP, this.#rangeParams(range));
    const counts = new Map(rows.map((row) => [`${row.dow}:${row.hour}`, row.count]));
    const cells: ActivityHeatmapCell[] = [];
    for (let dow = 0; dow < DAYS; dow += 1) {
      for (let hour = 0; hour < HOURS; hour += 1) {
        cells.push({ dow, hour, count: counts.get(`${dow}:${hour}`) ?? 0 });
      }
    }
    return { cells, max: Math.max(0, ...cells.map((cell) => cell.count)) };
  }

  #campaignPerformance(range: WidgetRange): CampaignPerformanceEntry[] {
    const rows = this.#all<CampaignPerformanceRow>(
      SQL_CAMPAIGN_PERFORMANCE,
      this.#rangeParams(range),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status as CampaignStatus,
      messages: row.messages,
      sent: row.sent,
      replied: row.replied,
      bounced: row.bounced,
    }));
  }

  #outboxQueue(range: WidgetRange): OutboxQueueEntry[] {
    const rows = this.#all<StatusCountRow>(SQL_OUTBOX_QUEUE, this.#rangeParams(range));
    const counts = new Map(rows.map((row) => [row.status, row.count]));
    return MESSAGE_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 }));
  }
}
