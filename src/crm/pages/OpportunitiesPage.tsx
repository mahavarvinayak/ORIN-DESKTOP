import { useMemo, useState } from "react";

import { Columns3, FilePlus, Plus, Rows3, Trash2 } from "lucide-react";

import { cn } from "@/lib/cn";

import { crmClient } from "../api/client";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { ExportCsvButton } from "../components/ExportCsvButton";
import { FilterBar } from "../components/FilterBar";
import { LoadingBlock } from "../components/LoadingBlock";
import { MutationNotice } from "../components/MutationNotice";
import { NewOpportunityDialog } from "../components/NewOpportunityDialog";
import { OpportunityStageMenu } from "../components/OpportunityStageMenu";
import { PageHeader } from "../components/PageHeader";
import { RecordPanel } from "../components/RecordPanel";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { withDemoFallback } from "../lib/demo";
import { formatCurrency, formatRelativeTime } from "../lib/format";
import { sampleCompanies, sampleOpportunities, samplePeople } from "../lib/fixtures";
import { FOCUS_RING, MOTION_HOVER, TAG } from "../lib/ui";
import {
  OPPORTUNITY_STAGES,
  type MessageDto,
  type OpportunityDto,
  type OpportunityStage,
} from "../types";

type OpportunityView = "table" | "board";

interface StageChange {
  id: string;
  stage: OpportunityStage;
}

