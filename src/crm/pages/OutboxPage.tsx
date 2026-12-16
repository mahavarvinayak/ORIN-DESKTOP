import { useEffect, useMemo, useState } from "react";

import { Copy, RefreshCw, RotateCcw, Send, ShieldCheck, Trash2 } from "lucide-react";
import { copyText } from "@/lib/copy-text";

import {
  crmClient,
  type CrmApprovalRequest,
  type CrmOutboxRecord,
  type CrmOutboxState,
  type CrmReconcileResolution,
} from "../api/client";
import { messageActions } from "../api/messageActions";
import { ApprovalPanel } from "../components/ApprovalPanel";
import { ApprovalStatus } from "../components/ApprovalStatus";
import { CRM_INPUT_CLASS, CrmCreateModal } from "../components/CrmCreateModal";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { FilterBar } from "../components/FilterBar";
import { MutationNotice } from "../components/MutationNotice";
import { OutboxDetails } from "../components/OutboxDetails";
import { PageHeader } from "../components/PageHeader";
import { RecordPanel } from "../components/RecordPanel";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { useOutboxRecord } from "../hooks/useOutboxRecord";
import { withDemoFallback } from "../lib/demo";
import { formatDateTime, formatRelativeTime } from "../lib/format";
import { sampleOutboxMessages, samplePeople } from "../lib/fixtures";
import { humanizeStatus } from "../lib/statusTones";
import type { MessageDto } from "../types";

