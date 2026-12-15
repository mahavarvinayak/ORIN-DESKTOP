import { useMemo, useState } from "react";

import { MessageSquareReply, Trash2 } from "lucide-react";

import { crmClient } from "../api/client";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { FilterBar } from "../components/FilterBar";
import { MutationNotice } from "../components/MutationNotice";
import { PageHeader } from "../components/PageHeader";
import { RecordPanel } from "../components/RecordPanel";
import { ReplyComposer } from "../components/ReplyComposer";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { withDemoFallback } from "../lib/demo";
import { formatDateTime, formatRelativeTime } from "../lib/format";
import { sampleInboundMessages, samplePeople } from "../lib/fixtures";
import { humanizeStatus } from "../lib/statusTones";
import type { MessageDto } from "../types";

export function RepliesPage() {
  const list = useCrmList("messages");
  const personList = useCrmList("people");
  const people = withDemoFallback(personList.items, samplePeople);
  const messages = withDemoFallback(list.items, sampleInboundMessages).filter(
    (message) => message.direction === "IN",
  );
  const [search, setSearch] = useState("");
  const [channels, setChannels] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const handleMarkAllRead = async () => {
    const targets = messages.filter((m) => m.status !== "REPLIED");
    if (targets.length === 0) return;
    setMarkingAll(true);
    try {
      await Promise.allSettled(
        targets.map((m) => crmClient.update("messages", m.id, { status: "REPLIED" })),
      );
      list.refresh();
    } finally {
      setMarkingAll(false);
    }
  };

  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);

  const remove = useCrmMutation<string, void>({
    mutationFn: (id) => crmClient.remove("messages", id),
    optimistic: (id) => list.patch((items) => items.filter((message) => message.id !== id)),
    onSuccess: (_data, id) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    successToast: () => "Reply deleted",
  });

  const channelOptions = useMemo(
    () => Array.from(new Set(messages.map((message) => message.channel))).sort(),
    [messages],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return messages.filter((message) => {
      const sender = message.person_id
        ? (personById.get(message.person_id)?.full_name ?? "")
        : "";
      const matchesSearch =
        needle.length === 0 ||
        message.subject.toLowerCase().includes(needle) ||
        message.body.toLowerCase().includes(needle) ||
        sender.toLowerCase().includes(needle);
      const matchesChannel = channels.size === 0 || channels.has(message.channel);
      return matchesSearch && matchesChannel;
    });
  }, [messages, search, channels, personById]);

  const selected = messages.find((message) => message.id === selectedId) ?? null;

  const columns: readonly DataTableColumn<MessageDto>[] = [
    {
      id: "subject",
      header: "Reply",
      sortValue: (message) => message.subject,
      cell: (message) => (
        <div className="min-w-0 max-w-[52ch]">
          <p className="truncate font-medium text-ink">{message.subject}</p>
          <p className="truncate text-[12px] text-ink-tertiary">{message.body}</p>
        </div>
      ),
    },
    {
      id: "from",
      header: "From",
      sortValue: (message) =>
        message.person_id ? (personById.get(message.person_id)?.full_name ?? "") : "",
      cell: (message) => {
        const person = message.person_id ? personById.get(message.person_id) : undefined;
        return (
          <div className="min-w-0">
            <p className="truncate text-ink">{person?.full_name ?? "Unknown sender"}</p>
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
          {humanizeStatus(message.channel)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (message) => <StatusBadge status={message.status} />,
    },
    {
      id: "received",
      header: "Received",
      align: "end",
      sortValue: (message) => message.created_at,
      cell: (message) => (
        <time
          dateTime={message.created_at}
          title={formatDateTime(message.created_at)}
          className="text-[12px] text-ink-tertiary"
        >
          {formatRelativeTime(message.created_at)}
        </time>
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
        title="Replies"
        description="Inbound responses from people in the pipeline."
        meta={<span>{rows.length} replies</span>}
        actions={
          <button
            type="button"
            className="ui-button ui-button-sm"
            disabled={markingAll || messages.length === 0}
            onClick={() => void handleMarkAllRead()}
          >
            <MessageSquareReply size={14} aria-hidden="true" />
            {markingAll ? "Marking…" : "Mark all read"}
          </button>
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search replies…"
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
            caption="Inbound replies"
            loading={list.status === "loading"}
            error={list.error?.message ?? null}
            onRetry={list.refresh}
            onRowClick={(message) => setSelectedId(message.id)}
            emptyTitle="No replies yet"
            emptyDescription="Replies show up here once someone answers an outbound message."
            emptyAction={
              <button type="button" onClick={clearFilters} className="ui-button ui-button-sm">
                Clear filters
              </button>
            }
            initialSort={{ columnId: "received", direction: "desc" }}
            busyRowIds={remove.pending && selectedId ? new Set([selectedId]) : undefined}
            className="rounded-none border-0"
          />
        </div>

        <RecordPanel
          object="messages"
          id={selectedId}
          title={selected?.subject ?? "Reply"}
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

        {selected ? (
          <ReplyComposer
            key={selected.id}
            replyTo={selected}
            onCreated={() => list.refresh()}
          />
        ) : null}
      </div>
    </div>
  );
}
