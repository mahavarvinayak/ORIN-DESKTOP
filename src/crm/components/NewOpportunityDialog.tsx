import { useEffect, useState, type FormEvent } from "react";

import { X } from "lucide-react";

import { crmClient } from "../api/client";
import { useCrmMutation } from "../hooks/useCrmMutation";
import type { CompanyDto, OpportunityCreate, OpportunityDto, PersonDto } from "../types";
import { MutationNotice } from "./MutationNotice";

export interface NewOpportunityDialogProps {
  open: boolean;
  people: readonly PersonDto[];
  companies: readonly CompanyDto[];
  onClose: () => void;
  onCreated?: (opportunity: OpportunityDto) => void;
}

const FIELD_CLASS =
  "mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-1.5 text-[13px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** Collects the account, contact and deal fields, then creates one opportunity. */
export function NewOpportunityDialog({
  open,
  people,
  companies,
  onClose,
  onCreated,
}: NewOpportunityDialogProps) {
  const [personId, setPersonId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [source, setSource] = useState("");
  const [proofHook, setProofHook] = useState("");
  const [value, setValue] = useState("");

  const create = useCrmMutation<OpportunityCreate, OpportunityDto>({
    mutationFn: (input) => crmClient.create("opportunities", input),
    onSuccess: (opportunity) => {
      onCreated?.(opportunity);
      onClose();
    },
    successToast: () => "Opportunity created",
  });

  const reset = create.reset;
  useEffect(() => {
    if (!open) return;
    setPersonId("");
    setCompanyId("");
    setSource("");
    setProofHook("");
    setValue("");
    reset();
  }, [open, reset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !create.pending) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, create.pending, onClose]);

  if (!open) return null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.pending) return;
    void create.mutate({
      person_id: personId === "" ? null : personId,
      company_id: companyId === "" ? null : companyId,
      source: source.trim(),
      proof_hook: proofHook.trim(),
      value: value.trim(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 min-[700px]:p-8"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !create.pending) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-opportunity-title"
        aria-busy={create.pending || undefined}
        className="w-full max-w-[520px] rounded-2xl border border-hairline/50 bg-panel shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2
              id="new-opportunity-title"
              className="text-[18px] font-semibold tracking-[-0.01em] text-ink"
            >
              New opportunity
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-tertiary">
              Link an account and a contact, then describe the deal.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new opportunity"
            className="ui-button ui-button-sm"
            disabled={create.pending}
          >
            <X size={14} aria-hidden="true" />
            Close
          </button>
        </header>

        <form onSubmit={submit} className="space-y-3 px-5 py-4">
          <div className="grid gap-3 min-[520px]:grid-cols-2">
            <label className="block">
              <span className="text-[13px] font-medium text-ink">Person</span>
              <select
                value={personId}
                onChange={(event) => setPersonId(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">No contact</option>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.full_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[13px] font-medium text-ink">Company</span>
              <select
                value={companyId}
                onChange={(event) => setCompanyId(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">Unassigned</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-[13px] font-medium text-ink">Why now</span>
            <textarea
              value={proofHook}
              onChange={(event) => setProofHook(event.target.value)}
              rows={3}
              placeholder="The buying signal or reason to reach out right now."
              className={FIELD_CLASS}
            />
          </label>
          <details className="rounded-lg border border-hairline bg-inset/60 px-3 py-2">
            <summary className="cursor-pointer select-none text-[12px] font-medium text-ink-secondary hover:text-ink">
              Optional fields (source, value)
            </summary>
            <div className="mt-2.5 grid gap-3 min-[520px]:grid-cols-2">
              <label className="block">
                <span className="text-[12px] font-medium text-ink">Source</span>
                <input
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  placeholder="research, referral, event…"
                  className={FIELD_CLASS}
                />
              </label>
              <label className="block">
                <span className="text-[12px] font-medium text-ink">Value</span>
                <input
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  inputMode="decimal"
                  placeholder="18000"
                  className={FIELD_CLASS}
                />
              </label>
            </div>
          </details>

          <MutationNotice toast={create.toast} />

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled={create.pending}
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="ui-button ui-button-sm" disabled={create.pending}>
              {create.pending ? "Creating…" : "Create opportunity"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
