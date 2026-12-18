import { useEffect, useMemo, useState, type FormEvent } from "react";

import { Megaphone, Pause, Pencil, Play, Plus, UserPlus, X } from "lucide-react";

import { crmClient, type CrmCampaignEnrollmentCounts } from "../api/client";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { EnrollOpportunityDialog } from "../components/EnrollOpportunityDialog";
import { FilterBar } from "../components/FilterBar";
import { MutationNotice } from "../components/MutationNotice";
import { PageHeader } from "../components/PageHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { formatRelativeTime } from "../lib/format";
import {
  CAMPAIGN_STATUSES,
  type CampaignCreate,
  type CampaignDto,
  type CampaignStatus,
  type CampaignUpdate,
} from "../types";

interface CampaignFormState {
  name: string;
  status: CampaignStatus;
  dripMin: string;
  dripMax: string;
  dailyCap: string;
}

const EMPTY_FORM: CampaignFormState = {
  name: "",
  status: "DRAFT",
  dripMin: "30",
  dripMax: "90",
  dailyCap: "50",
};

function parseCount(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function formOf(campaign: CampaignDto): CampaignFormState {
  return {
    name: campaign.name,
    status: campaign.status,
    dripMin: String(campaign.drip_min),
    dripMax: String(campaign.drip_max),
    dailyCap: String(campaign.daily_cap),
  };
}

export function CampaignsPage() {
  const list = useCrmList("campaigns");
  const campaigns = list.items;
  const opportunityList = useCrmList("opportunities");
  const companyList = useCrmList("companies");

  const [form, setForm] = useState<CampaignFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statuses, setStatuses] = useState<ReadonlySet<string>>(() => new Set());
  const [enrollTarget, setEnrollTarget] = useState<CampaignDto | null>(null);
  const [enrollmentCounts, setEnrollmentCounts] = useState<
    ReadonlyMap<string, CrmCampaignEnrollmentCounts>
  >(() => new Map());
  const [countsNonce, setCountsNonce] = useState(0);

  const create = useCrmMutation<CampaignCreate, CampaignDto>({
    mutationFn: (input) => crmClient.create("campaigns", input),
    onSuccess: (created) => {
      list.patch((items) => [...items.filter((item) => item.id !== created.id), created]);
      setForm(EMPTY_FORM);
      setEditingId(null);
    },
    successToast: (created) => `Campaign ${created.name} created`,
  });

  const update = useCrmMutation<{ id: string; patch: CampaignUpdate }, CampaignDto>({
    mutationFn: ({ id, patch }) => crmClient.update("campaigns", id, patch),
    optimistic: ({ id, patch }) =>
      list.patch((items) =>
        items.map((campaign) => (campaign.id === id ? { ...campaign, ...patch } : campaign)),
      ),
    onSuccess: (updated) => {
      list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setForm(EMPTY_FORM);
      setEditingId(null);
    },
    successToast: () => "Campaign updated",
  });

  const lifecycle = useCrmMutation<{ id: string; action: "pause" | "resume" }, CampaignDto>({
    mutationFn: ({ id, action }) =>
      action === "pause" ? crmClient.campaigns.pause(id) : crmClient.campaigns.resume(id),
    optimistic: ({ id, action }) =>
      list.patch((items) =>
        items.map((campaign) =>
          campaign.id === id
            ? { ...campaign, status: action === "pause" ? "PAUSED" : "ACTIVE" }
            : campaign,
        ),
      ),
    onSuccess: (updated) => {
      list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    },
    successToast: (updated) => `Campaign ${updated.status.toLowerCase()}`,
  });

  const campaignIds = useMemo(
    () => campaigns.map((campaign) => campaign.id),
    [campaigns],
  );

  useEffect(() => {
    if (campaignIds.length === 0) {
      setEnrollmentCounts(new Map());
      return;
    }
    const controller = new AbortController();
    let active = true;
    void (async () => {
      const entries = await Promise.all(
        campaignIds.map(async (campaignId) => {
          try {
            const counts = await crmClient.campaigns.enrollments(campaignId, {
              signal: controller.signal,
            });
            return [campaignId, counts] as const;
          } catch {
            return null;
          }
        }),
      );
      if (!active) return;
      setEnrollmentCounts(
        new Map(
          entries.filter(
            (entry): entry is readonly [string, CrmCampaignEnrollmentCounts] =>
              entry !== null,
          ),
        ),
      );
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [campaignIds, countsNonce]);

  const handleEnrolled = () => {
    setCountsNonce((value) => value + 1);
  };

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return campaigns.filter((campaign) => {
      const matchesSearch = needle.length === 0 || campaign.name.toLowerCase().includes(needle);
      const matchesStatus = statuses.size === 0 || statuses.has(campaign.status);
      return matchesSearch && matchesStatus;
    });
  }, [campaigns, search, statuses]);

  function setField<K extends keyof CampaignFormState>(key: K, value: CampaignFormState[K]): void {
    setForm((current) => ({ ...current, [key]: value }));
    setFormError(null);
  }

  const startEdit = (campaign: CampaignDto) => {
    setEditingId(campaign.id);
    setForm(formOf(campaign));
    setFormError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  };

  const readForm = (): CampaignCreate | null => {
    const name = form.name.trim();
    const dripMin = parseCount(form.dripMin);
    const dripMax = parseCount(form.dripMax);
    const dailyCap = parseCount(form.dailyCap);
    if (name.length === 0) {
      setFormError("Name is required.");
      return null;
    }
    if (dripMin === null || dripMax === null || dailyCap === null) {
      setFormError("Drip and daily cap must be whole numbers.");
      return null;
    }
    if (dripMin > dripMax) {
      setFormError("Minimum drip cannot exceed the maximum.");
      return null;
    }
    return { name, status: form.status, drip_min: dripMin, drip_max: dripMax, daily_cap: dailyCap };
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = readForm();
    if (input === null) return;
    if (editingId !== null) void update.mutate({ id: editingId, patch: input });
    else void create.mutate(input);
  };

  const toggleStatus = (status: string) => {
    setStatuses((current) => {
      const next = new Set(current);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  };

  const clearFilters = () => {
    setSearch("");
    setStatuses(new Set());
  };

  const columns: readonly DataTableColumn<CampaignDto>[] = [
    {
      id: "name",
      header: "Campaign",
      sortValue: (campaign) => campaign.name,
      cell: (campaign) => (
        <div className="flex min-w-0 items-center gap-2">
          <Megaphone size={14} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
          <span className="truncate font-medium text-ink">{campaign.name}</span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      sortValue: (campaign) => campaign.status,
      cell: (campaign) => <StatusBadge status={campaign.status} />,
    },
    {
      id: "drip",
      header: "Drip window",
      align: "end",
      sortValue: (campaign) => campaign.drip_min,
      cell: (campaign) => (
        <span className="text-ink-secondary tabular-nums">
          {campaign.drip_min}–{campaign.drip_max} min
        </span>
      ),
    },
    {
      id: "cap",
      header: "Daily cap",
      align: "end",
      sortValue: (campaign) => campaign.daily_cap,
      cell: (campaign) => <span className="text-ink-secondary tabular-nums">{campaign.daily_cap}</span>,
    },
    {
      id: "enrolled",
      header: "Enrolled",
      align: "end",
      sortValue: (campaign) => enrollmentCounts.get(campaign.id)?.total ?? 0,
      cell: (campaign) => (
        <span
          className="text-ink-secondary tabular-nums"
          title="Opportunities enrolled in this campaign"
        >
          {enrollmentCounts.get(campaign.id)?.total ?? "–"}
        </span>
      ),
    },
    {
      id: "created",
      header: "Created",
      align: "end",
      sortValue: (campaign) => campaign.created_at,
      cell: (campaign) => (
        <time
          dateTime={campaign.created_at}
          title={campaign.created_at}
          className="text-[12px] text-ink-tertiary"
        >
          {formatRelativeTime(campaign.created_at)}
        </time>
      ),
    },
    {
      id: "actions",
      header: "",
      align: "end",
      cell: (campaign) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            className="ui-button ui-button-sm"
            onClick={(event) => {
              event.stopPropagation();
              setEnrollTarget(campaign);
            }}
          >
            <UserPlus size={13} aria-hidden="true" />
            Enroll
          </button>
          {campaign.status === "ACTIVE" ? (
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled={lifecycle.pending}
              onClick={(event) => {
                event.stopPropagation();
                void lifecycle.mutate({ id: campaign.id, action: "pause" });
              }}
            >
              <Pause size={13} aria-hidden="true" />
              Pause
            </button>
          ) : campaign.status === "PAUSED" ? (
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled={lifecycle.pending}
              onClick={(event) => {
                event.stopPropagation();
                void lifecycle.mutate({ id: campaign.id, action: "resume" });
              }}
            >
              <Play size={13} aria-hidden="true" />
              Resume
            </button>
          ) : null}
          <button
            type="button"
            className="ui-button ui-button-sm"
            onClick={(event) => {
              event.stopPropagation();
              startEdit(campaign);
            }}
          >
            <Pencil size={13} aria-hidden="true" />
            Edit
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Campaigns"
        description="Group enrolled leads into paced email sequences with a wait window and daily send limit. LinkedIn outreach stays manual in ORIN v1."
        meta={<span>{campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}</span>}
        actions={
          editingId !== null ? (
            <button type="button" className="ui-button ui-button-sm" onClick={cancelEdit}>
              <Plus size={14} aria-hidden="true" />
              New campaign
            </button>
          ) : null
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <form
          onSubmit={submit}
          aria-label={editingId === null ? "New campaign" : "Edit campaign"}
          className="mb-4 rounded-xl border border-hairline bg-card p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-ink">
              {editingId === null ? "New campaign" : "Edit campaign"}
            </h2>
            {editingId !== null ? (
              <button type="button" className="ui-button ui-button-sm" onClick={cancelEdit}>
                <X size={13} aria-hidden="true" />
                Cancel
              </button>
            ) : null}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2 min-[1100px]:grid-cols-5">
            <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              Name
              <input
                type="text"
                aria-label="Name"
                value={form.name}
                onChange={(event) => setField("name", event.target.value)}
                placeholder="Q1 outbound"
                className="h-8 rounded-lg border border-hairline bg-inset px-2.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              Status
              <select
                aria-label="Status"
                value={form.status}
                onChange={(event) => setField("status", event.target.value as CampaignStatus)}
                className="h-8 rounded-lg border border-hairline bg-inset px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
              >
                {CAMPAIGN_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>
            <label title="Minimum wait in minutes between sends" className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              Drip min (min)
              <input
                type="number"
                min={0}
                aria-label="Drip min"
                value={form.dripMin}
                onChange={(event) => setField("dripMin", event.target.value)}
                className="h-8 rounded-lg border border-hairline bg-inset px-2.5 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
              />
            </label>
            <label title="Maximum wait in minutes between sends" className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              Drip max (min)
              <input
                type="number"
                min={0}
                aria-label="Drip max"
                value={form.dripMax}
                onChange={(event) => setField("dripMax", event.target.value)}
                className="h-8 rounded-lg border border-hairline bg-inset px-2.5 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
              />
            </label>
            <label title="Maximum emails sent per day from this campaign" className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              Daily cap
              <input
                type="number"
                min={0}
                aria-label="Daily cap"
                value={form.dailyCap}
                onChange={(event) => setField("dailyCap", event.target.value)}
                className="h-8 rounded-lg border border-hairline bg-inset px-2.5 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
              />
            </label>
          </div>

          {formError ? (
            <p role="alert" className="mt-2 text-[12px] text-danger">
              {formError}
            </p>
          ) : null}

          <div className="mt-3 flex items-center gap-2">
            <button
              type="submit"
              className="ui-button ui-button-sm"
              disabled={create.pending || update.pending}
            >
              {editingId === null ? (
                <Plus size={13} aria-hidden="true" />
              ) : (
                <Pencil size={13} aria-hidden="true" />
              )}
              {editingId === null ? "Create campaign" : "Save campaign"}
            </button>
            <MutationNotice toast={create.toast ?? update.toast ?? lifecycle.toast} />
          </div>
        </form>

        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search campaigns…"
            filters={CAMPAIGN_STATUSES.map((status) => ({
              id: status,
              label: status,
              active: statuses.has(status),
            }))}
            onFilterToggle={toggleStatus}
            onClear={search.length > 0 || statuses.size > 0 ? clearFilters : undefined}
          />
          <DataTable
            rows={rows}
            columns={columns}
            getRowId={(campaign) => campaign.id}
            caption="Campaigns"
            loading={list.status === "loading"}
            error={list.error?.message ?? null}
            onRetry={list.refresh}
            onRowClick={startEdit}
            emptyTitle={campaigns.length === 0 ? "No email campaigns yet" : "No campaigns match"}
            emptyDescription={
              campaigns.length === 0
                ? "Create a campaign above, then click Enroll to add qualified opportunities with a paced daily send cap."
                : "Try adjusting your search or status filters to see all campaigns."
            }
            emptyAction={
              search.length > 0 || statuses.size > 0 ? (
                <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                  Clear filters
                </button>
              ) : undefined
            }
            initialSort={{ columnId: "created", direction: "desc" }}
            busyRowIds={
              editingId && (update.pending || create.pending) ? new Set([editingId]) : undefined
            }
            className="rounded-none border-0"
          />
        </div>
      </div>

      <EnrollOpportunityDialog
        campaign={enrollTarget}
        opportunities={opportunityList.items}
        companies={companyList.items}
        onClose={() => setEnrollTarget(null)}
        onEnrolled={handleEnrolled}
      />
    </div>
  );
}
