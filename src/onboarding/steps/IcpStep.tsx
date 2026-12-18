import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Select } from "@/components/Select";
import {
  COMPANY_SIZES, GEOGRAPHIES, ICP_FIELDS, ICP_INDUSTRIES, ICP_MAX_EXCLUSIONS, ICP_ROLES, ICP_TRIGGERS,
  isEmptyIcpProfile, isIcpValid, parseCompanySize, validateIcp, type IcpErrors, type IcpField, type IcpProfile,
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

export interface IcpFormFieldsProps {
  profile: IcpProfile;
  onChange: (profile: IcpProfile) => void;
  errors: IcpErrors;
  touched: Partial<Record<IcpField, boolean>>;
  onTouch: (field: IcpField) => void;
  idPrefix?: string;
  compact?: boolean;
}

function mergeUniqueTags(existing: string[], raw: string, max?: number): string[] {
  const seen = new Set(existing.map((item) => item.trim().toLowerCase()));
  const next = [...existing];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    if (max !== undefined && next.length >= max) break;
    seen.add(key);
    next.push(trimmed);
  }
  return next;
}

function ChipGroup({ label, options, selected, onToggle, error, errorId, className = "mt-5" }: {
  label: string;
  options: readonly string[];
  selected: string[];
  onToggle: (value: string) => void;
  error?: string;
  errorId: string;
  className?: string;
}) {
  return (
    <fieldset className={className} aria-describedby={error ? errorId : undefined}>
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

export function IcpFormFields({ profile, onChange, errors, touched, onTouch, idPrefix = "orin-icp", compact = false }: IcpFormFieldsProps) {
  const [countryDraft, setCountryDraft] = useState("");
  const [exclusionDraft, setExclusionDraft] = useState("");
  const shown = (field: IcpField) => (touched[field] ? errors[field] : undefined);
  const patch = (part: Partial<IcpProfile>) => onChange({ ...profile, ...part });
  const toggle = (field: "roles" | "industries" | "triggers" | "geography", value: string) => {
    onTouch(field);
    const list = profile[field];
    patch({ [field]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value] });
  };
  const customCountries = profile.geography.filter((item) => !(GEOGRAPHIES as readonly string[]).includes(item));
  const geographyOptions = [...GEOGRAPHIES, ...customCountries];
  const gap = compact ? "mt-4" : "mt-5";

  const addCountries = () => {
    const next = mergeUniqueTags(profile.geography, countryDraft);
    setCountryDraft("");
    onTouch("geography");
    if (next.length !== profile.geography.length) patch({ geography: next });
  };

  const addExclusions = () => {
    const next = mergeUniqueTags(profile.exclusions, exclusionDraft, ICP_MAX_EXCLUSIONS);
    setExclusionDraft("");
    onTouch("exclusions");
    if (next.length !== profile.exclusions.length) patch({ exclusions: next });
  };

  const removeExclusion = (value: string) => {
    onTouch("exclusions");
    patch({ exclusions: profile.exclusions.filter((item) => item !== value) });
  };

  return (
    <>
      <ChipGroup label="Roles" options={ICP_ROLES} selected={profile.roles} onToggle={(value) => toggle("roles", value)} error={shown("roles")} errorId={`${idPrefix}-roles-error`} className={compact ? "mt-0" : "mt-5"} />
      <ChipGroup label="Industries" options={ICP_INDUSTRIES} selected={profile.industries} onToggle={(value) => toggle("industries", value)} error={shown("industries")} errorId={`${idPrefix}-industries-error`} className={gap} />

      <div className={gap}>
        <label htmlFor={`${idPrefix}-company-size`} className="block text-[13px] font-medium text-ink">Company size</label>
        <div className="mt-2">
          <Select
            id={`${idPrefix}-company-size`}
            value={profile.companySize}
            aria-invalid={Boolean(shown("companySize")) || undefined}
            aria-describedby={`${idPrefix}-company-size-error`}
            onBlur={() => onTouch("companySize")}
            onChange={(event) => {
              onTouch("companySize");
              patch({ companySize: parseCompanySize(event.target.value) });
            }}
          >
            <option value="">Choose a size</option>
            {COMPANY_SIZES.map((size) => <option key={size.value} value={size.value}>{size.label}</option>)}
          </Select>
        </div>
        <FieldError id={`${idPrefix}-company-size-error`} message={shown("companySize")} />
      </div>

      <div className={gap}>
        <ChipGroup label="Countries & regions" options={geographyOptions} selected={profile.geography} onToggle={(value) => toggle("geography", value)} error={shown("geography")} errorId={`${idPrefix}-geography-error`} className="mt-0" />
        <div className="mt-2 flex items-center gap-2">
          <input
            id={`${idPrefix}-custom-country`}
            type="text"
            value={countryDraft}
            placeholder="Add another country or region (e.g. UAE, Singapore)"
            aria-label="Add another country or region"
            onChange={(event) => setCountryDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addCountries();
              }
            }}
            className="min-w-0 flex-1 rounded-lg border border-hairline bg-panel px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
          />
          <button type="button" onClick={addCountries} disabled={!countryDraft.trim()} className="ui-button ui-button-sm shrink-0 disabled:opacity-50">
            <Plus size={13} aria-hidden="true" />
            Add
          </button>
        </div>
      </div>

      <div className={gap}>
        <label htmlFor={`${idPrefix}-offer`} className="block text-[13px] font-medium text-ink">What you sell</label>
        <textarea
          id={`${idPrefix}-offer`}
          value={profile.offer}
          rows={2}
          placeholder="e.g. A local-first CRM for small sales teams"
          aria-invalid={Boolean(shown("offer")) || undefined}
          aria-describedby={`${idPrefix}-offer-error`}
          onChange={(event) => patch({ offer: event.target.value })}
          onBlur={() => onTouch("offer")}
          className={FIELD_CLASS}
        />
        <FieldError id={`${idPrefix}-offer-error`} message={shown("offer")} />
      </div>

      <div className={gap}>
        <label htmlFor={`${idPrefix}-value-prop`} className="block text-[13px] font-medium text-ink">Why customers pick it</label>
        <textarea
          id={`${idPrefix}-value-prop`}
          value={profile.valueProp}
          rows={2}
          placeholder="e.g. Their data stays on their own computer"
          aria-invalid={Boolean(shown("valueProp")) || undefined}
          aria-describedby={`${idPrefix}-value-prop-error`}
          onChange={(event) => patch({ valueProp: event.target.value })}
          onBlur={() => onTouch("valueProp")}
          className={FIELD_CLASS}
        />
        <FieldError id={`${idPrefix}-value-prop-error`} message={shown("valueProp")} />
      </div>

      <ChipGroup label="Buying triggers" options={ICP_TRIGGERS} selected={profile.triggers} onToggle={(value) => toggle("triggers", value)} error={shown("triggers")} errorId={`${idPrefix}-triggers-error`} className={gap} />

      <fieldset className={gap} aria-describedby={shown("exclusions") ? `${idPrefix}-exclusions-error` : undefined}>
        <legend className="text-[13px] font-medium text-ink">Exclusions (optional)</legend>
        <p className="mt-1 text-[12px] text-ink-secondary">Industries, roles, or keywords to skip — matching leads score 0.</p>
        {profile.exclusions.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {profile.exclusions.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => removeExclusion(item)}
                aria-label={`Remove exclusion ${item}`}
                className={cn(CHIP_CLASS, CHIP_ON, "inline-flex items-center gap-1")}
              >
                <span>{item}</span>
                <X size={12} aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : null}
        <div className="mt-2 flex items-center gap-2">
          <input
            id={`${idPrefix}-exclusions`}
            type="text"
            value={exclusionDraft}
            placeholder="e.g. staffing agency, students, crypto"
            aria-label="Add exclusions"
            disabled={profile.exclusions.length >= ICP_MAX_EXCLUSIONS}
            onChange={(event) => setExclusionDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addExclusions();
              }
            }}
            className="min-w-0 flex-1 rounded-lg border border-hairline bg-panel px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:opacity-50"
          />
          <button
            type="button"
            onClick={addExclusions}
            disabled={!exclusionDraft.trim() || profile.exclusions.length >= ICP_MAX_EXCLUSIONS}
            className="ui-button ui-button-sm shrink-0 disabled:opacity-50"
          >
            <Plus size={13} aria-hidden="true" />
            Add
          </button>
        </div>
        <FieldError id={`${idPrefix}-exclusions-error`} message={shown("exclusions")} />
      </fieldset>

      <div className={gap}>
        <label htmlFor={`${idPrefix}-notes`} className="block text-[13px] font-medium text-ink">Anything else</label>
        <textarea
          id={`${idPrefix}-notes`}
          value={profile.notes}
          rows={2}
          placeholder="Optional notes, deal breakers, or target context"
          onChange={(event) => patch({ notes: event.target.value })}
          className={FIELD_CLASS}
        />
      </div>
    </>
  );
}

