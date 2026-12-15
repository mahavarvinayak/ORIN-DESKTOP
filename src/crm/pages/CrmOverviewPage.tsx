import { useMemo, useState } from "react";

import { Gauge, Inbox, MessageSquareReply, Percent, Sparkles, Target, Upload, UserPlus } from "lucide-react";

import { ChartCard } from "../components/ChartCard";
import { ErrorState } from "../components/ErrorState";
import { ImportCsvDialog } from "../components/ImportCsvDialog";
import { LoadingBlock } from "../components/LoadingBlock";
import { NewOpportunityDialog } from "../components/NewOpportunityDialog";
import { PageHeader } from "../components/PageHeader";
import { StatWidget } from "../components/StatWidget";
import { Timeline, type TimelineItem } from "../components/Timeline";
import { PipelineFunnel } from "../components/widgets/PipelineFunnel";
import { OutboxQueue } from "../components/widgets/OutboxQueue";
import { RangeSelect } from "../components/widgets/RangeSelect";
import { ReplyRate } from "../components/widgets/ReplyRate";
import { SchedulerStatusCard } from "../components/widgets/SchedulerStatusCard";
import { WidgetState } from "../components/widgets/WidgetState";
import { useCrmList } from "../hooks/useCrmList";
import { useWidgetData } from "../hooks/useWidgetData";
import { activityTimelineItem } from "../lib/activity";
import { formatPercent } from "../lib/format";
import { SURFACE } from "../lib/ui";
import { demoWidget } from "../lib/widgetFixtures";
import { rangeForPreset, type RangePreset } from "../lib/widgetRange";

const QUICK_ACTION =
  "ui-button ui-button-sm inline-flex items-center gap-1.5";

export function CrmOverviewPage() {
  const [preset, setPreset] = useState<RangePreset>("all");
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const range = useMemo(() => rangeForPreset(preset), [preset]);

  const funnel = useWidgetData("pipeline_funnel", range);
  const reply = useWidgetData("reply_rate", range);
  const deliver = useWidgetData("deliverability", range);
  const outbox = useWidgetData("outbox_queue", range);

  const companyList = useCrmList("companies");
  const personList = useCrmList("people");
  const activityList = useCrmList("activities", { limit: 5 });

  const recentActivity: readonly TimelineItem[] = activityList.items.map(activityTimelineItem);

  const funnelData = demoWidget("pipeline_funnel", funnel.data);
  const replyData = demoWidget("reply_rate", reply.data);
  const deliverData = demoWidget("deliverability", deliver.data);
  const outboxData = demoWidget("outbox_queue", outbox.data);

  const openOpportunities =
    funnelData?.filter((entry) => entry.stage !== "ARCHIVED").reduce((sum, entry) => sum + entry.count, 0) ?? 0;
  const pendingApproval =
    outboxData?.find((entry) => entry.status === "PENDING_HUMAN_APPROVAL")?.count ?? 0;

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Overview"
        description="Welcome back. Your pipeline, replies and deliverability for today, all in one place."
        actions={<RangeSelect value={preset} onChange={setPreset} />}
      />

      <section aria-label="Today" className="flex flex-wrap items-center gap-3 px-4 py-3 min-[1100px]:px-6">
        <div className={`${SURFACE} flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5`}>
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-tertiary">
            <Sparkles size={13} aria-hidden="true" />
            Today
          </span>
          <span className="text-[13px] text-ink-secondary">
            <strong className="font-semibold text-ink tabular-nums">{openOpportunities}</strong> open opportunities
          </span>
          <span className="text-[13px] text-ink-secondary">
            <strong className="font-semibold text-ink tabular-nums">{replyData?.inbound ?? 0}</strong> replies
          </span>
          <span className="text-[13px] text-ink-secondary">
            <strong className="font-semibold text-ink tabular-nums">{pendingApproval}</strong> awaiting approval
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={QUICK_ACTION} onClick={() => setNewOpen(true)}>
            <UserPlus size={14} aria-hidden="true" />
            New opportunity
          </button>
          <button type="button" className={QUICK_ACTION} onClick={() => setImportOpen(true)}>
            <Upload size={14} aria-hidden="true" />
            Import CSV
          </button>
          <button
            type="button"
            className={QUICK_ACTION}
            onClick={() => {
              window.history.pushState(null, "", "/crm/outbox");
              window.dispatchEvent(new PopStateEvent("popstate"));
            }}
          >
            <Inbox size={14} aria-hidden="true" />
            Open outbox
          </button>
        </div>
      </section>

      <div className="grid gap-4 p-4 sm:grid-cols-2 min-[1100px]:grid-cols-4 min-[1100px]:p-6">
        <StatWidget
          label="Open opportunities"
          value={openOpportunities}
          icon={Target}
          hint={funnelData === null ? "Loading…" : "Excluding archived"}
        />
        <StatWidget
          label="Replies"
          value={replyData?.inbound ?? 0}
          icon={MessageSquareReply}
          hint="Inbound messages"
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
        <ChartCard title="Pipeline funnel" description="Opportunities by stage">
          <WidgetState
            status={funnel.status}
            error={funnel.error}
            data={funnelData}
            onRetry={funnel.refresh}
            emptyTitle="No opportunities yet"
            emptyDescription="Add a company or person to start a pipeline."
          >
            {(entries) => <PipelineFunnel entries={entries} />}
          </WidgetState>
        </ChartCard>

        <ChartCard title="Reply rate" description="Inbound replies over sent messages">
          <WidgetState status={reply.status} error={reply.error} data={replyData} onRetry={reply.refresh}>
            {(data) => <ReplyRate data={data} />}
          </WidgetState>
        </ChartCard>

        <ChartCard title="Outbox queue" description="Outbound messages by status">
          <WidgetState status={outbox.status} error={outbox.error} data={outboxData} onRetry={outbox.refresh}>
            {(entries) => <OutboxQueue entries={entries} />}
          </WidgetState>
        </ChartCard>

        <ChartCard title="Scheduler" description="Outbox send loop">
          <SchedulerStatusCard />
        </ChartCard>

        <ChartCard title="Awaiting approval" description="Messages held for a human decision">
          <StatWidget
            label="Pending approval"
            value={pendingApproval}
            hint="Approve or deny them in the outbox"
          />
        </ChartCard>

        <ChartCard
          title="Recent activity"
          description="Latest CRM events"
          className="min-[1100px]:col-span-2"
          footer={
            <a href="/crm/activities" className="text-accent-text hover:underline">
              View all activity
            </a>
          }
        >
          {activityList.status === "loading" ? (
            <LoadingBlock compact />
          ) : activityList.error ? (
            <ErrorState
              compact
              message={activityList.error.message}
              onRetry={activityList.refresh}
            />
          ) : (
            <Timeline
              items={recentActivity}
              emptyTitle="No activity yet"
              emptyDescription="Changes to companies, people and opportunities show up here."
            />
          )}
        </ChartCard>
      </div>

      <NewOpportunityDialog
        open={newOpen}
        people={personList.items}
        companies={companyList.items}
        onClose={() => setNewOpen(false)}
        onCreated={() => {
          funnel.refresh();
          outbox.refresh();
        }}
      />

      <ImportCsvDialog
        open={importOpen}
        object="companies"
        onClose={() => setImportOpen(false)}
        onImported={() => {
          companyList.refresh();
          funnel.refresh();
        }}
      />
    </div>
  );
}

export default CrmOverviewPage;
