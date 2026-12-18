import { useMemo, useState } from "react";

import { Plus, Trash2, Upload, UserRound } from "lucide-react";

import { crmClient } from "../api/client";
import { CRM_INPUT_CLASS, CrmCreateModal } from "../components/CrmCreateModal";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { ExportCsvButton } from "../components/ExportCsvButton";
import { FilterBar } from "../components/FilterBar";
import { ImportCsvDialog } from "../components/ImportCsvDialog";
import { CopyAndOpenButton, ExternalLinkPill, LinkedInCoPilotPanel } from "../components/LinkedInCoPilotPanel";
import { MutationNotice } from "../components/MutationNotice";
import { PageHeader } from "../components/PageHeader";
import { RecordPanel } from "../components/RecordPanel";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { withDemoFallback } from "../lib/demo";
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
  const [createOpen, setCreateOpen] = useState(false);
  const [newFullName, setNewFullName] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newLinkedin, setNewLinkedin] = useState("");
  const [newCompanyId, setNewCompanyId] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const handleCreatePerson = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const full_name = newFullName.trim();
    if (!full_name) { setCreateError("Full name is required."); return; }
    setCreateBusy(true);
    setCreateError(null);
    try {
      await crmClient.create("people", {
        full_name,
        title: newTitle.trim(),
        email: newEmail.trim(),
        linkedin_url: newLinkedin.trim(),
        company_id: newCompanyId || null,
      });
      setNewFullName(""); setNewTitle(""); setNewEmail(""); setNewLinkedin(""); setNewCompanyId("");
      setCreateOpen(false);
      list.refresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create person.");
    } finally {
      setCreateBusy(false);
    }
  };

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
      cell: (person) => {
        const company = person.company_id ? companyById.get(person.company_id) : undefined;
        return (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="truncate text-ink-secondary">{company?.name ?? "Unassigned"}</span>
            {company?.domain ? <ExternalLinkPill url={company.domain} variant="website" /> : null}
          </div>
        );
      },
    },
    {
      id: "email",
      header: "Email",
      cell: (person) => (
        <div className="flex flex-col items-start gap-1">
          <span className="truncate text-[12px] text-ink">{person.email || "-"}</span>
          {person.email ? (
            <StatusBadge
              status={person.email_status}
              label={humanizeStatus(person.email_status)}
            />
          ) : null}
        </div>
      ),
    },
    {
      id: "links",
      header: "Links",
      cell: (person) => {
        const company = person.company_id ? companyById.get(person.company_id) : undefined;
        const hasPersonLi = Boolean(person.linkedin_url?.trim());
        const hasCoLi = Boolean(company?.linkedin_url?.trim());
        if (!hasPersonLi && !hasCoLi) return <span className="text-ink-tertiary">-</span>;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <ExternalLinkPill url={person.linkedin_url} label="Profile" variant="linkedin" />
            <ExternalLinkPill url={company?.linkedin_url} label="Company" variant="linkedin" />
          </div>
        );
      },
    },
    {
      id: "copilot",
      header: "LinkedIn note",
      align: "end",
      cell: (person) => (
        <div className="flex items-center justify-end gap-2">
          {person.connection_note?.trim() ? (
            <span
              className="hidden max-w-[160px] truncate text-[11.5px] text-ink-tertiary min-[1320px]:inline"
              title={person.connection_note}
            >
              {person.connection_note}
            </span>
          ) : null}
          {person.linkedin_opened_at ? (
            <span className="size-1.5 shrink-0 rounded-full bg-success" title="LinkedIn profile opened" />
          ) : null}
          <CopyAndOpenButton
            person={person}
            compact
            onDraftNote={() => setSelectedId(person.id)}
            onUpdated={(updated) =>
              list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)))
            }
          />
          {!person.linkedin_url?.trim() && !person.connection_note?.trim() ? (
            <span className="text-ink-tertiary">-</span>
          ) : null}
        </div>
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
            <ExportCsvButton object="leads" />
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
              className="ui-button ui-button-sm ui-button-primary"
              onClick={() => { setCreateError(null); setCreateOpen(true); }}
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
            initialSort={{ columnId: "name", direction: "asc" }}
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
          details={
            selected ? (
              <LinkedInCoPilotPanel
                person={selected}
                company={selected.company_id ? companyById.get(selected.company_id) : null}
                onPersonUpdated={(updated) =>
                  list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)))
                }
              />
            ) : null
          }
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

        <CrmCreateModal
          open={createOpen}
          title="New person"
          description="Add a contact or decision-maker to your ORIN CRM."
          submitLabel="Create person"
          busy={createBusy}
          error={createError}
          onClose={() => setCreateOpen(false)}
          onSubmit={handleCreatePerson}
        >
          <div>
            <label htmlFor="crm-person-name" className="text-[12px] font-medium text-ink">Full name *</label>
            <input
              id="crm-person-name"
              type="text"
              required
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="Aarav Sharma"
              className={CRM_INPUT_CLASS}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="crm-person-title" className="text-[12px] font-medium text-ink">Role / Title</label>
              <input
                id="crm-person-title"
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="VP of Growth"
                className={CRM_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="crm-person-email" className="text-[12px] font-medium text-ink">Email</label>
              <input
                id="crm-person-email"
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="aarav@acme.io"
                className={CRM_INPUT_CLASS}
              />
            </div>
          </div>
          <div>
            <label htmlFor="crm-person-linkedin" className="text-[12px] font-medium text-ink">LinkedIn URL</label>
            <input
              id="crm-person-linkedin"
              type="text"
              value={newLinkedin}
              onChange={(e) => setNewLinkedin(e.target.value)}
              placeholder="linkedin profile URL"
              className={CRM_INPUT_CLASS}
            />
          </div>
          {companies.length > 0 ? (
            <div>
              <label htmlFor="crm-person-company" className="text-[12px] font-medium text-ink">Company</label>
              <select
                id="crm-person-company"
                value={newCompanyId}
                onChange={(e) => setNewCompanyId(e.target.value)}
                className={CRM_INPUT_CLASS}
              >
                <option value="">None</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          ) : null}
        </CrmCreateModal>
      </div>
    </div>
  );
}
