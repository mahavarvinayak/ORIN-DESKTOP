import { useCallback, useEffect, useState } from "react";

import { AlertTriangle, Clock, Gauge, Save, Timer } from "lucide-react";

import { crmApiError, crmClient, isAbortError } from "../api/client";
import { ErrorState } from "../components/ErrorState";
import { LinkedInGuardCard } from "../components/LinkedInGuardCard";
import { LoadingBlock } from "../components/LoadingBlock";
import { PageHeader } from "../components/PageHeader";
import { SURFACE } from "../lib/ui";
import type { SettingDto } from "../types";

export const SEND_SETTING_KEYS = {
  dailyCap: "crm.send.daily_cap",
  dripMin: "crm.send.drip_min",
  dripMax: "crm.send.drip_max",
  workdayStart: "crm.send.workday_start",
  workdayEnd: "crm.send.workday_end",
  workdayDays: "crm.send.workday_days",
  timezone: "crm.send.timezone",
} as const;

type SendField = keyof typeof SEND_SETTING_KEYS;
type SendValues = Record<SendField, string>;
type SendErrors = Partial<Record<SendField, string>>;

interface SendForm {
  dailyCap: string;
  dripMin: string;
  dripMax: string;
  workdayStart: string;
  workdayEnd: string;
  workdayDays: readonly number[];
  timezone: string;
}

type LoadState = "loading" | "ready" | "error";
type SaveState = "idle" | "saving" | "saved" | "error";

const ALL_DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

export const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

const EMPTY_FORM: SendForm = {
  dailyCap: "0",
  dripMin: "0",
  dripMax: "0",
  workdayStart: "",
  workdayEnd: "",
  workdayDays: ALL_DAYS,
  timezone: "UTC",
};

const FIELD_ORDER: readonly SendField[] = [
  "dailyCap",
  "dripMin",
  "dripMax",
  "workdayStart",
  "workdayEnd",
  "workdayDays",
  "timezone",
];

function settingOf(rows: readonly SettingDto[], key: string): string | null {
  return rows.find((row) => row.key === key)?.value ?? null;
}

function parseDays(value: string | null): readonly number[] {
  if (value === null || value.trim() === "") return ALL_DAYS;
  const text = value.trim();
  let tokens: readonly string[];
  if (text.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return ALL_DAYS;
    }
    if (!Array.isArray(parsed)) return ALL_DAYS;
    tokens = parsed.map((entry) => String(entry));
  } else {
    tokens = text.split(",").map((entry) => entry.trim());
  }
  const days = new Set<number>();
  for (const token of tokens) {
    if (token === "") continue;
    const numeric = Number(token);
    if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 6) {
      days.add(numeric);
      continue;
    }
    const byName = DAY_LABELS.findIndex(
      (label) => label.toLowerCase() === token.slice(0, 3).toLowerCase(),
    );
    if (byName >= 0) days.add(byName);
  }
  return days.size === 0 ? ALL_DAYS : [...days].sort((left, right) => left - right);
}

function formFromSettings(rows: readonly SettingDto[]): SendForm {
  const dripMin = settingOf(rows, SEND_SETTING_KEYS.dripMin) ?? EMPTY_FORM.dripMin;
  return {
    dailyCap: settingOf(rows, SEND_SETTING_KEYS.dailyCap) ?? EMPTY_FORM.dailyCap,
    dripMin,
    dripMax: settingOf(rows, SEND_SETTING_KEYS.dripMax) ?? dripMin,
    workdayStart: settingOf(rows, SEND_SETTING_KEYS.workdayStart) ?? "",
    workdayEnd: settingOf(rows, SEND_SETTING_KEYS.workdayEnd) ?? "",
    workdayDays: parseDays(settingOf(rows, SEND_SETTING_KEYS.workdayDays)),
    timezone: settingOf(rows, SEND_SETTING_KEYS.timezone) ?? EMPTY_FORM.timezone,
  };
}

