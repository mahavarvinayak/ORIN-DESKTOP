import { useEffect, useState, type MouseEvent } from "react";

import { Check, Copy, ExternalLink, Globe, MessageSquarePlus, Save } from "lucide-react";

import { LinkedInLogo } from "@/components/BrandLogos";
import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";

import { crmApiError, crmClient } from "../api/client";
import { formatRelativeTime } from "../lib/format";
import { displayHost, normalizeExternalUrl } from "../lib/links";
import { FOCUS_RING, MOTION_HOVER } from "../lib/ui";
import type { CompanyDto, PersonDto } from "../types";

export interface ExternalLinkPillProps {
  url: string | null | undefined;
  label?: string;
  variant?: "linkedin" | "website";
  className?: string;
}

/** Compact clickable external link pill that never triggers a parent table row click. */
export function ExternalLinkPill({
  url,
  label,
  variant = "website",
  className,
}: ExternalLinkPillProps) {
  const href = normalizeExternalUrl(url);
  if (!href) return null;
  const text = label ?? (variant === "linkedin" ? "LinkedIn" : displayHost(url));

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void openExternalLink(href);
  };

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
      onClick={onClick}
      className={cn(
        "inline-flex max-w-[180px] items-center gap-1 rounded-md border border-hairline bg-inset px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary hover:border-ink/20 hover:text-ink",
        MOTION_HOVER,
        FOCUS_RING,
        className,
      )}
    >
      {variant === "linkedin" ? (
        <LinkedInLogo size={11} />
      ) : (
        <Globe size={11} aria-hidden="true" className="shrink-0" />
      )}
      <span className="truncate">{text}</span>
      <ExternalLink size={10} aria-hidden="true" className="shrink-0 opacity-65" />
    </a>
  );
}

async function recordLinkedInOpen(
  person: PersonDto,
  copiedNote: boolean,
  onUpdated?: (updated: PersonDto) => void,
): Promise<void> {
  const openedAt = new Date().toISOString();
  try {
    const updated = await crmClient.update("people", person.id, { linkedin_opened_at: openedAt });
    onUpdated?.(updated);
  } catch {
    onUpdated?.({ ...person, linkedin_opened_at: openedAt });
  }
  try {
    await crmClient.create("activities", {
      entity_type: "person",
      entity_id: person.id,
      type: "linkedin_opened",
      detail: JSON.stringify({ copied_note: copiedNote }),
    });
  } catch {
    // Logging an activity must never block opening the profile.
  }
}

export interface CopyAndOpenButtonProps {
  person: PersonDto;
  noteOverride?: string;
  compact?: boolean;
  onUpdated?: (updated: PersonDto) => void;
  /** When set and the person has no connection note yet, opens the note drawer instead of jumping straight to LinkedIn. */
  onDraftNote?: () => void;
}