export function IcpStep({ profile, onChange, onNext, onSkip, onBack }: IcpStepProps) {
  const [touched, setTouched] = useState<Partial<Record<IcpField, boolean>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const errors = validateIcp(profile);
  const touch = (field: IcpField) => setTouched((current) => ({ ...current, [field]: true }));

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void fetchIcp()
      .then((result) => {
        if (!active) return;
        setLoading(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        if (result.profile && isEmptyIcpProfile(profileRef.current)) onChangeRef.current(result.profile);
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
        setError("Couldn't load your saved profile.");
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, []);

  const submit = async () => {
    if (saving) return;
    if (!isIcpValid(profile)) {
      const all: Partial<Record<IcpField, boolean>> = {};
      for (const field of ICP_FIELDS) all[field] = true;
      setTouched(all);
      setError("Please finish the highlighted fields before continuing.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const result = await saveIcp(profile);
      if (!mountedRef.current) return;
      if (result.ok) {
        onNext();
        return;
      }
      setError(result.error);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Couldn't save your ideal customer profile.");
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  return (
    <section aria-labelledby="orin-step-icp-title" aria-busy={saving || loading}>
      <StepHeading
        id="orin-step-icp-title"
        title="Who do you sell to?"
        body="A few details about your ideal customer keep ORIN's suggestions pointed at the right people."
      />
      {loading ? <StepStatus>Loading your saved profile…</StepStatus> : null}
      <IcpFormFields profile={profile} onChange={onChange} errors={errors} touched={touched} onTouch={touch} />
      {error ? <p role="alert" className="mt-5 text-[13px] leading-[18px] text-danger">{error}</p> : null}
      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack} disabled={saving || loading}>Back</button> : null}
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={() => { void submit(); }}
          disabled={saving || loading}
          aria-busy={saving}
        >
          {saving ? <span className="flex items-center gap-2"><Spinner />Saving…</span> : "Continue"}
        </button>
        <button type="button" className={QUIET_BUTTON} onClick={onSkip} disabled={saving || loading}>Skip</button>
      </StepActions>
    </section>
  );
}
