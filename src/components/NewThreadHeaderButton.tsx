import { Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { useStoreDispatch } from "@/state/store-select";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "./elevated";
import { useThreadTabsShown } from "./HeaderThreadTabs";

export function NewThreadHeaderButton({ botId }: { botId: string }) {
  const dispatch = useStoreDispatch();
  const tabs = useThreadTabsShown();
  return (
    <button
      type="button"
      data-new-thread
      onClick={() => dispatch({ type: "newTask", botId })}
      aria-label="New chat"
      aria-keyshortcuts="Meta+T Control+T"
      title="Start a new chat (Ctrl+T)"
      className={cn(
        tabs && "md:hidden",
        "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-ink-secondary transition-colors duration-[120ms] hover:text-ink motion-reduce:transition-none",
        ELEVATED_FLOAT,
        ELEVATED_HOVER,
      )}
    >
      <Plus size={14} aria-hidden="true" />
      <span className="max-sm:hidden">New chat</span>
    </button>
  );
}
