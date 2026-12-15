import { useMemo, useState } from "react";

import { CalendarClock, CheckSquare } from "lucide-react";

import { crmClient } from "../api/client";
import { CRM_INPUT_CLASS, CrmCreateModal } from "../components/CrmCreateModal";
import { DataTable, type DataTableColumn } from "../components/DataTable";
import { FilterBar } from "../components/FilterBar";
import { MutationNotice } from "../components/MutationNotice";
import { PageHeader } from "../components/PageHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { formatDateTime, formatRelativeTime } from "../lib/format";
import type { TaskDto } from "../types";

type TaskScope = "all" | "open" | "done";

function scopeOf(value: string): TaskScope {
  return value === "open" || value === "done" ? value : "all";
}

export function TasksPage() {
  const list = useCrmList("tasks");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<TaskScope>("all");
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDueAt, setNewDueAt] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const handleCreateTask = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) { setCreateError("Task title is required."); return; }
    setCreateBusy(true);
    setCreateError(null);
    try {
      await crmClient.create("tasks", {
        title,
        due_at: newDueAt ? new Date(newDueAt).toISOString() : null,
      });
      setNewTitle(""); setNewDueAt("");
      setCreateOpen(false);
      list.refresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create task.");
    } finally {
      setCreateBusy(false);
    }
  };

  const toggle = useCrmMutation<TaskDto, TaskDto>({
    mutationFn: (task) => crmClient.update("tasks", task.id, { done: task.done === 1 ? 0 : 1 }),
    optimistic: (task) =>
      list.patch((items) =>
        items.map((item) =>
          item.id === task.id ? { ...item, done: item.done === 1 ? 0 : 1 } : item,
        ),
      ),
    onSuccess: (updated) => {
      list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    },
    successToast: (updated) => (updated.done === 1 ? "Task done" : "Task reopened"),
  });

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return list.items.filter((task) => {
      const matchesSearch = needle.length === 0 || task.title.toLowerCase().includes(needle);
      const matchesScope =
        scope === "all" || (scope === "done" ? task.done === 1 : task.done === 0);
      return matchesSearch && matchesScope;
    });
  }, [list.items, search, scope]);

  const columns: readonly DataTableColumn<TaskDto>[] = [
    {
      id: "done",
      header: "Done",
      cell: (task) => (
        <input
          type="checkbox"
          aria-label={task.done === 1 ? `Reopen ${task.title}` : `Complete ${task.title}`}
          checked={task.done === 1}
          disabled={toggle.pending}
          onChange={() => {
            setBusyTaskId(task.id);
            void toggle.mutate(task).finally(() => setBusyTaskId(null));
          }}
          className="size-3.5 accent-accent"
        />
      ),
    },
    {
      id: "title",
      header: "Task",
      sortValue: (task) => task.title,
      cell: (task) => (
        <span
          className={
            task.done === 1 ? "text-ink-tertiary line-through" : "font-medium text-ink"
          }
        >
          {task.title}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      sortValue: (task) => task.done,
      cell: (task) => <StatusBadge status={task.done === 1 ? "DONE" : "OPEN"} />,
    },
    {
      id: "due",
      header: "Due",
      align: "end",
      sortValue: (task) => task.due_at ?? "",
      cell: (task) =>
        task.due_at ? (
          <time
            dateTime={task.due_at}
            title={formatDateTime(task.due_at)}
            className="text-[12px] text-ink-tertiary"
          >
            {formatRelativeTime(task.due_at)}
          </time>
        ) : (
          <span className="text-[12px] text-ink-tertiary">No due date</span>
        ),
    },
    {
      id: "opportunity",
      header: "Opportunity",
      cell: (task) =>
        task.opportunity_id ? (
          <span className="text-[12px] text-ink-secondary">{task.opportunity_id}</span>
        ) : (
          <span className="text-[12px] text-ink-tertiary">-</span>
        ),
    },
  ];

  const openCount = list.items.filter((task) => task.done === 0).length;

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Tasks"
        description="Follow-ups and to-dos, each tied to an opportunity when it has one."
        meta={<span>{openCount} open</span>}
        actions={
          <button
            type="button"
            className="ui-button ui-button-sm ui-button-primary"
            onClick={() => { setCreateError(null); setCreateOpen(true); }}
          >
            <CheckSquare size={14} aria-hidden="true" />
            New task
          </button>
        }
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search tasks…"
            filters={[
              { id: "open", label: "Open", active: scope === "open" },
              { id: "done", label: "Done", active: scope === "done" },
            ]}
            onFilterToggle={(id) => setScope((current) => (current === id ? "all" : scopeOf(id)))}
            onClear={search.length > 0 || scope !== "all" ? () => {
              setSearch("");
              setScope("all");
            } : undefined}
          />
          <DataTable
            rows={rows}
            columns={columns}
            getRowId={(task) => task.id}
            caption="Tasks"
            loading={list.status === "loading"}
            error={list.error?.message ?? null}
            onRetry={list.refresh}
            emptyTitle="No tasks match"
            emptyDescription="Add a task or clear the filters to see everything."
            initialSort={{ columnId: "due", direction: "asc" }}
            busyRowIds={busyTaskId ? new Set([busyTaskId]) : undefined}
            className="rounded-none border-0"
            rowClassName={(task) => (task.done === 1 ? "opacity-70" : "")}
          />
        </div>

        <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-tertiary">
          <CalendarClock size={14} aria-hidden="true" />
          Toggling a checkbox marks the task done or reopens it.
        </div>
        <MutationNotice toast={toggle.toast} />
      </div>

      <CrmCreateModal
        open={createOpen}
        title="New task"
        description="Add a follow-up or to-do item to your CRM."
        submitLabel="Create task"
        busy={createBusy}
        error={createError}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreateTask}
      >
        <div>
          <label htmlFor="crm-task-title" className="text-[12px] font-medium text-ink">Task title *</label>
          <input
            id="crm-task-title"
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Follow up with founder after demo"
            className={CRM_INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor="crm-task-due" className="text-[12px] font-medium text-ink">Due date (optional)</label>
          <input
            id="crm-task-due"
            type="datetime-local"
            value={newDueAt}
            onChange={(e) => setNewDueAt(e.target.value)}
            className={CRM_INPUT_CLASS}
          />
        </div>
      </CrmCreateModal>
    </div>
  );
}
