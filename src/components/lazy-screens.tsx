import { Component, Suspense, createElement, lazy, memo, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { activeLocale, subscribeLocale, t } from "@/lib/i18n";

export type LazyScreen<Props> = ComponentType<Props> & {
  preload: () => Promise<unknown>;
};

class ScreenBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn(`[lazy-screens] ${this.props.name} could not be loaded:`, error);
  }

  render() {
    if (this.state.failed) return <ScreenUnavailable />;
    return this.props.children;
  }
}

export function lazyScreen<Props>(
  name: string,
  loader: () => Promise<ComponentType<Props & object>>,
): LazyScreen<Props> {
  let loaded: Promise<unknown> | null = null;
  const load = () => {
    loaded ??= loader().then((defaultExport) => ({ default: defaultExport }));
    return loaded as Promise<{ default: ComponentType<Props & object> }>;
  };
  const Lazy = lazy(load);
  const preload = () => load().catch(() => {});
  function Screen(props: Props) {
    return (
      <ScreenBoundary name={name}>
        <Suspense fallback={null}>
          {createElement(Lazy, props as Props & object)}
        </Suspense>
      </ScreenBoundary>
    );
  }
  return Object.assign(Screen, { preload });
}

function pureScreen<Props>(screen: LazyScreen<Props>): LazyScreen<Props> {
  function PureScreen(props: Props) {
    useSyncExternalStore(subscribeLocale, activeLocale, activeLocale);
    return createElement(screen as ComponentType<Props & object>, props as Props & object);
  }
  return Object.assign(memo(PureScreen), { preload: screen.preload }) as LazyScreen<Props>;
}

function ScreenUnavailable() {
  return createPortal(
    <div
      role="alert"
      data-screen-unavailable
      className="fixed bottom-4 left-1/2 z-[100] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-danger/30 bg-card px-3.5 py-2.5 text-[13px] text-danger shadow-xl"
    >
      <span>{t("screenLoad.failed")}</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-raised"
      >
        {t("screenLoad.reload")}
      </button>
    </div>,
    document.body,
  );
}

export const ActivityPanel = lazyScreen("ActivityPanel", async () => (await import("./ActivityPanel")).ActivityPanel);
export const BotSettingsDialog = pureScreen(lazyScreen("BotSettingsDialog", async () => (await import("./BotSettingsDialog")).BotSettingsDialog));
export const InspectorPanel = lazyScreen("InspectorPanel", async () => (await import("./InspectorPanel")).InspectorPanel);
export const KeyboardShortcutsModal = lazyScreen("KeyboardShortcutsModal", async () => (await import("./KeyboardShortcutsModal")).KeyboardShortcutsModal);
export const NewBotDialog = lazyScreen("NewBotDialog", async () => (await import("./NewBotDialog")).NewBotDialog);
export const PluginsPanel = lazyScreen("PluginsPanel", async () => (await import("./PluginsPanel")).PluginsPanel);
export const TriggersPage = pureScreen(lazyScreen("TriggersPage", async () => (await import("./TriggersPage")).TriggersPage));
export const SettingsModal = pureScreen(lazyScreen("SettingsModal", async () => (await import("./SettingsModal")).SettingsModal));
export const SkillsFinderPage = lazyScreen("SkillsFinderPage", async () => (await import("./skills-finder/SkillsFinderPage")).SkillsFinderPage);
export const InboxPanel = lazyScreen("InboxPanel", async () => (await import("./inbox/InboxPanel")).InboxPanel);
export const CommandAllowlistDialog = lazyScreen("CommandAllowlistDialog", async () => (await import("./CommandAllowlistDialog")).CommandAllowlistDialog);
export const TraceDialog = lazyScreen("TraceDialog", async () => (await import("./usage/TraceView")).TraceDialog);

export function preloadOverNetwork(screen: { preload: () => Promise<unknown> }, _hostname = location.hostname): void {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  void screen.preload();
}

export function preloadScreens(hostname = location.hostname): () => void {
  const timer = window.setTimeout(() => {
    preloadOverNetwork(BotSettingsDialog, hostname);
    preloadOverNetwork(SettingsModal, hostname);
    preloadOverNetwork(PluginsPanel, hostname);
  }, 1500);
  return () => window.clearTimeout(timer);
}
