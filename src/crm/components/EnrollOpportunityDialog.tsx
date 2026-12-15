import { useEffect, useMemo, useState, type FormEvent } from "react";

import { UserPlus, X } from "lucide-react";

import { crmClient, type CrmCampaignEnrollment } from "../api/client";
import { useCrmMutation } from "../hooks/useCrmMutation";
import type { CampaignDto, CompanyDto, OpportunityDto } from "../types";
import { MutationNotice } from "./MutationNotice";

export interface EnrollOpportunityDialogProps {
  campaign: CampaignDto | null;
  opportunities: readonly OpportunityDto[];
  companies: readonly CompanyDto[];
  onClose: () => void;
  onEnrolled: (enrollment: CrmCampaignEnrollment) => void;
}

const FIELD_CLASS =
  "mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-1.5 text-[13px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** Picks one opportunity and starts its walk through a campaign's sequence. */
export function EnrollOpportunityDialog({
  campaign,
  opportunities,
  companies,
  onClose,
  onEnrolled,
}: EnrollOpportunityDialogProps) {
  const [opportunityId, setOpportunityId] = useState("");

  const companyById = useMemo(
    () => new Map(companies.map((company) => [company.id, company])),
    [companies],
  );

  const enroll = useCrmMutation<
    { campaignId: string; opportunityId: string },
    CrmCampaignEnrollment
  >({
    mutationFn: ({ campaignId, opportunityId }) =>
      crmClient.campaigns.enroll(campaignId, opportunityId),
    onSuccess: (enrollment) => {
      onEnrolled(enrollment);
      onClose();
    },
    successToast: (enrollment) => `Enrolled ${enrollment.opportunity_id}`,
  });

  const reset = enroll.reset;
  useEffect(() => {
    if (campaign === null) return;
    setOpportunityId("");
    reset();
  }, [campaign, reset]);

  useEffect(() => {
    if (campaign === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !enroll.pending) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [campaign, enroll.pending, onClose]);

  if (campaign === null) return null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (enroll.pending || opportunityId === "") return;
    void enroll.mutate({ campaignId: campaign.id, opportunityId });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 min-[700px]:p-8"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !enroll.pending) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="enroll-opportunity-title"
        aria-busy={enroll.pending || undefined}
        className="w-full max-w-[480px] rounded-2xl border border-hairline/50 bg-panel shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2
              id="enroll-opportunity-title"
              className="text-[18px] font-semibold tracking-[-0.01em] text-ink"
            >
              Enroll opportunity
            </h2>
            <p className="mt-0.5 truncate text-[12px] text-ink-tertiary">
              {campaign.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close enroll opportunity"
            className="ui-button ui-button-sm"
            disabled={enroll.pending}
          >
            <X size={14} aria-hidden="true" />
            Close
          </button>
        </header>

        <form onSubmit={submit} className="space-y-3 px-5 py-4">
          <label className="block">
            <span className="text-[13px] font-medium text-ink">Opportunity</span>
            <select
              aria-label="Opportunity"
              value={opportunityId}
              onChange={(event) => setOpportunityId(event.target.value)}
              className={FIELD_CLASS}
            >
              <option value="">Pick an opportunity</option>
              {opportunities.map((opportunity) => (
                <option key={opportunity.id} value={opportunity.id}>
                  {opportunity.company_id
                    ? (companyById.get(opportunity.company_id)?.name ?? "Unassigned")
                    : "Unassigned"}{" "}
                  · {opportunity.stage} · {opportunity.source}
                </option>
              ))}
            </select>
          </label>

          <MutationNotice toast={enroll.toast} />

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled={enroll.pending}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="ui-button ui-button-sm"
              disabled={enroll.pending || opportunityId === ""}
            >
              <UserPlus size={14} aria-hidden="true" />
              {enroll.pending ? "Enrolling…" : "Enroll"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