function valuesOf(form: SendForm): SendValues {
  return {
    dailyCap: form.dailyCap.trim(),
    dripMin: form.dripMin.trim(),
    dripMax: form.dripMax.trim(),
    workdayStart: form.workdayStart.trim(),
    workdayEnd: form.workdayEnd.trim(),
    workdayDays: JSON.stringify([...form.workdayDays].sort((left, right) => left - right)),
    timezone: form.timezone.trim(),
  };
}

function parseCount(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function validTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function validate(form: SendForm): { errors: SendErrors; values: SendValues | null } {
  const errors: SendErrors = {};
  const dailyCap = parseCount(form.dailyCap);
  const dripMin = parseCount(form.dripMin);
  const dripMax = parseCount(form.dripMax);

  if (dailyCap === null) errors.dailyCap = "Use a whole number; 0 means no daily cap.";
  if (dripMin === null) errors.dripMin = "Use a whole number of minutes.";
  if (dripMax === null) errors.dripMax = "Use a whole number of minutes.";
  if (dripMin !== null && dripMax !== null && dripMax < dripMin) {
    errors.dripMax = "The maximum cannot be below the minimum.";
  }

  const start = form.workdayStart.trim();
  const end = form.workdayEnd.trim();
  if (start !== "" && !CLOCK.test(start)) errors.workdayStart = "Use a 24-hour time like 09:00.";
  if (end !== "" && !CLOCK.test(end)) errors.workdayEnd = "Use a 24-hour time like 17:00.";
  if ((start === "") !== (end === "")) {
    if (start === "") errors.workdayStart = "Set a start time to use the workday window.";
    else errors.workdayEnd = "Set an end time to use the workday window.";
  }
  if (start !== "" && start === end) {
    errors.workdayEnd = "The end must differ from the start.";
  }
  if ((start !== "" || end !== "") && form.workdayDays.length === 0) {
    errors.workdayDays = "Pick at least one workday for the window.";
  }

  const timezone = form.timezone.trim();
  if (timezone === "") errors.timezone = "Enter a timezone, for example UTC.";
  else if (!validTimeZone(timezone)) errors.timezone = "That is not a known timezone.";

  if (Object.keys(errors).length > 0) return { errors, values: null };
  if (dailyCap === null || dripMin === null || dripMax === null) {
    return { errors, values: null };
  }
  return {
    errors,
    values: {
      dailyCap: String(dailyCap),
      dripMin: String(dripMin),
      dripMax: String(dripMax),
      workdayStart: start,
      workdayEnd: end,
      workdayDays: JSON.stringify([...form.workdayDays].sort((left, right) => left - right)),
      timezone,
    },
  };
}

function fieldErrorId(field: SendField): string {
  return `send-${field}-error`;
}

interface NumberFieldProps {
  field: SendField;
  label: string;
  hint: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

function NumberField({ field, label, hint, value, error, onChange }: NumberFieldProps) {
  const id = `send-${field}`;
  return (
    <label htmlFor={id} className="flex flex-col gap-1">
      <span className="text-[12px] font-medium text-ink">{label}</span>
      <input
        id={id}
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        value={value}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : fieldErrorId(field)}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full rounded-lg border border-hairline bg-inset px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      />
      <span className="text-[11px] text-ink-tertiary">{hint}</span>
      {error === undefined ? null : (
        <span id={fieldErrorId(field)} className="text-[11px] text-danger">
          {error}
        </span>
      )}
    </label>
  );
}

export function CrmSettingsPage() {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<SendForm>(EMPTY_FORM);
  const [saved, setSaved] = useState<SendValues>(() => valuesOf(EMPTY_FORM));
  const [errors, setErrors] = useState<SendErrors>({});
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoadState("loading");
    setLoadError(null);
    void crmClient.settings
      .list({ signal: controller.signal })
      .then((rows) => {
        if (!active) return;
        const next = formFromSettings(rows);
        setForm(next);
        setSaved(valuesOf(next));
        setLoadState("ready");
      })
      .catch((cause: unknown) => {
        if (!active || isAbortError(cause)) return;
        setLoadError(crmApiError(cause).message);
        setLoadState("error");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [nonce]);

  const retry = useCallback(() => setNonce((value) => value + 1), []);

  const setField = <K extends keyof SendForm>(field: K, value: SendForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setSaveState("idle");
    setSaveError(null);
  };

  const toggleDay = (day: number) => {
    setForm((current) => ({
      ...current,
      workdayDays: current.workdayDays.includes(day)
        ? current.workdayDays.filter((entry) => entry !== day)
        : [...current.workdayDays, day],
    }));
    setErrors((current) => ({ ...current, workdayDays: undefined }));
    setSaveState("idle");
    setSaveError(null);
  };

  const save = async () => {
    const result = validate(form);
    setErrors(result.errors);
    if (result.values === null) {
      setSaveState("idle");
      return;
    }
    const values = result.values;
    const changes = FIELD_ORDER.filter((field) => values[field] !== saved[field]);
    if (changes.length === 0) {
      setSaveState("saved");
      setSaveError(null);
      return;
    }
    setSaveState("saving");
    setSaveError(null);
    try {
      await Promise.all(
        changes.map((field) => crmClient.settings.set(SEND_SETTING_KEYS[field], values[field])),
      );
      setSaved(values);
      setSaveState("saved");
    } catch (cause) {
      setSaveError(crmApiError(cause).message);
      setSaveState("error");
    }
  };

  const hasErrors = Object.values(errors).some((message) => message !== undefined);

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Settings"
        description="Email sending limits and LinkedIn read-only guardrails."
      />

      <div className="space-y-5 p-4 min-[1100px]:p-6">
        <LinkedInGuardCard />
        {loadState === "loading" ? (
          <LoadingBlock />
        ) : loadState === "error" ? (
          <ErrorState message={loadError ?? "The settings could not be loaded."} onRetry={retry} />
        ) : (
          <section className={`${SURFACE} max-w-[720px] p-4`} aria-labelledby="send-caps-title">
            <div className="flex items-center gap-2">
              <Gauge size={16} aria-hidden="true" className="text-ink-secondary" />
              <h2 id="send-caps-title" className="text-[15px] font-semibold text-ink">
                Email send caps
              </h2>
            </div>
            <p className="mt-1 text-[12px] text-ink-secondary">
              The scheduler reads these on every pass, so a change applies without a restart.
            </p>

            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <NumberField
                field="dailyCap"
                label="Daily cap"
                hint="Sends per local day; 0 is unlimited."
                value={form.dailyCap}
                error={errors.dailyCap}
                onChange={(value) => setField("dailyCap", value)}
              />
              <NumberField
                field="dripMin"
                label="Drip minimum"
                hint="Minutes between sends, at least."
                value={form.dripMin}
                error={errors.dripMin}
                onChange={(value) => setField("dripMin", value)}
              />
              <NumberField
                field="dripMax"
                label="Drip maximum"
                hint="Minutes between sends, at most."
                value={form.dripMax}
                error={errors.dripMax}
                onChange={(value) => setField("dripMax", value)}
              />
            </div>

            {form.dailyCap.trim() === "0" ? (
              <p className="mt-3 flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-[12px] text-warning">
                <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>
                  Daily cap is <strong>0 (unlimited)</strong>. To protect inbox deliverability, start around 20–50
                  emails/day on a warmed secondary domain rather than your primary domain.
                </span>
              </p>
            ) : (
              <p className="mt-3 text-[11.5px] text-ink-tertiary">
                Deliverability tip: keep cold email around 20–50/day per warmed inbox and avoid sending from your
                primary domain.
              </p>
            )}

            <div className="mt-5 flex items-center gap-2">
              <Clock size={16} aria-hidden="true" className="text-ink-secondary" />
              <h3 className="text-[13px] font-semibold text-ink">Workday window</h3>
            </div>
            <p className="mt-1 text-[12px] text-ink-secondary">
              Leave both times empty to send at any hour. An end before the start wraps past midnight.
            </p>

            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <label htmlFor="send-workdayStart" className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-ink">Start</span>
                <input
                  id="send-workdayStart"
                  type="time"
                  value={form.workdayStart}
                  aria-invalid={errors.workdayStart === undefined ? undefined : true}
                  aria-describedby={
                    errors.workdayStart === undefined ? undefined : fieldErrorId("workdayStart")
                  }
                  onChange={(event) => setField("workdayStart", event.target.value)}
                  className="h-8 w-full rounded-lg border border-hairline bg-inset px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                />
                {errors.workdayStart === undefined ? null : (
                  <span id={fieldErrorId("workdayStart")} className="text-[11px] text-danger">
                    {errors.workdayStart}
                  </span>
                )}
              </label>
              <label htmlFor="send-workdayEnd" className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-ink">End</span>
                <input
                  id="send-workdayEnd"
                  type="time"
                  value={form.workdayEnd}
                  aria-invalid={errors.workdayEnd === undefined ? undefined : true}
                  aria-describedby={
                    errors.workdayEnd === undefined ? undefined : fieldErrorId("workdayEnd")
                  }
                  onChange={(event) => setField("workdayEnd", event.target.value)}
                  className="h-8 w-full rounded-lg border border-hairline bg-inset px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                />
                {errors.workdayEnd === undefined ? null : (
                  <span id={fieldErrorId("workdayEnd")} className="text-[11px] text-danger">
                    {errors.workdayEnd}
                  </span>
                )}
              </label>
            </div>

            <fieldset className="mt-4">
              <legend className="text-[12px] font-medium text-ink">Workdays</legend>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {DAY_LABELS.map((label, day) => {
                  const checked = form.workdayDays.includes(day);
                  return (
                    <label
                      key={label}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[12px] ${
                        checked
                          ? "border-accent/40 bg-accent/10 text-ink"
                          : "border-hairline bg-inset text-ink-secondary"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDay(day)}
                        className="size-3.5 accent-accent"
                      />
                      {label}
                    </label>
                  );
                })}
              </div>
              {errors.workdayDays === undefined ? null : (
                <span id={fieldErrorId("workdayDays")} className="mt-1 block text-[11px] text-danger">
                  {errors.workdayDays}
                </span>
              )}
            </fieldset>

            <label htmlFor="send-timezone" className="mt-4 flex max-w-[320px] flex-col gap-1">
              <span className="text-[12px] font-medium text-ink">Timezone</span>
              <input
                id="send-timezone"
                type="text"
                value={form.timezone}
                spellCheck={false}
                placeholder="UTC"
                aria-invalid={errors.timezone === undefined ? undefined : true}
                aria-describedby={errors.timezone === undefined ? undefined : fieldErrorId("timezone")}
                onChange={(event) => setField("timezone", event.target.value)}
                className="h-8 w-full rounded-lg border border-hairline bg-inset px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              />
              <span className="text-[11px] text-ink-tertiary">
                An IANA zone, such as UTC or America/New_York.
              </span>
              {errors.timezone === undefined ? null : (
                <span id={fieldErrorId("timezone")} className="text-[11px] text-danger">
                  {errors.timezone}
                </span>
              )}
            </label>

            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-hairline pt-4">
              <button
                type="button"
                className="ui-button ui-button-sm"
                onClick={() => void save()}
                disabled={saveState === "saving"}
              >
                {saveState === "saving" ? (
                  <Timer size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                {saveState === "saving" ? "Saving…" : "Save send caps"}
              </button>

              {hasErrors ? (
                <p role="alert" className="text-[12px] text-danger">
                  Fix the highlighted fields before saving.
                </p>
              ) : saveState === "saved" ? (
                <p role="status" className="text-[12px] text-success">
                  Send caps saved.
                </p>
              ) : saveState === "error" ? (
                <p role="alert" className="text-[12px] text-danger">
                  {saveError ?? "The settings could not be saved."}
                </p>
              ) : null}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
