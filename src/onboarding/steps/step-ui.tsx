import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export const PRIMARY_BUTTON = "ui-button ui-button-md ui-button-primary";
export const QUIET_BUTTON = "ui-button ui-button-md ui-button-ghost";
export const FIELD_CLASS =
  "mt-2 w-full rounded-lg border border-hairline bg-panel px-3 py-2 text-[14px] leading-5 text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus";
export const CHIP_CLASS =
  "ui-chip cursor-pointer border transition-colors focus-visible:outline-2 focus-visible:outline-focus";
export const CHIP_ON = "border-accent bg-accent/10 text-ink";
export const CHIP_OFF = "border-hairline text-ink-secondary hover:bg-ink/[0.06] hover:text-ink";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-4 animate-spin motion-reduce:animate-none", className)} aria-hidden="true" />;
}

export function StepHeading({ id, title, body }: { id: string; title: string; body: string }) {
  return (
    <>
      <h1 id={id} tabIndex={-1} className="text-[24px] font-medium leading-[1.2] tracking-[-0.01em] text-ink outline-none">{title}</h1>
      <p className="mt-2 max-w-[440px] text-[14px] leading-5 text-ink-secondary">{body}</p>
    </>
  );
}

export function StepActions({ children }: { children: ReactNode }) {
  return <div className="mt-8 flex flex-wrap items-center gap-2">{children}</div>;
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} role="alert" className="mt-1.5 text-[12px] leading-4 text-danger">{message}</p>;
}

export function StepStatus({ tone = "status", children }: { tone?: "status" | "alert"; children: ReactNode }) {
  return (
    <p
      role={tone === "alert" ? "alert" : "status"}
      aria-live={tone === "alert" ? "assertive" : "polite"}
      className={cn("mt-3 text-[13px] leading-[18px]", tone === "alert" ? "text-danger" : "text-ink-secondary")}
    >
      {children}
    </p>
  );
}

export function chipClass(selected: boolean): string {
  return cn(CHIP_CLASS, selected ? CHIP_ON : CHIP_OFF);
}