/** Copies the person's connection note (if any), marks opened_at, logs activity, and opens LinkedIn. */
export function CopyAndOpenButton({
  person,
  noteOverride,
  compact = false,
  onUpdated,
  onDraftNote,
}: CopyAndOpenButtonProps) {
  const [done, setDone] = useState<string | null>(null);
  const href = normalizeExternalUrl(person.linkedin_url);
  const note = (noteOverride ?? person.connection_note ?? "").trim();

  if (!href && !note) return null;

  const needsDraft = !note && Boolean(onDraftNote);

  const handleClick = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (needsDraft && onDraftNote) {
      onDraftNote();
      return;
    }
    let copied = false;
    if (note.length > 0) {
      try {
        await copyText(note);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (href) {
      void openExternalLink(href);
      void recordLinkedInOpen(person, copied, onUpdated);
      setDone(copied ? "Copied & opened" : "Opened");
    } else if (copied) {
      setDone("Copied");
    }
    window.setTimeout(() => setDone(null), 2200);
  };

  const idleLabel = needsDraft
    ? compact
      ? "Add note"
      : "Write note"
    : href
      ? compact
        ? note
          ? "Copy & Open"
          : "Open"
        : note
          ? "Copy & Open LinkedIn"
          : "Open LinkedIn"
      : "Copy note";

  return (
    <button
      type="button"
      onClick={(event) => void handleClick(event)}
      title={needsDraft ? "Open LinkedIn Co-Pilot to draft a connection note" : href ? (note ? "Copy connection note and open LinkedIn profile" : "Open LinkedIn profile") : "Copy connection note"}
      className={cn(
        "ui-button ui-button-sm shrink-0",
        !compact && href ? "ui-button-primary" : "",
        compact ? "h-6 px-2 text-[11px]" : "",
      )}
    >
      {done ? (
        <Check size={compact ? 11 : 13} aria-hidden="true" />
      ) : needsDraft ? (
        <MessageSquarePlus size={compact ? 11 : 13} aria-hidden="true" />
      ) : note ? (
        <Copy size={compact ? 11 : 13} aria-hidden="true" />
      ) : (
        <ExternalLink size={compact ? 11 : 13} aria-hidden="true" />
      )}
      <span>{done ?? idleLabel}</span>
    </button>
  );
}

export interface LinkedInCoPilotPanelProps {
  person: PersonDto;
  company?: CompanyDto | null;
  onPersonUpdated?: (updated: PersonDto) => void;
}

const NOTE_MAX = 300;
const NOTE_WARN = 200;

export function LinkedInCoPilotPanel({
  person,
  company,
  onPersonUpdated,
}: LinkedInCoPilotPanelProps) {
  const [note, setNote] = useState(person.connection_note ?? "");
  const [dm, setDm] = useState(person.followup_dm ?? "");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dmCopied, setDmCopied] = useState(false);

  useEffect(() => {
    setNote(person.connection_note ?? "");
    setDm(person.followup_dm ?? "");
    setSaveMsg(null);
  }, [person.id, person.connection_note, person.followup_dm]);

  const dirty = note !== (person.connection_note ?? "") || dm !== (person.followup_dm ?? "");
  const len = note.length;
  const counterTone =
    len > NOTE_MAX ? "text-danger font-medium" : len > NOTE_WARN ? "text-warning font-medium" : "text-ink-tertiary";

  const hasAnyLink = Boolean(
    normalizeExternalUrl(person.linkedin_url) ||
      normalizeExternalUrl(company?.linkedin_url) ||
      normalizeExternalUrl(company?.domain),
  );

  const saveDrafts = async () => {
    setSaving(true);
    setSaveMsg(null);
    try {
      const updated = await crmClient.update("people", person.id, {
        connection_note: note,
        followup_dm: dm,
      });
      onPersonUpdated?.(updated);
      setSaveMsg({ ok: true, text: "Saved" });
      window.setTimeout(() => setSaveMsg(null), 2000);
    } catch (cause) {
      setSaveMsg({ ok: false, text: crmApiError(cause).message });
    } finally {
      setSaving(false);
    }
  };

  const copyDm = async () => {
    const clean = dm.trim();
    if (!clean) return;
    await copyText(clean);
    setDmCopied(true);
    window.setTimeout(() => setDmCopied(false), 2000);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LinkedInLogo size={15} />
          <h3 className="text-[13px] font-semibold text-ink">LinkedIn Co-Pilot</h3>
          <span className="rounded-full border border-hairline bg-inset px-2 py-0.5 text-[10.5px] font-medium text-ink-secondary">
            Manual copy only
          </span>
        </div>
        {person.linkedin_opened_at ? (
          <span className="text-[11px] text-ink-tertiary" title={person.linkedin_opened_at}>
            Opened {formatRelativeTime(person.linkedin_opened_at)}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <ExternalLinkPill url={person.linkedin_url} label="Person profile" variant="linkedin" />
        <ExternalLinkPill url={company?.linkedin_url} label="Company page" variant="linkedin" />
        <ExternalLinkPill url={company?.domain} variant="website" />
        {!hasAnyLink ? (
          <span className="text-[12px] text-ink-tertiary">No LinkedIn or website links saved yet.</span>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`li-note-${person.id}`} className="text-[12px] font-medium text-ink">
            Connection note
          </label>
          <span className={cn("text-[11px] tabular-nums", counterTone)}>
            {len} / {NOTE_MAX}
          </span>
        </div>
        <textarea
          id={`li-note-${person.id}`}
          rows={3}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            setSaveMsg(null);
          }}
          placeholder="Short, specific note referencing why you're reaching out (aim for 200–300 chars)…"
          className="w-full rounded-lg border border-hairline bg-inset px-3 py-2 text-[13px] leading-snug text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        />
        {len > NOTE_MAX ? (
          <p className="text-[11px] text-danger">Over LinkedIn&apos;s 300-character invitation limit.</p>
        ) : len > NOTE_WARN ? (
          <p className="text-[11px] text-warning">200+ characters — free accounts may cap personalized invite notes shorter.</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <CopyAndOpenButton person={person} noteOverride={note} onUpdated={onPersonUpdated} />
        <button
          type="button"
          className="ui-button ui-button-sm"
          disabled={saving || !dirty}
          onClick={() => void saveDrafts()}
        >
          <Save size={13} aria-hidden="true" />
          {saving ? "Saving…" : "Save note"}
        </button>
        {saveMsg ? (
          <span
            role={saveMsg.ok ? "status" : "alert"}
            className={cn("text-[12px]", saveMsg.ok ? "text-success" : "text-danger")}
          >
            {saveMsg.text}
          </span>
        ) : null}
      </div>

      <details className="rounded-lg border border-hairline bg-inset/60 px-3 py-2">
        <summary className="cursor-pointer select-none text-[12px] font-medium text-ink-secondary hover:text-ink">
          Optional follow-up DM {dm.trim() ? `(${dm.trim().length} chars)` : ""}
        </summary>
        <div className="mt-2 space-y-2">
          <textarea
            id={`li-dm-${person.id}`}
            rows={3}
            value={dm}
            onChange={(event) => {
              setDm(event.target.value);
              setSaveMsg(null);
            }}
            placeholder="Message to send manually after they accept your connection request…"
            className="w-full rounded-lg border border-hairline bg-card px-3 py-2 text-[13px] leading-snug text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
          />
          <button
            type="button"
            className="ui-button ui-button-sm"
            disabled={!dm.trim()}
            onClick={() => void copyDm()}
          >
            {dmCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {dmCopied ? "Copied DM" : "Copy DM"}
          </button>
        </div>
      </details>
    </div>
  );
}
