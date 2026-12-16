import { useMemo, useState } from "react";

import { Plus, Trash2, Upload } from "lucide-react";

import { crmClient } from "../api/client";
import { CRM_INPUT_CLASS, CrmCreateModal } from "../components/CrmCreateModal";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { ExportCsvButton } from "../components/ExportCsvButton";
import { FilterBar } from "../components/FilterBar";
import { ImportCsvDialog } from "../components/ImportCsvDialog";
import { ExternalLinkPill } from "../components/LinkedInCoPilotPanel";
import { MutationNotice } from "../components/MutationNotice";
import { PageHeader } from "../components/PageHeader";
import { RecordPanel } from "../components/RecordPanel";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { withDemoFallback } from "../lib/demo";
import { sampleCompanies } from "../lib/fixtures";
import type { CompanyDto } from "../types";

export function CompaniesPage() {
  const list = useCrmList("companies");
  const companies = withDemoFallback(list.items, sampleCompanies);
  const [search, setSearch] = useState("");
  const [sizes, setSizes] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [newLinkedin, setNewLinkedin] = useState("");
  const [newSize, setNewSize] = useState("");
  const [newSummary, setNewSummary] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const handleCreateCompany = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) { setCreateError("Company name is required."); return; }
    setCreateBusy(true);
    setCreateError(null);
    try {
      await crmClient.create("companies", {
        name,
        domain: newDomain.trim(),
        linkedin_url: newLinkedin.trim(),
        size: newSize.trim(),
        summary: newSummary.trim(),
      });
      setNewName(""); setNewDomain(""); setNewLinkedin(""); setNewSize(""); setNewSummary("");
      setCreateOpen(false);
      list.refresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create company.");
    } finally {
      setCreateBusy(false);
    }
  };
  const remove = useCrmMutation<string, void>({
    mutationFn: (id) => crmClient.remove("companies", id),
    optimistic: (id) => list.patch((items) => items.filter((company) => company.id !== id)),
    onSuccess: (_data, id) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    successToast: () => "Company deleted",
  });

  const sizeOptions = useMemo(
    () =>
      Array.from(new Set(companies.map((company) => company.size).filter((size) => size.trim() !== ""))).sort((left, right) =>
        left.localeCompare(right),
      ),
    [companies],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return companies.filter((company) => {
      const matchesSearch =
        needle.length === 0 ||
        company.name.toLowerCase().includes(needle) ||
        company.domain.toLowerCase().includes(needle) ||
        company.summary.toLowerCase().includes(needle);
      const matchesSize = sizes.size === 0 || sizes.has(company.size);
      return matchesSearch && matchesSize;
    });
  }, [companies, search, sizes]);

  const selected = companies.find((company) => company.id === selectedId) ?? null;

  const columns: readonly DataTableColumn<CompanyDto>[] = [
    {
      id: "name",
      header: "Company",
      sortValue: (company) => company.name,
      cell: (company) => (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <p className="truncate font-medium text-ink">{company.name}</p>
          {company.domain ? <ExternalLinkPill url={company.domain} variant="website" /> : null}
        </div>
      ),
    },
    {
      id: "linkedin",
      header: "LinkedIn",
      cell: (company) =>
        company.linkedin_url?.trim() ? (
          <ExternalLinkPill url={company.linkedin_url} label="Company page" variant="linkedin" />
        ) : (
          <span className="text-ink-tertiary">-</span>
        ),
    },
    {
      id: "summary",
      header: "Summary",
      cell: (company) => (
        <p className="max-w-[52ch] truncate text-ink-secondary">{company.summary || "-"}</p>
      ),
    },
    {
      id: "size",
      header: "Size",
      align: "end",
      sortValue: (company) => company.size,
      cell: (company) => <span className="text-ink-secondary">{company.size || "-"}</span>,
    },
  ];

  const clearFilters = () => {
    setSearch("");
    setSizes(new Set());
  };

  const toggleSize = (size: string) => {
    setSizes((current) => {
      const next = new Set(current);
      if (next.has(size)) next.delete(size);
      else next.add(size);
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Companies"
        description="Accounts in the pipeline and everyone attached to them."
        actions={
          <>
            <ExportCsvButton object="companies" />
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
              New company
            </button>
          </>
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search companies…"
            filters={sizeOptions.map((size) => ({
              id: size,
              label: size,
              active: sizes.has(size),
            }))}
            onFilterToggle={toggleSize}
            onClear={search.length > 0 || sizes.size > 0 ? clearFilters : undefined}
          />
          <DataTable
            rows={rows}
            columns={columns}
            getRowId={(company) => company.id}
            caption="Companies"
            loading={list.status === "loading"}
            error={list.error?.message ?? null}
            onRetry={list.refresh}
            onRowClick={(company) => setSelectedId(company.id)}
            emptyTitle="No companies match"
            emptyDescription="Adjust the search or clear the filters to see every account."
            emptyAction={
              <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                Clear filters
              </button>
            }
            initialSort={{ columnId: "name", direction: "asc" }}
            busyRowIds={remove.pending && selectedId ? new Set([selectedId]) : undefined}
            className="rounded-none border-0"
          />
        </div>

        <RecordPanel
          object="companies"
          id={selectedId}
          title={selected?.name ?? "Company"}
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
          object="companies"
          onClose={() => setImportOpen(false)}
          onImported={list.refresh}
        />

        <CrmCreateModal
          open={createOpen}
          title="New company"
          description="Add a target company to your ORIN CRM pipeline."
          submitLabel="Create company"
          busy={createBusy}
          error={createError}
          onClose={() => setCreateOpen(false)}
          onSubmit={handleCreateCompany}
        >
          <div>
            <label htmlFor="crm-co-name" className="text-[12px] font-medium text-ink">Company name *</label>
            <input
              id="crm-co-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Acme Systems"
              className={CRM_INPUT_CLASS}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="crm-co-domain" className="text-[12px] font-medium text-ink">Domain</label>
              <input
                id="crm-co-domain"
                type="text"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="acme.io"
                className={CRM_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="crm-co-size" className="text-[12px] font-medium text-ink">Team size</label>
              <input
                id="crm-co-size"
                type="text"
                value={newSize}
                onChange={(e) => setNewSize(e.target.value)}
                placeholder="50-200"
                className={CRM_INPUT_CLASS}
              />
            </div>
          </div>
          <div>
            <label htmlFor="crm-co-linkedin" className="text-[12px] font-medium text-ink">LinkedIn URL</label>
            <input
              id="crm-co-linkedin"
              type="text"
              value={newLinkedin}
              onChange={(e) => setNewLinkedin(e.target.value)}
              placeholder="company LinkedIn page URL"
              className={CRM_INPUT_CLASS}
            />
          </div>
          <div>
            <label htmlFor="crm-co-summary" className="text-[12px] font-medium text-ink">Notes / Summary</label>
            <textarea
              id="crm-co-summary"
              rows={3}
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
              placeholder="B2B SaaS, Series A, actively hiring outbound reps."
              className={CRM_INPUT_CLASS}
            />
          </div>
        </CrmCreateModal>
      </div>
    </div>
  );
}
