import { cn } from "@/lib/cn";

import type { ImportIssue } from "../lib/csv";

export interface ImportErrorTableProps {
  issues: readonly ImportIssue[];
  maxRows?: number;
  className?: string;
}

function severityRank(severity: ImportIssue["severity"]): number {
  return severity === "error" ? 0 : 1;
}

/** Row problems from an import, errors before warnings. */
export function ImportErrorTable({ issues, maxRows = 100, className }: ImportErrorTableProps) {
  const ordered = [...issues].sort((left, right) => {
    const bySeverity = severityRank(left.severity) - severityRank(right.severity);
    if (bySeverity !== 0) return bySeverity;
    if (left.row !== right.row) return left.row - right.row;
    return left.code.localeCompare(right.code);
  });

  if (ordered.length === 0) {
    return <p className={cn("text-[12px] text-ink-tertiary", className)}>No issues.</p>;
  }

  const visible = ordered.slice(0, maxRows);

  return (
    <div className={cn("overflow-hidden rounded-xl border border-hairline bg-card", className)}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">
          <caption className="sr-only">Import issues</caption>
          <thead>
            <tr className="border-b border-hairline text-ink-secondary">
              <th scope="col" className="px-3 py-2 text-start font-medium">Row</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">Entity</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">Field</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">Value</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">Code</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">Severity</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">Message</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((issue, index) => (
              <tr
                key={`${issue.row}-${issue.code}-${index}`}
                className="border-b border-hairline last:border-b-0"
              >
                <td className="px-3 py-2 tabular-nums text-ink-tertiary">{issue.row}</td>
                <td className="px-3 py-2 text-ink-secondary">{issue.entity}</td>
                <td className="px-3 py-2 text-ink-secondary">{issue.field || "-"}</td>
                <td className="max-w-[24ch] truncate px-3 py-2 text-ink" title={issue.value}>
                  {issue.value || "-"}
                </td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-tertiary">{issue.code}</td>
                <td className="px-3 py-2">
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
                      issue.severity === "error"
                        ? "border-danger/40 bg-danger/10 text-danger"
                        : "border-warning/40 bg-warning/10 text-warning",
                    )}
                  >
                    {issue.severity}
                  </span>
                </td>
                <td className="px-3 py-2 text-ink-secondary">{issue.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ordered.length > visible.length ? (
        <p className="border-t border-hairline px-3 py-2 text-[12px] text-ink-tertiary">
          {ordered.length - visible.length} more issues not shown.
        </p>
      ) : null}
    </div>
  );
}
