import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { MoreHorizontal } from "lucide-react";

import { cn } from "@/lib/cn";

import { humanizeStatus } from "../lib/statusTones";
import { FOCUS_RING, MOTION_HOVER } from "../lib/ui";
import { OPPORTUNITY_STAGES, type OpportunityStage } from "../types";

export interface OpportunityStageMenuProps {
  /** The stage the opportunity is in now; it is left out of the menu. */
  stage: OpportunityStage;
  disabled?: boolean;
  onMove: (stage: OpportunityStage) => void;
  /** Names the card in the trigger's accessible name. */
  label: string;
}

/** A per-card "Move to stage" menu that works with the keyboard alone. */
export function OpportunityStageMenu({
  stage,
  disabled = false,
  onMove,
  label,
}: OpportunityStageMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = menuItems(menuRef.current);
    items[0]?.focus();
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = menuItems(menuRef.current);
    const index = items.findIndex((item) => item === document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const stages = OPPORTUNITY_STAGES.filter((candidate) => candidate !== stage);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Move ${label} to another stage`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(
          "inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-tertiary hover:bg-ink/[0.06] hover:text-ink disabled:opacity-50",
          MOTION_HOVER,
          FOCUS_RING,
        )}
      >
        <MoreHorizontal size={14} aria-hidden="true" />
      </button>

      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Move ${label} to stage`}
          onKeyDown={onMenuKeyDown}
          className="absolute end-0 top-full z-20 mt-1 w-44 rounded-lg border border-hairline bg-panel p-1 shadow-lg"
        >
          <p className="px-2 py-1 text-[11px] font-medium text-ink-tertiary">Move to stage</p>
          {stages.map((candidate) => (
            <button
              key={candidate}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                onMove(candidate);
                close(true);
              }}
              className={cn(
                "flex w-full items-center rounded-md px-2 py-1 text-start text-[12px] text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
                MOTION_HOVER,
                FOCUS_RING,
              )}
            >
              {humanizeStatus(candidate)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function menuItems(menu: HTMLDivElement | null): HTMLButtonElement[] {
  if (menu === null) return [];
  return Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
}
