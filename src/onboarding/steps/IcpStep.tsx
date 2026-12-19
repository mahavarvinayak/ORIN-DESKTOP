import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Select } from "@/components/Select";
import {
  COMPANY_SIZES, GEOGRAPHIES, ICP_FIELDS, ICP_FUNDING_STAGES, ICP_INDUSTRIES, ICP_MAX_EXCLUSIONS, ICP_OUTREACH_TONES, ICP_ROLES, ICP_TRIGGERS,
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

function TagListInput({ id, label, help, placeholder, items, max, onChange }: {
  id: string;
  label: string;
  help: string;
  placeholder: string;
  items: string[];
  max: number;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const next = mergeUniqueTags(items, draft, max);
    setDraft("");
    if (next.length !== items.length) onChange(next);
  };
  return (
    <fieldset className="mt-4">
      <legend className="text-[13px] font-medium text-ink">{label}</legend>
      <p className="mt-0.5 text-[12px] text-ink-secondary">{help}</p>
      {items.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {items.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onChange(items.filter((entry) => entry !== item))}
              aria-label={`Remove ${item}`}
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
          id={id}
          type="text"
          value={draft}
          placeholder={placeholder}
          aria-label={label}
          disabled={items.length >= max}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          className="min-w-0 flex-1 rounded-lg border border-hairline bg-panel px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:opacity-50"
        />
        <button type="button" onClick={add} disabled={!draft.trim() || items.length >= max} className="ui-button ui-button-sm shrink-0 disabled:opacity-50">
          <Plus size={13} aria-hidden="true" />
          Add
        </button>
      </div>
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

      <details className={cn(gap, "rounded-xl border border-hairline bg-card/40 px-3.5 py-3")}>
        <summary className="cursor-pointer select-none text-[13px] font-medium text-ink">
          Deeper targeting &amp; outreach context <span className="font-normal text-ink-secondary">(optional — improves lead quality)</span>
        </summary>
        <div className="pb-1 pt-1">
          <TagListInput
            id={`${idPrefix}-pain-points`}
            label="Pain points you solve"
            help="Problems your ideal buyers complain about (comma-separated, up to 6)."
            placeholder="e.g. Manual lead research, low cold-email reply rates"
            items={profile.painPoints}
            max={6}
            onChange={(painPoints) => patch({ painPoints })}
          />
          <TagListInput
            id={`${idPrefix}-lookalikes`}
            label="Example / lookalike companies"
            help="Names or domains of dream customers so AI spots matching profiles (up to 8)."
            placeholder="e.g. linear.app, stripe.com"
            items={profile.lookalikes}
            max={8}
            onChange={(lookalikes) => patch({ lookalikes })}
          />
          <TagListInput
            id={`${idPrefix}-tech-stack`}
            label="Target tech stack / tools"
            help="Tools your buyers already use (up to 10)."
            placeholder="e.g. HubSpot, Shopify, AWS, Slack"
            items={profile.techStack}
            max={10}
            onChange={(techStack) => patch({ techStack })}
          />
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${idPrefix}-funding-stage`} className="block text-[13px] font-medium text-ink">Company stage</label>
              <div className="mt-1.5">
                <Select
                  id={`${idPrefix}-funding-stage`}
                  value={profile.fundingStage}
                  onChange={(event) => patch({ fundingStage: event.target.value })}
                >
                  <option value="">Any stage</option>
                  {ICP_FUNDING_STAGES.map((stage) => <option key={stage} value={stage}>{stage}</option>)}
                </Select>
              </div>
            </div>
            <div>
              <label htmlFor={`${idPrefix}-outreach-tone`} className="block text-[13px] font-medium text-ink">Outreach tone</label>
              <div className="mt-1.5">
                <Select
                  id={`${idPrefix}-outreach-tone`}
                  value={profile.outreachTone}
                  onChange={(event) => patch({ outreachTone: event.target.value })}
                >
                  <option value="">Default (concise)</option>
                  {ICP_OUTREACH_TONES.map((tone) => <option key={tone} value={tone}>{tone}</option>)}
                </Select>
              </div>
            </div>
          </div>
          <div className="mt-4">
            <label htmlFor={`${idPrefix}-proof-points`} className="block text-[13px] font-medium text-ink">Proof points / case studies</label>
            <textarea
              id={`${idPrefix}-proof-points`}
              value={profile.proofPoints}
              rows={2}
              maxLength={500}
              placeholder="e.g. Helped 12 B2B agencies add 25+ qualified demos/month without hiring SDRs"
              onChange={(event) => patch({ proofPoints: event.target.value })}
              className={FIELD_CLASS}
            />
          </div>
          <div className="mt-4">
            <label htmlFor={`${idPrefix}-cta`} className="block text-[13px] font-medium text-ink">Preferred CTA / booking link</label>
            <input
              id={`${idPrefix}-cta`}
              type="text"
              value={profile.cta}
              maxLength={240}
              placeholder="e.g. Worth a quick 10-min chat? or https://cal.com/you/intro"
              onChange={(event) => patch({ cta: event.target.value })}
              className="mt-1.5 w-full rounded-lg border border-hairline bg-panel px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
            />
          </div>
        </div>
      </details>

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
