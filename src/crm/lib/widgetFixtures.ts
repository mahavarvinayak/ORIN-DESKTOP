// Widget answers built from the sample rows, for `?demo` previews only.
import { MESSAGE_STATUSES, OPPORTUNITY_STAGES } from "../types";
import { demoRequested } from "./demo";
import {
  sampleActivities,
  sampleMessages,
  sampleOpportunities,
} from "./fixtures";
import {
  ICP_BUCKETS,
  type ActivityHeatmapCell,
  type IcpBucket,
  type WidgetKey,
  type WidgetResults,
} from "./widgetTypes";

function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const value = key(item);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function icpBucket(score: number): IcpBucket {
  if (score <= 19) return "0-19";
  if (score <= 39) return "20-39";
  if (score <= 59) return "40-59";
  if (score <= 79) return "60-79";
  return "80-100";
}

const stageCounts = countBy(sampleOpportunities, (opportunity) => opportunity.stage);
const icpCounts = countBy(sampleOpportunities, (opportunity) => icpBucket(opportunity.icp_score));
const sourceCounts = countBy(sampleOpportunities, (opportunity) => opportunity.source);
const outboxCounts = countBy(
  sampleMessages.filter((message) => message.direction === "OUT"),
  (message) => message.status,
);

const inbound = sampleMessages.filter((message) => message.direction === "IN").length;
const outbound = sampleMessages.filter(
  (message) => message.direction === "OUT" && (message.status === "SENT" || message.status === "REPLIED"),
).length;
const bounced = sampleMessages.filter(
  (message) => message.direction === "OUT" && message.status === "BOUNCED",
).length;
const attempted = sampleMessages.filter(
  (message) =>
    message.direction === "OUT" &&
    (message.status === "SENT" || message.status === "REPLIED" || message.status === "BOUNCED"),
).length;

const heatmapCounts = new Map<string, number>();
for (const activity of sampleActivities) {
  const date = new Date(activity.created_at);
  if (Number.isNaN(date.getTime())) continue;
  const cell = `${date.getUTCDay()}:${date.getUTCHours()}`;
  heatmapCounts.set(cell, (heatmapCounts.get(cell) ?? 0) + 1);
}
const heatmapCells: ActivityHeatmapCell[] = [];
for (let dow = 0; dow < 7; dow += 1) {
  for (let hour = 0; hour < 24; hour += 1) {
    heatmapCells.push({ dow, hour, count: heatmapCounts.get(`${dow}:${hour}`) ?? 0 });
  }
}

export const demoWidgets: WidgetResults = {
  pipeline_funnel: OPPORTUNITY_STAGES.map((stage) => ({
    stage,
    count: stageCounts.get(stage) ?? 0,
  })),
  icp_distribution: ICP_BUCKETS.map((bucket) => ({
    bucket,
    count: icpCounts.get(bucket) ?? 0,
  })),
  reply_rate: {
    inbound,
    outbound,
    rate: outbound === 0 ? 0 : inbound / outbound,
  },
  deliverability: {
    bounced,
    attempted,
    rate: attempted === 0 ? 0 : (attempted - bounced) / attempted,
  },
  source_attribution: [...sourceCounts.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((left, right) => right.count - left.count || left.source.localeCompare(right.source)),
  activity_heatmap: {
    cells: heatmapCells,
    max: Math.max(0, ...heatmapCells.map((cell) => cell.count)),
  },
  campaign_performance: [
    {
      id: "cmp_q4_dispatch",
      name: "Q4 dispatch outreach",
      status: "ACTIVE",
      messages: 3,
      sent: 2,
      replied: 1,
      bounced: 0,
    },
    {
      id: "cmp_referrals",
      name: "Referral routing",
      status: "ACTIVE",
      messages: 2,
      sent: 1,
      replied: 1,
      bounced: 0,
    },
  ],
  outbox_queue: MESSAGE_STATUSES.map((status) => ({
    status,
    count: outboxCounts.get(status) ?? 0,
  })),
};

/** In demo mode, an answer that has not arrived yet falls back to the sample widget; real data wins. */
export function demoWidget<K extends WidgetKey>(
  key: K,
  live: WidgetResults[K] | null,
  demo: boolean = demoRequested(),
): WidgetResults[K] | null {
  return demo && live === null ? demoWidgets[key] : live;
}