export function OutboxPage() {
  const list = useCrmList("messages");
  const personList = useCrmList("people");
  const people = withDemoFallback(personList.items, samplePeople);
  const messages = withDemoFallback(list.items, sampleOutboxMessages).filter(
    (message) => message.direction === "OUT",
  );
  const [search, setSearch] = useState("");
  const [channels, setChannels] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [approvalVersion, setApprovalVersion] = useState(0);
  const [composeOpen, setComposeOpen] = useState(false);
  const [newPersonId, setNewPersonId] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [newSubject, setNewSubject] = useState("");
  const [newBody, setNewBody] = useState("");
  const [composeBusy, setComposeBusy] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const outbox = useOutboxRecord(selectedId);

  const handleCompose = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = newBody.trim();
    if (!body) { setComposeError("Message body is required."); return; }
    setComposeBusy(true);
    setComposeError(null);
    try {
      await crmClient.create("messages", {
        person_id: newPersonId || null,
        channel: "EMAIL",
        direction: "OUT",
        subject: newSubject.trim(),
        body,
        status: "DRAFT",
      });
      setNewPersonId(""); setNewSubject(""); setNewBody("");
      setComposeOpen(false);
      list.refresh();
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : "Could not create draft message.");
    } finally {
      setComposeBusy(false);
    }
  };

  useEffect(() => setReconcileOpen(false), [selectedId]);

  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);

  const remove = useCrmMutation<string, void>({
    mutationFn: (id) => crmClient.remove("messages", id),
    optimistic: (id) => list.patch((items) => items.filter((message) => message.id !== id)),
    onSuccess: (_data, id) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    successToast: () => "Message deleted",
  });

  const requestApproval = useCrmMutation<string, CrmApprovalRequest>({
    mutationFn: (id) => messageActions.requestApproval(id),
    optimistic: (id) =>
      list.patch((items) =>
        items.map((message) =>
          message.id === id ? { ...message, status: "PENDING_HUMAN_APPROVAL" } : message,
        ),
      ),
    onSuccess: (request) => {
      list.patch((items) => items.map((item) => (item.id === request.message.id ? request.message : item)));
      setApprovalVersion((version) => version + 1);
      outbox.refresh();
    },
    successToast: (request) => `Approval requested: ${request.requestId}`,
  });

  const retry = useCrmMutation<string, { state: CrmOutboxState }>({
    mutationFn: (id) => messageActions.retry(id),
    onSuccess: () => {
      outbox.refresh();
      list.refresh();
    },
    successToast: (outcome) => `Retry queued: ${outcome.state.toLowerCase()}`,
  });

  const reconcile = useCrmMutation<
    { id: string; resolution: CrmReconcileResolution },
    CrmOutboxRecord
  >({
    mutationFn: ({ id, resolution }) => messageActions.reconcile(id, resolution),
    onSuccess: () => {
      setReconcileOpen(false);
      outbox.refresh();
      list.refresh();
    },
    successToast: (record) => `Reconciled: ${record.state.toLowerCase()}`,
  });

  const channelOptions = useMemo(
    () => Array.from(new Set(messages.map((message) => message.channel))).sort(),
    [messages],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return messages.filter((message) => {
      const recipient = message.person_id
        ? (personById.get(message.person_id)?.full_name ?? "")
        : "";
      const matchesSearch =
        needle.length === 0 ||
        message.subject.toLowerCase().includes(needle) ||
        message.body.toLowerCase().includes(needle) ||
        recipient.toLowerCase().includes(needle);
      const matchesChannel = channels.size === 0 || channels.has(message.channel);
      return matchesSearch && matchesChannel;
    });
  }, [messages, search, channels, personById]);

  const selected = messages.find((message) => message.id === selectedId) ?? null;

  const columns: readonly DataTableColumn<MessageDto>[] = [
    {
      id: "subject",
      header: "Message",
      sortValue: (message) => message.subject,
      cell: (message) => (
        <div className="min-w-0 max-w-[46ch]">
          <p className="truncate font-medium text-ink">{message.subject}</p>
          <p className="truncate text-[12px] text-ink-tertiary">{message.body}</p>
        </div>
      ),
    },
    {
      id: "recipient",
      header: "To",
      sortValue: (message) =>
        message.person_id ? (personById.get(message.person_id)?.full_name ?? "") : "",
      cell: (message) => {
        const person = message.person_id ? personById.get(message.person_id) : undefined;
        return (
          <div className="min-w-0">
            <p className="truncate text-ink">{person?.full_name ?? "Unassigned"}</p>
            <p className="truncate text-[12px] text-ink-tertiary">{person?.email ?? "-"}</p>
          </div>
        );
      },
    },
    {
      id: "channel",
      header: "Channel",
      cell: (message) => (
        <span className="rounded-full border border-hairline bg-ink/[0.04] px-2 py-0.5 text-[11px] text-ink-secondary">
          {message.channel === "LINKEDIN" ? "LinkedIn · Manual copy" : humanizeStatus(message.channel)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      sortValue: (message) => message.status,
      cell: (message) => <StatusBadge status={message.status} />,
    },
    {
      id: "human",
      header: "Human",
      align: "end",
      sortValue: (message) => message.human_score,
      cell: (message) => (
        <span
          className={
            message.human_score >= 80
              ? "font-medium text-success tabular-nums"
              : message.human_score >= 60
                ? "font-medium text-warning tabular-nums"
                : "font-medium text-danger tabular-nums"
          }
        >
          {message.human_score}
        </span>
      ),
    },
    {
      id: "sent",
      header: "Sent",
      align: "end",
      sortValue: (message) => message.sent_at ?? message.created_at,
      cell: (message) =>
        message.sent_at ? (
          <time
            dateTime={message.sent_at}
            title={formatDateTime(message.sent_at)}
            className="text-[12px] text-ink-tertiary"
          >
            {formatRelativeTime(message.sent_at)}
          </time>
        ) : (
          <span className="text-[12px] text-ink-tertiary">Not sent</span>
        ),
    },
  ];

  const clearFilters = () => {
    setSearch("");
    setChannels(new Set());
  };

  const toggleChannel = (channel: string) => {
    setChannels((current) => {
      const next = new Set(current);
      if (next.has(channel)) next.delete(channel);
      else next.add(channel);
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Outbox"
        description="Drafts and sent outreach, with a human-likeness score per message."
        meta={
          <span>
            {rows.length} of {messages.length} messages
          </span>
        }
        actions={
          <button
            type="button"
            className="ui-button ui-button-sm ui-button-primary"
            onClick={() => { setComposeError(null); setComposeOpen(true); }}
          >
            <Send size={14} aria-hidden="true" />
            Compose
          </button>
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search the outbox…"
            filters={channelOptions.map((channel) => ({
              id: channel,
              label: humanizeStatus(channel),
              active: channels.has(channel),
            }))}
            onFilterToggle={toggleChannel}
            onClear={search.length > 0 || channels.size > 0 ? clearFilters : undefined}
          />
          <DataTable
            rows={rows}
            columns={columns}
            getRowId={(message) => message.id}
            caption="Outbox messages"
            loading={list.status === "loading"}
            error={list.error?.message ?? null}
            onRetry={list.refresh}
            onRowClick={(message) => setSelectedId(message.id)}
            emptyTitle="Outbox is empty"
            emptyDescription="Nothing matches this search. Clear the filters or compose a new message."
            emptyAction={
              <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                Clear filters
              </button>
            }
            initialSort={{ columnId: "sent", direction: "desc" }}
            busyRowIds={
              selectedId &&
              (remove.pending || requestApproval.pending || retry.pending || reconcile.pending)
                ? new Set([selectedId])
                : undefined
            }
            className="rounded-none border-0"
          />
        </div>

        <div className="mt-4">
          <ApprovalPanel />
        </div>

        <RecordPanel
          object="messages"
          id={selectedId}
          title={selected?.subject ?? "Message"}
          onClose={() => setSelectedId(null)}
          actions={
            selected ? (
              <>
                {selected.channel === "LINKEDIN" ? (
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    onClick={() => {
                      void copyText(selected.body);
                      setCopiedId(selected.id);
                      window.setTimeout(() => setCopiedId((cur) => (cur === selected.id ? null : cur)), 2000);
                    }}
                  >
                    <Copy size={14} aria-hidden="true" />
                    {copiedId === selected.id ? "Copied" : "Copy text"}
                  </button>
                ) : selected.status === "DRAFT" ? (
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    disabled={requestApproval.pending}
                    onClick={() => void requestApproval.mutate(selected.id)}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    Request approval
                  </button>
                ) : null}
                {selected.channel !== "LINKEDIN" && outbox.record?.state === "FAILED" ? (
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    disabled={retry.pending || outbox.record.outcome_known !== 1}
                    title={
                      outbox.record.outcome_known === 1
                        ? undefined
                        : "Only a failed send with a known outcome can be retried"
                    }
                    onClick={() => void retry.mutate(selected.id)}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Retry
                  </button>
                ) : null}
                {outbox.record?.state === "UNKNOWN" ? (
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    aria-expanded={reconcileOpen}
                    disabled={reconcile.pending}
                    onClick={() => setReconcileOpen((open) => !open)}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    Reconcile
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={remove.pending}
                  onClick={() => void remove.mutate(selected.id)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Delete
                </button>
              </>
            ) : null
          }
          notice={
            <>
              {selected?.channel === "LINKEDIN" ? (
                <p className="mt-2 rounded-lg border border-hairline bg-inset px-3 py-2 text-[12px] text-ink-secondary">
                  Automated LinkedIn sending is disabled in ORIN v1. Copy this draft and send it manually on LinkedIn.
                </p>
              ) : null}
              <MutationNotice
                toast={
                  requestApproval.toast ?? retry.toast ?? reconcile.toast ?? remove.toast
                }
              />
            </>
          }
          details={
            selectedId ? (
              <>
                <ApprovalStatus
                  messageId={selectedId}
                  version={approvalVersion}
                  requestId={
                    requestApproval.data?.message.id === selectedId
                      ? requestApproval.data.requestId
                      : null
                  }
                />
                <OutboxDetails
                  record={outbox.record}
                  status={outbox.status}
                  error={outbox.error}
                  reconcileOpen={reconcileOpen}
                  reconciling={reconcile.pending}
                  onReconcile={(resolution) =>
                    void reconcile.mutate({ id: selectedId, resolution })
                  }
                />
              </>
            ) : null
          }
        />

        <CrmCreateModal
          open={composeOpen}
          title="Compose email draft"
          description="Create a new outbound email draft. LinkedIn connection notes live on each person's record for manual copy."
          submitLabel="Save draft"
          busy={composeBusy}
          error={composeError}
          onClose={() => setComposeOpen(false)}
          onSubmit={handleCompose}
        >
          <div>
            <label htmlFor="crm-msg-person" className="text-[12px] font-medium text-ink">Recipient</label>
            <select
              id="crm-msg-person"
              value={newPersonId}
              onChange={(e) => setNewPersonId(e.target.value)}
              className={CRM_INPUT_CLASS}
            >
              <option value="">Select person…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>{p.full_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="crm-msg-subject" className="text-[12px] font-medium text-ink">Subject</label>
            <input
              id="crm-msg-subject"
              type="text"
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value)}
              placeholder="Quick question about outbound pipeline"
              className={CRM_INPUT_CLASS}
            />
          </div>
          <div>
            <label htmlFor="crm-msg-body" className="text-[12px] font-medium text-ink">Message *</label>
            <textarea
              id="crm-msg-body"
              rows={5}
              required
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              placeholder="Write your personalized message…"
              className={CRM_INPUT_CLASS}
            />
          </div>
        </CrmCreateModal>
      </div>
    </div>
  );
}
