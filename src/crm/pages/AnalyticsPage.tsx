import { useMemo, useState } from "react";

import { Gauge, MessageSquareReply, Percent, Target } from "lucide-react";

import { ChartCard } from "../components/ChartCard";
import { PageHeader } from "../components/PageHeader";
import { StatWidget } from "../components/StatWidget";
import { ActivityHeatmap } from "../components/widgets/ActivityHeatmap";
import { CampaignTable } from "../components/widgets/CampaignTable";
import { DeliverabilityGauge } from "../components/widgets/DeliverabilityGauge";
import { IcpBars } from "../components/widgets/IcpBars";
import { RangeSelect } from "../components/widgets/RangeSelect";
import { SourceBars } from "../components/widgets/SourceBars";
import { WidgetState } from "../components/widgets/WidgetState";
import { useWidgetData } from "../hooks/useWidgetData";
import { formatPercent } from "../lib/format";
import { demoWidget } from "../lib/widgetFixtures";
import { rangeForPreset, type RangePreset } from "../lib/widgetRange";

export function AnalyticsPage() {
  const [preset, setPreset] = useState<RangePreset>("all");
  const range = useMemo(() => rangeForPreset(preset), [preset]);

  const funnel = useWidgetData("pipeline_funnel", range);
  const icp = useWidgetData("icp_distribution", range);
  const reply = useWidgetData("reply_rate", range);
  const deliver = useWidgetData("deliverability", range);
  const source = useWidgetData("source_attribution", range);
  const heatmap = useWidgetData("activity_heatmap", range);
  const campaigns = useWidgetData("campaign_performance", range);

  const funnelData = demoWidget("pipeline_funnel", funnel.data);
  const icpData = demoWidget("icp_distribution", icp.data);
  const replyData = demoWidget("reply_rate", reply.data);
  const deliverData = demoWidget("deliverability", deliver.data);
  const sourceData = demoWidget("source_attribution", source.data);
  const heatmapData = demoWidget("activity_heatmap", heatmap.data);
  const campaignData = demoWidget("campaign_performance", campaigns.data);

  const opportunities =
    funnelData?.filter((entry) => entry.stage !== "ARCHIVED").reduce((sum, entry) => sum + entry.count, 0) ?? 0;

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Analytics"
        description="Pipeline, outreach and contact quality from the CRM."
        actions={<RangeSelect value={preset} onChange={setPreset} />}
      />

      <div className="grid gap-4 p-4 sm:grid-cols-2 min-[1100px]:grid-cols-4 min-[1100px]:p-6">
        <StatWidget
          label="Opportunities"
          value={opportunities}
          icon={Target}
          hint="Across all open stages"
        />
        <StatWidget
          label="Inbound replies"
          value={replyData?.inbound ?? 0}
          icon={MessageSquareReply}
          hint="Messages received"
        />
        <StatWidget
          label="Reply rate"
          value={formatPercent(replyData?.rate ?? 0, 1)}
          icon={Percent}
          hint={replyData ? `${replyData.inbound} on ${replyData.outbound} sent` : "No sends yet"}
        />
        <StatWidget
          label="Deliverability"
          value={formatPercent(deliverData?.rate ?? 0, 1)}
          icon={Gauge}
          hint={deliverData ? `${deliverData.bounced} bounced of ${deliverData.attempted}` : "No attempts yet"}
        />
      </div>

      <div className="grid gap-4 px-4 pb-4 min-[1100px]:grid-cols-2 min-[1100px]:px-6 min-[1100px]:pb-6">
        <ChartCard title="ICP distribution" description="Opportunities grouped by ICP score">
          <WidgetState status={icp.status} error={icp.error} data={icpData} onRetry={icp.refresh}>
            {(entries) => <IcpBars entries={entries} />}
          </WidgetState>
        </ChartCard>

        <ChartCard title="Source attribution" description="Where opportunities come from">
          <WidgetState status={source.status} error={source.error} data={sourceData} onRetry={source.refresh}>
            {(entries) => <SourceBars entries={entries} />}
          </WidgetState>
        </ChartCard>

        <ChartCard title="Deliverability" description="Accepted sends against attempts">
          <WidgetState
            status={deliver.status}
            error={deliver.error}
            data={deliverData}
            onRetry={deliver.refresh}
          >
            {(data) => <DeliverabilityGauge data={data} />}
          </WidgetState>
        </ChartCard>

        <ChartCard title="Activity heatmap" description="Events by weekday and hour">
          <WidgetState
            status={heatmap.status}
            error={heatmap.error}
            data={heatmapData}
            onRetry={heatmap.refresh}
          >
            {(data) => <ActivityHeatmap data={data} />}
          </WidgetState>
        </ChartCard>

        <ChartCard
          title="Campaign performance"
          description="Messages sent, replied to and bounced per campaign"
          className="min-[1100px]:col-span-2"
        >
          <WidgetState
            status={campaigns.status}
            error={campaigns.error}
            data={campaignData}
            onRetry={campaigns.refresh}
          >
            {(rows) => <CampaignTable rows={rows} />}
          </WidgetState>
        </ChartCard>
      </div>
    </div>
  );
}
