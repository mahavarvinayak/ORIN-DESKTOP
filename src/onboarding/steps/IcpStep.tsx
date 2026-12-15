import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/Select";
import {
  COMPANY_SIZES, GEOGRAPHIES, ICP_FIELDS, ICP_INDUSTRIES, ICP_ROLES, ICP_TRIGGERS,
  isEmptyIcpProfile, isIcpValid, parseCompanySize, validateIcp, type IcpField, type IcpProfile,
} from "../icp-types";
import { fetchIcp, saveIcp } from "../icp-api";
import {
  CHIP_CLASS, CHIP_OFF, CHIP_ON, FIELD_CLASS, PRIMARY_BUTTON, QUIET_BUTTON,
  FieldError, Spinner, StepActions, StepHeading, StepStatus,
} from "./step-ui";
import { cn } from "@/lib/cn";

export interface IcpStepProps {
  profile: IcpProfile;
  onChange: (profile: IcpProfile) => void;
  onNext: () => void;
  onSkip: () => void;
  onBack?: () => void;
}

function ChipGroup({ label, options, selected, onToggle, error, errorId }: {
  label: string;
  options: readonly string[];
  selected: string[];
  onToggle: (value: string) => void;
  error?: string;
  errorId: string;
}) {
  return (
    <fieldset className="mt-5" aria-describedby={error ? errorId : undefined}>
      <legend className="text-[13px] font-medium text-ink">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((option) => {
          const on = selected.includes(option);
          return (
            <button key={option} type="button" aria-pressed={on} onClick={() => onToggle(option)} className={cn(CHIP_CLASS, on ? CHIP_ON : CHIP_OFF)}>
              {option}
            </button>
          );
        })}
      </div>
      {error ? <p id={errorId} role="alert" className="mt-1.5 text-[12px] leading-4 text-danger">{error}</p> : null}
    </fieldset>
  );
}

export function IcpStep({ profile, onChange, onNext, onSkip, onBack }: IcpStepProps) {
  const [touched, setTouched] = useState<Partial<Record<IcpField, boolean>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const errors = validateIcp(profile);
  const shown = (field: IcpField) => (touched[field] ? errors[field] : undefined);
  const patch = (part: Partial<IcpProfile>) => onChange({ ...profile, ...part });
  const touch = (field: IcpField) => setTouched((current) => ({ ...current, [field]: true }));
  const toggle = (field: "roles" | "industries" | "triggers" | "geography", value: string) => {
    touch(field);
    const list = profile[field];
    patch({ [field]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value] });
  };

  useEffect(() => {
    let active = true;
    void fetchIcp().then((result) => {
      if (!active) return;
      setLoading(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.profile && isEmptyIcpProfile(profileRef.current)) onChangeRef.current(result.profile);
    });
    return () => { active = false; };
  }, []);

  const submit = async () => {
    if (saving) return;
    if (!isIcpValid(profile)) {
      const all: Partial<Record<IcpField, boolean>> = {};
      for (const field of ICP_FIELDS) all[field] = true;
      setTouched(all);
      return;
    }
    setError(null);
    setSaving(true);
    const result = await saveIcp(profile);
    setSaving(false);
    if (result.ok) {
      onNext();
      return;
    }
    setError(result.error);
  };

  return (
    <section aria-labelledby="orin-step-icp-title" aria-busy={saving || loading}>
      <StepHeading
        id="orin-step-icp-title"
        title="Who do you sell to?"
        body="A few details about your ideal customer keep ORIN's suggestions pointed at the right people."
      />
      {loading ? <StepStatus>Loading your saved profile…</StepStatus> : null}
      <ChipGroup label="Roles" options={ICP_ROLES} selected={profile.roles} onToggle={(value) => toggle("roles", value)} error={shown("roles")} errorId="orin-icp-roles-error" />
      <ChipGroup label="Industries" options={ICP_INDUSTRIES} selected={profile.industries} onToggle={(value) => toggle("industries", value)} error={shown("industries")} errorId="orin-icp-industries-error" />

      <div className="mt-5">
        <label htmlFor="orin-icp-company-size" className="text-[13px] font-medium text-ink">Company size</label>
        <Select
          id="orin-icp-company-size"
          value={profile.companySize}
          aria-invalid={Boolean(shown("companySize")) || undefined}
          aria-describedby="orin-icp-company-size-error"
          onBlur={() => touch("companySize")}
          onChange={(event) => {
            touch("companySize");
            patch({ companySize: parseCompanySize(event.target.value) });
          }}
        >
          <option value="">Choose a size</option>
          {COMPANY_SIZES.map((size) => <option key={size.value} value={size.value}>{size.label}</option>)}
        </Select>
        <FieldError id="orin-icp-company-size-error" message={shown("companySize")} />
      </div>

      <ChipGroup label="Countries" options={GEOGRAPHIES} selected={profile.geography} onToggle={(value) => toggle("geography", value)} errorId="orin-icp-geography-error" />

      <div className="mt-5">
        <label htmlFor="orin-icp-offer" className="text-[13px] font-medium text-ink">What you sell</label>
        <textarea
          id="orin-icp-offer"
          value={profile.offer}
          rows={2}
          placeholder="e.g. A local-first CRM for small sales teams"
          aria-invalid={Boolean(shown("offer")) || undefined}
          aria-describedby="orin-icp-offer-error"
          onChange={(event) => patch({ offer: event.target.value })}
          onBlur={() => touch("offer")}
          className={FIELD_CLASS}
        />
        <FieldError id="orin-icp-offer-error" message={shown("offer")} />
      </div>

      <div className="mt-5">
        <label htmlFor="orin-icp-value-prop" className="text-[13px] font-medium text-ink">Why customers pick it</label>
        <textarea
          id="orin-icp-value-prop"
          value={profile.valueProp}
          rows={2}
          placeholder="e.g. Their data stays on their own computer"
          aria-invalid={Boolean(shown("valueProp")) || undefined}
          aria-describedby="orin-icp-value-prop-error"
          onChange={(event) => patch({ valueProp: event.target.value })}
          onBlur={() => touch("valueProp")}
          className={FIELD_CLASS}
        />
        <FieldError id="orin-icp-value-prop-error" message={shown("valueProp")} />
      </div>

      <ChipGroup label="Buying triggers" options={ICP_TRIGGERS} selected={profile.triggers} onToggle={(value) => toggle("triggers", value)} errorId="orin-icp-triggers-error" />

      <div className="mt-5">
        <label htmlFor="orin-icp-notes" className="text-[13px] font-medium text-ink">Anything else</label>
        <textarea
          id="orin-icp-notes"
          value={profile.notes}
          rows={2}
          placeholder="Optional"
          onChange={(event) => patch({ notes: event.target.value })}
          className={FIELD_CLASS}
        />
      </div>

      {error ? <p role="alert" className="mt-5 text-[13px] leading-[18px] text-danger">{error}</p> : null}

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack} disabled={saving || loading}>Back</button> : null}
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={() => { void submit(); }}
          disabled={!isIcpValid(profile) || saving || loading}
          aria-busy={saving}
        >
          {saving ? <span className="flex items-center gap-2"><Spinner />Saving…</span> : "Continue"}
        </button>
        <button type="button" className={QUIET_BUTTON} onClick={onSkip} disabled={saving || loading}>Skip</button>
      </StepActions>
    </section>
  );
}
