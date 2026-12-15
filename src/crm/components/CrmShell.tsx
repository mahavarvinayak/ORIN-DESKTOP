import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface CrmShellProps {
  /** Navigation rendered in the 240px sidebar. */
  sidebar: ReactNode;
  children: ReactNode;
  /** Optional detail sheet on the trailing edge. */
  sheet?: ReactNode;
  className?: string;
}

export function CrmShell({ sidebar, children, sheet, className }: CrmShellProps) {
  return (
    <div
      className={cn(
        "flex h-dvh min-h-0 w-screen overflow-hidden bg-app text-ink",
        className,
      )}
    >
      <aside
        aria-label="CRM navigation"
        className="flex w-60 shrink-0 flex-col overflow-y-auto border-e border-hairline bg-panel"
      >
        {sidebar}
      </aside>
      <main id="crm-main" className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-app">
        {children}
      </main>
      {sheet ? (
        <aside
          aria-label="Details"
          className="hidden w-[360px] shrink-0 animate-panel-in overflow-y-auto border-s border-hairline bg-panel min-[1100px]:block min-[1440px]:w-[400px] motion-reduce:animate-none"
        >
          {sheet}
        </aside>
      ) : null}
    </div>
  );
}
