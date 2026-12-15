import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";

import { cn } from "@/lib/cn";

import { FOCUS_RING, FOCUS_RING_INSET, MOTION_HOVER, NUMERIC, SURFACE } from "../lib/ui";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";

export type SortDirection = "asc" | "desc";

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  align?: "start" | "end";
  className?: string;
  headerClassName?: string;
}

export interface DataTableSortState {
  columnId: string;
  direction: SortDirection;
}

export interface DataTableProps<T> {
  rows: readonly T[];
  columns: readonly DataTableColumn<T>[];
  getRowId: (row: T) => string;
  caption?: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  selectable?: boolean;
  selectedIds?: ReadonlySet<string>;
  onSelectionChange?: (ids: Set<string>) => void;
  onRowClick?: (row: T) => void;
  initialSort?: DataTableSortState | null;
  rowClassName?: (row: T) => string;
  /** Rows with a write in flight: dimmed, marked busy, and not re-sorted. */
  busyRowIds?: ReadonlySet<string>;
  className?: string;
}

function compareValues(left: string | number, right: string | number): number {
  if (typeof left === "number" && typeof right === "number") return left - right;
  return String(left).localeCompare(String(right), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

export function DataTable<T>({
  rows,
  columns,
  getRowId,
  caption,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = "Nothing here yet",
  emptyDescription,
  emptyAction,
  selectable = false,
  selectedIds,
  onSelectionChange,
  onRowClick,
  initialSort = null,
  rowClassName,
  busyRowIds,
  className,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<DataTableSortState | null>(initialSort);
  const [internalSelected, setInternalSelected] = useState<Set<string>>(() => new Set());
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const selected = selectedIds ?? internalSelected;

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((candidate) => candidate.id === sort.columnId);
    const sortValue = column?.sortValue;
    if (!sortValue) return rows;
    const factor = sort.direction === "asc" ? 1 : -1;
    return [...rows].sort(
      (left, right) => compareValues(sortValue(left), sortValue(right)) * factor,
    );
  }, [rows, columns, sort]);

  const updateSelection = (next: Set<string>) => {
    if (onSelectionChange) onSelectionChange(next);
    else setInternalSelected(next);
  };

  const rowIds = sortedRows.map(getRowId);
  const allSelected = rowIds.length > 0 && rowIds.every((id) => selected.has(id));
  const someSelected = rowIds.some((id) => selected.has(id));

  const toggleAll = () => {
    const next = new Set(selected);
    if (allSelected) rowIds.forEach((id) => next.delete(id));
    else rowIds.forEach((id) => next.add(id));
    updateSelection(next);
  };

  const toggleRow = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    updateSelection(next);
  };

  const toggleSort = (column: DataTableColumn<T>) => {
    if (!column.sortValue) return;
    setSort((current) => {
      if (!current || current.columnId !== column.id) {
        return { columnId: column.id, direction: "asc" };
      }
      return { columnId: column.id, direction: current.direction === "asc" ? "desc" : "asc" };
    });
  };

  const moveRowFocus = (from: HTMLTableRowElement, target: number | "start" | "end") => {
    const items = Array.from(
      bodyRef.current?.querySelectorAll<HTMLTableRowElement>("tr[data-row-id]") ?? [],
    );
    const current = items.indexOf(from);
    if (current === -1 || items.length === 0) return;
    const next =
      target === "start"
        ? 0
        : target === "end"
          ? items.length - 1
          : Math.min(items.length - 1, Math.max(0, current + target));
    const element = items[next];
    if (!element || element === from) return;
    setActiveRowId(element.dataset.rowId ?? null);
    element.focus();
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveRowFocus(event.currentTarget, 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveRowFocus(event.currentTarget, -1);
        break;
      case "Home":
        event.preventDefault();
        moveRowFocus(event.currentTarget, "start");
        break;
      case "End":
        event.preventDefault();
        moveRowFocus(event.currentTarget, "end");
        break;
      case "Enter":
      case " ":
        if (onRowClick) {
          event.preventDefault();
          onRowClick(row);
        }
        break;
      default:
        break;
    }
  };

  const columnCount = columns.length + (selectable ? 1 : 0);
  const skeletonRows = Math.min(6, Math.max(3, rows.length || 5));

  return (
    <div className={cn("overflow-hidden", SURFACE, className)}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr className="border-b border-hairline bg-card text-ink-secondary">
              {selectable ? (
                <th scope="col" className="w-10 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    checked={allSelected}
                    disabled={rowIds.length === 0}
                    onChange={toggleAll}
                    ref={(element) => {
                      if (element) element.indeterminate = someSelected && !allSelected;
                    }}
                    className="size-3.5 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  />
                </th>
              ) : null}
              {columns.map((column) => {
                const active = sort?.columnId === column.id;
                const ariaSort = column.sortValue
                  ? active
                    ? sort.direction === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                  : undefined;
                return (
                  <th
                    key={column.id}
                    scope="col"
                    aria-sort={ariaSort}
                    className={cn(
                      "px-3 py-2 text-[11px] font-medium",
                      column.align === "end" ? "text-end" : "text-start",
                      column.headerClassName,
                    )}
                  >
                    {column.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(column)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-sm hover:text-ink",
                          FOCUS_RING,
                          column.align === "end" && "flex-row-reverse",
                        )}
                      >
                        {column.header}
                        {active ? (
                          sort.direction === "asc" ? (
                            <ArrowUp size={12} aria-hidden="true" />
                          ) : (
                            <ArrowDown size={12} aria-hidden="true" />
                          )
                        ) : (
                          <ChevronsUpDown
                            size={12}
                            aria-hidden="true"
                            className="text-ink-tertiary"
                          />
                        )}
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {loading ? (
              <>
                <tr className="sr-only">
                  <td colSpan={columnCount}>Loading…</td>
                </tr>
                {Array.from({ length: skeletonRows }, (_, index) => (
                  <tr
                    key={`skeleton-${index}`}
                    aria-hidden="true"
                    className="border-b border-hairline last:border-b-0"
                  >
                    {selectable ? (
                      <td className="w-10 px-3 py-2">
                        <Skeleton className="size-3.5" />
                      </td>
                    ) : null}
                    {columns.map((column) => (
                      <td key={column.id} className="px-3 py-2">
                        <Skeleton
                          className={cn(
                            "h-3.5",
                            column.align === "end" ? "ms-auto w-16" : "w-3/5",
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </>
            ) : error ? (
              <tr>
                <td colSpan={columnCount}>
                  <ErrorState compact message={error} onRetry={onRetry} />
                </td>
              </tr>
            ) : sortedRows.length === 0 ? (
              <tr>
                <td colSpan={columnCount}>
                  <EmptyState
                    compact
                    title={emptyTitle}
                    description={emptyDescription}
                    action={emptyAction}
                  />
                </td>
              </tr>
            ) : (
              sortedRows.map((row, index) => {
                const id = getRowId(row);
                const isSelected = selected.has(id);
                const busy = busyRowIds?.has(id) ?? false;
                const tabIndex = onRowClick
                  ? activeRowId === null
                    ? index === 0
                      ? 0
                      : -1
                    : id === activeRowId
                      ? 0
                      : -1
                  : undefined;
                return (
                  <tr
                    key={id}
                    data-row-id={id}
                    tabIndex={tabIndex}
                    aria-busy={busy || undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onFocus={onRowClick ? () => setActiveRowId(id) : undefined}
                    onKeyDown={onRowClick ? (event) => onRowKeyDown(event, row) : undefined}
                    className={cn(
                      "border-b border-hairline last:border-b-0",
                      MOTION_HOVER,
                      onRowClick && cn("cursor-pointer", FOCUS_RING_INSET),
                      isSelected ? "bg-raised" : "hover:bg-ink/[0.04]",
                      busy && "opacity-60",
                      rowClassName?.(row),
                    )}
                  >
                    {selectable ? (
                      <td className="w-10 px-3 py-2" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select row ${id}`}
                          checked={isSelected}
                          onChange={() => toggleRow(id)}
                          className="size-3.5 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                        />
                      </td>
                    ) : null}
                    {columns.map((column) => (
                      <td
                        key={column.id}
                        className={cn(
                          "px-3 py-2 align-middle text-ink",
                          column.align === "end" && cn("text-end", NUMERIC),
                          column.className,
                        )}
                      >
                        {busy && column === columns[0] ? (
                          <span className="sr-only">Saving…</span>
                        ) : null}
                        {column.cell(row)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