export function OpportunitiesPage() {
  const list = useCrmList("opportunities");
  const companyList = useCrmList("companies");
  const personList = useCrmList("people");
  const opportunities = withDemoFallback(list.items, sampleOpportunities);
  const companies = withDemoFallback(companyList.items, sampleCompanies);
  const people = withDemoFallback(personList.items, samplePeople);

  const [view, setView] = useState<OpportunityView>("table");
  const [search, setSearch] = useState("");
  const [sources, setSources] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [draftLink, setDraftLink] = useState<MessageDto | null>(null);

  const companyById = useMemo(
    () => new Map(companies.map((company) => [company.id, company])),
    [companies],
  );
  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);

  const stageChange = useCrmMutation<StageChange, OpportunityDto>({
    mutationFn: ({ id, stage }) => crmClient.update("opportunities", id, { stage }),
    optimistic: ({ id, stage }) =>
      list.patch((items) =>
        items.map((opportunity) =>
          opportunity.id === id ? { ...opportunity, stage } : opportunity,
        ),
      ),
    onSuccess: (updated) => {
      list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    },
    successToast: (updated) => `Stage set to ${updated.stage}`,
  });

  const remove = useCrmMutation<string, void>({
    mutationFn: (id) => crmClient.remove("opportunities", id),
    optimistic: (id) => list.patch((items) => items.filter((opportunity) => opportunity.id !== id)),
    onSuccess: (_data, id) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    successToast: () => "Opportunity deleted",
  });

  const createDraft = useCrmMutation<OpportunityDto, MessageDto>({
    mutationFn: (opportunity) =>
      crmClient.create("messages", {
        opportunity_id: opportunity.id,
        person_id: opportunity.person_id,
        channel: "EMAIL",
        direction: "OUT",
        subject: `Draft for ${companyName(opportunity)}`,
        body: opportunity.proof_hook,
        status: "DRAFT",
      }),
    onSuccess: (message) => setDraftLink(message),
    successToast: (message) => `Draft ${message.id} created`,
  });

  function companyName(opportunity: OpportunityDto): string {
    return opportunity.company_id
      ? (companyById.get(opportunity.company_id)?.name ?? "Unassigned")
      : "Unassigned";
  }

  function personName(opportunity: OpportunityDto): string {
    return opportunity.person_id
      ? (personById.get(opportunity.person_id)?.full_name ?? "No contact")
      : "No contact";
  }

  const sourceOptions = useMemo(
    () => Array.from(new Set(opportunities.map((opportunity) => opportunity.source))).sort(),
    [opportunities],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return opportunities.filter((opportunity) => {
      const matchesSearch =
        needle.length === 0 ||
        companyName(opportunity).toLowerCase().includes(needle) ||
        personName(opportunity).toLowerCase().includes(needle) ||
        opportunity.proof_hook.toLowerCase().includes(needle);
      const matchesSource = sources.size === 0 || sources.has(opportunity.source);
      return matchesSearch && matchesSource;
    });
  }, [opportunities, search, sources, companyById, personById]);

  const selected = opportunities.find((opportunity) => opportunity.id === selectedId) ?? null;

  const columns: readonly DataTableColumn<OpportunityDto>[] = [
    {
      id: "account",
      header: "Opportunity",
      sortValue: (opportunity) => companyName(opportunity),
      cell: (opportunity) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{companyName(opportunity)}</p>
          <p className="truncate text-[12px] text-ink-tertiary">{personName(opportunity)}</p>
        </div>
      ),
    },
    {
      id: "stage",
      header: "Stage",
      sortValue: (opportunity) => OPPORTUNITY_STAGES.indexOf(opportunity.stage),
      cell: (opportunity) => <StatusBadge status={opportunity.stage} />,
    },
    {
      id: "icp",
      header: "ICP",
      align: "end",
      sortValue: (opportunity) => opportunity.icp_score,
      cell: (opportunity) => <span className="font-medium text-ink">{opportunity.icp_score}</span>,
    },
    {
      id: "value",
      header: "Value",
      align: "end",
      sortValue: (opportunity) => Number.parseFloat(opportunity.value) || 0,
      cell: (opportunity) => (
        <span className="text-ink-secondary">{formatCurrency(opportunity.value)}</span>
      ),
    },
    {
      id: "source",
      header: "Source",
      cell: (opportunity) => <span className={TAG}>{opportunity.source}</span>,
    },
    {
      id: "updated",
      header: "Updated",
      align: "end",
      sortValue: (opportunity) => opportunity.updated_at,
      cell: (opportunity) => (
        <time
          dateTime={opportunity.updated_at}
          title={opportunity.updated_at}
          className="text-[12px] text-ink-tertiary"
        >
          {formatRelativeTime(opportunity.updated_at)}
        </time>
      ),
    },
  ];

  const clearFilters = () => {
    setSearch("");
    setSources(new Set());
  };

  const toggleSource = (source: string) => {
    setSources((current) => {
      const next = new Set(current);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  };

  const tabs: readonly { id: OpportunityView; label: string; icon: typeof Rows3 }[] = [
    { id: "table", label: "Table", icon: Rows3 },
    { id: "board", label: "Board", icon: Columns3 },
  ];

  const boardColumns = (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {OPPORTUNITY_STAGES.map((stage) => {
        const stageRows = rows.filter((opportunity) => opportunity.stage === stage);
        return (
          <section
            key={stage}
            className="flex w-64 shrink-0 flex-col rounded-xl border border-hairline bg-card"
          >
            <header className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
              <StatusBadge status={stage} />
              <span className="text-[12px] tabular-nums text-ink-tertiary">
                {stageRows.length}
              </span>
            </header>
            <div className="flex flex-col gap-2 p-2">
              {stageRows.length === 0 ? (
                <p className="px-1 py-4 text-center text-[12px] text-ink-tertiary">Empty</p>
              ) : (
                stageRows.map((opportunity) => (
                  <article
                    key={opportunity.id}
                    className={cn(
                      "rounded-lg border border-hairline bg-inset p-3",
                      MOTION_HOVER,
                      "hover:border-ink/[0.14]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">
                          {companyName(opportunity)}
                        </p>
                        <p className="truncate text-[12px] text-ink-secondary">
                          {personName(opportunity)}
                        </p>
                      </div>
                      <OpportunityStageMenu
                        stage={opportunity.stage}
                        disabled={stageChange.pending}
                        label={companyName(opportunity)}
                        onMove={(stage) =>
                          void stageChange.mutate({ id: opportunity.id, stage })
                        }
                      />
                    </div>
                    <p className="mt-2 flex items-center justify-between text-[12px] text-ink-tertiary">
                      <span>{formatCurrency(opportunity.value)}</span>
                      <span>ICP {opportunity.icp_score}</span>
                    </p>
                  </article>
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Opportunities"
        description="Every deal in the pipeline, by stage or as a sortable table."
        actions={
          <>
            <div
              role="tablist"
              aria-label="Opportunity view"
              className="inline-flex rounded-lg border border-hairline bg-card p-0.5"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = view === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setView(tab.id)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px]",
                      MOTION_HOVER,
                      FOCUS_RING,
                      active
                        ? "bg-raised font-medium text-ink"
                        : "text-ink-secondary hover:text-ink",
                    )}
                  >
                    <Icon size={13} aria-hidden="true" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <ExportCsvButton object="opportunities" />
            <button
              type="button"
              className="ui-button ui-button-sm"
              onClick={() => setNewOpen(true)}
            >
              <Plus size={14} aria-hidden="true" />
              New opportunity
            </button>
          </>
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search opportunities…"
            filters={sourceOptions.map((source) => ({
              id: source,
              label: source,
              active: sources.has(source),
            }))}
            onFilterToggle={toggleSource}
            onClear={search.length > 0 || sources.size > 0 ? clearFilters : undefined}
          />

          {view === "table" ? (
            <DataTable
              rows={rows}
              columns={columns}
              getRowId={(opportunity) => opportunity.id}
              caption="Opportunities"
              loading={list.status === "loading"}
              error={list.error?.message ?? null}
              onRetry={list.refresh}
              onRowClick={(opportunity) => setSelectedId(opportunity.id)}
              emptyTitle="No opportunities match"
              emptyDescription="Adjust the search or clear the source filters."
              emptyAction={
                <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                  Clear filters
                </button>
              }
              initialSort={{ columnId: "updated", direction: "desc" }}
              busyRowIds={
                selectedId && (stageChange.pending || remove.pending)
                  ? new Set([selectedId])
                  : undefined
              }
              className="rounded-none border-0"
            />
          ) : list.status === "loading" ? (
            <LoadingBlock />
          ) : list.error ? (
            <ErrorState message={list.error.message} onRetry={list.refresh} />
          ) : rows.length === 0 ? (
            <EmptyState
              title="No opportunities match"
              description="Adjust the search or clear the source filters."
              action={
                <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="p-3">{boardColumns}</div>
          )}
        </div>

        <RecordPanel
          object="opportunities"
          id={selectedId}
          title={selected ? companyName(selected) : "Opportunity"}
          onClose={() => setSelectedId(null)}
          actions={
            selected ? (
              <>
                <label className="flex items-center gap-2 text-[12px] text-ink-secondary">
                  Stage
                  <select
                    aria-label="Stage"
                    value={selected.stage}
                    disabled={stageChange.pending}
                    onChange={(event) => {
                      const stage = event.target.value as OpportunityStage;
                      if (stage !== selected.stage) {
                        void stageChange.mutate({ id: selected.id, stage });
                      }
                    }}
                    className="h-8 rounded-lg border border-hairline bg-inset px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
                  >
                    {OPPORTUNITY_STAGES.map((stage) => (
                      <option key={stage} value={stage}>
                        {stage}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={createDraft.pending}
                  onClick={() => void createDraft.mutate(selected)}
                >
                  <FilePlus size={14} aria-hidden="true" />
                  Create draft
                </button>
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={remove.pending}
                  onClick={() => void remove.mutate(selected.id)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Delete
                </button>
              </>
            ) : null
          }
          notice={
            <>
              <MutationNotice toast={stageChange.toast} />
              <MutationNotice toast={createDraft.toast} />
              {draftLink !== null && draftLink.opportunity_id === selected?.id ? (
                <a
                  href="/crm/outbox"
                  className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-medium text-accent underline-offset-2 hover:underline"
                >
                  Open outbox
                </a>
              ) : null}
              <MutationNotice toast={remove.toast} />
            </>
          }
        />

        <NewOpportunityDialog
          open={newOpen}
          people={people}
          companies={companies}
          onClose={() => setNewOpen(false)}
          onCreated={(opportunity) =>
            list.patch((items) => [opportunity, ...items])
          }
        />
      </div>
    </div>
  );
}
