import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { useIsTopLayer } from "../Layer";
import { SettingsLook } from "../SettingsPrimitives";
import {
  SETTINGS_PAGES,
  fullContext,
  pageById,
  resolveSettingsTarget,
  searchSettings,
  type SettingsPageId,
} from "./settings-index";
import { SettingsPageBody } from "./pages/SettingsPageBody";

export function SettingsWindow() {
  const dispatch = useStoreDispatch();
  const requested = useStoreSelector((s) => s.appSettingsSection ?? "ai");
  const isTop = useIsTopLayer();
  const dialogRef = useRef<HTMLDivElement>(null);

  const ctx = fullContext();
  const initial = resolveSettingsTarget(requested, ctx).page;
  const [activePage, setActivePage] = useState<SettingsPageId>(initial);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setActivePage(resolveSettingsTarget(requested, ctx).page);
  }, [requested]);

  const close = () => dispatch({ type: "toggleAppSettings", open: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTop()) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isTop]);

  const current = pageById(activePage);
  const hits = query.trim() ? searchSettings(query) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <SettingsLook.Provider value={true}>
      <div
        ref={dialogRef}
        data-settings-look="simple"
        role="dialog"
        aria-modal="true"
        aria-label="ORIN Settings"
        className="flex h-[min(86vh,720px)] w-full max-w-4xl overflow-hidden rounded-2xl border border-hairline bg-panel text-ink shadow-2xl"
      >
        {/* 5-Tab Sidebar */}
        <aside className="flex w-60 shrink-0 flex-col border-e border-hairline bg-inset/60 p-3">
          <div className="mb-3 px-2">
            <h2 className="text-[15px] font-semibold">Settings</h2>
            <p className="text-[11px] text-ink-secondary">ORIN Local Workstation</p>
          </div>
          <div className="relative mb-3">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-secondary" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search settings..."
              className="w-full rounded-lg border border-hairline bg-panel py-1.5 pl-7 pr-2 text-[12px] text-ink outline-none focus:border-accent"
            />
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto">
            {(hits ? hits.map((h) => h.page) : SETTINGS_PAGES).map((page) => {
              const Icon = page.icon;
              const selected = page.id === activePage;
              return (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => {
                    setActivePage(page.id);
                    setQuery("");
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors",
                    selected ? "bg-raised text-ink shadow-xs" : "text-ink-secondary hover:bg-ink/[0.05] hover:text-ink",
                  )}
                >
                  <Icon size={15} />
                  <span className="truncate">{page.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Page */}
        <div className="flex min-w-0 flex-1 flex-col bg-app">
          <header className="flex items-center justify-between border-b border-hairline px-6 py-4">
            <div className="flex items-center gap-2.5">
              <current.icon size={18} className="text-accent" />
              <h3 className="text-[16px] font-semibold">{current.label}</h3>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close Settings"
              className="rounded-lg p-1.5 text-ink-secondary hover:bg-raised hover:text-ink"
            >
              <X size={16} />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto p-6">
            <SettingsPageBody page={activePage} />
          </div>
        </div>
      </div>
      </SettingsLook.Provider>
    </div>
  );
}
