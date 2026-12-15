import { useMemo, useState } from "react";

import { Plus, Trash2, Upload, UserRound } from "lucide-react";

import { crmClient } from "../api/client";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { ExportCsvButton } from "../components/ExportCsvButton";
import { FilterBar } from "../components/FilterBar";
import { ImportCsvDialog } from "../components/ImportCsvDialog";
import { MutationNotice } from "../components/MutationNotice";
import { PageHeader } from "../components/PageHeader";
import { RecordPanel } from "../components/RecordPanel";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { withDemoFallback } from "../lib/demo";
import { formatRelativeTime } from "../lib/format";
import { sampleCompanies, samplePeople } from "../lib/fixtures";
import { humanizeStatus } from "../lib/statusTones";
import type { PersonDto } from "../types";

export function PeoplePage() {
  const list = useCrmList("people");
  const companyList = useCrmList("companies");
  const people = withDemoFallback(list.items, samplePeople);
  const companies = withDemoFallback(companyList.items, sampleCompanies);
  const [search, setSearch] = useState("");
  const [statuses, setStatuses] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const companyById = useMemo(
    () => new Map(companies.map((company) => [company.id, company])),
    [companies],
  );

  const remove = useCrmMutation<string, void>({
    mutationFn: (id) => crmClient.remove("people", id),
    optimistic: (id) => list.patch((items) => items.filter((person) => person.id !== id)),
    onSuccess: (_data, id) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    successToast: () => "Person deleted",
  });

  const statusOptions = useMemo(
    () => Array.from(new Set(people.map((person) => person.email_status))).sort(),
    [people],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return people.filter((person) => {
      const matchesSearch =
        needle.length === 0 ||
        person.full_name.toLowerCase().includes(needle) ||
        person.title.toLowerCase().includes(needle) ||
        person.email.toLowerCase().includes(needle) ||
        person.location.toLowerCase().includes(needle);
      const matchesStatus = statuses.size === 0 || statuses.has(person.email_status);
      return matchesSearch && matchesStatus;
    });
  }, [people, search, statuses]);

  const selected = people.find((person) => person.id === selectedId) ?? null;

  const companyName = (person: PersonDto): string =>
    person.company_id ? (companyById.get(person.company_id)?.name ?? "Unassigned") : "Unassigned";

  const columns: readonly DataTableColumn<PersonDto>[] = [
    {
      id: "name",
      header: "Person",
      sortValue: (person) => person.full_name,
      cell: (person) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{person.full_name}</p>
          <p className="truncate text-[12px] text-ink-tertiary">{person.title}</p>
        </div>
      ),
    },
    {
      id: "company",
      header: "Company",
      sortValue: (person) => companyName(person),
      cell: (person) => <span className="text-ink-secondary">{companyName(person)}</span>,
    },
    {
      id: "email",
      header: "Email",
      cell: (person) => (
        <div className="flex flex-col items-start gap-1">
          <span className="truncate text-[12px] text-ink">{person.email}</span>
          <StatusBadge
            status={person.email_status}
            label={humanizeStatus(person.email_status)}
          />
        </div>
      ),
    },
    {
      id: "location",
      header: "Location",
      cell: (person) => <span className="text-ink-secondary">{person.location}</span>,
    },
    {
      id: "updated",
      header: "Updated",
      align: "end",
      sortValue: (person) => person.updated_at,
      cell: (person) => (
        <time
          dateTime={person.updated_at}
          title={person.updated_at}
          className="text-[12px] text-ink-tertiary"
        >
          {formatRelativeTime(person.updated_at)}
        </time>
      ),
    },
  ];

  const clearFilters = () => {
    setSearch("");
    setStatuses(new Set());
  };

  const toggleStatus = (status: string) => {
    setStatuses((current) => {
      const next = new Set(current);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="People"
        description="Contacts, their deliverability and where they work."
        actions={
          <>
            <ExportCsvButton object="people" />
            <button
              type="button"
              className="ui-button ui-button-sm"
              onClick={() => setImportOpen(true)}
            >
              <Upload size={14} aria-hidden="true" />
              Import CSV
            </button>
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled
              title="Not available yet: there is no create-person form."
            >
              <Plus size={14} aria-hidden="true" />
              New person
            </button>
          </>
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search people…"
            filters={statusOptions.map((status) => ({
              id: status,
              label: humanizeStatus(status),
              active: statuses.has(status),
            }))}
            onFilterToggle={toggleStatus}
            onClear={search.length > 0 || statuses.size > 0 ? clearFilters : undefined}
          />
          <DataTable
            rows={rows}
            columns={columns}
            getRowId={(person) => person.id}
            caption="People"
            loading={list.status === "loading"}
            error={list.error?.message ?? null}
            onRetry={list.refresh}
            onRowClick={(person) => setSelectedId(person.id)}
            emptyTitle="No people match"
            emptyDescription="Try a broader search or clear the email status filters."
            emptyAction={
              <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                <UserRound size={14} aria-hidden="true" />
                Show everyone
              </button>
            }
            initialSort={{ columnId: "updated", direction: "desc" }}
            busyRowIds={remove.pending && selectedId ? new Set([selectedId]) : undefined}
            className="rounded-none border-0"
          />
        </div>

        <RecordPanel
          object="people"
          id={selectedId}
          title={selected?.full_name ?? "Person"}
          onClose={() => setSelectedId(null)}
          actions={
            selected ? (
              <button
                type="button"
                className="ui-button ui-button-sm"
                disabled={remove.pending}
                onClick={() => void remove.mutate(selected.id)}
              >
                <Trash2 size={14} aria-hidden="true" />
                Delete
              </button>
            ) : null
          }
          notice={<MutationNotice toast={remove.toast} />}
        />

        <ImportCsvDialog
          open={importOpen}
          object="people"
          onClose={() => setImportOpen(false)}
          onImported={() => {
            list.refresh();
            companyList.refresh();
          }}
        />
      </div>
    </div>
  );
}
