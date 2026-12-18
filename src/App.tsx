import { ArrowLeft, ChevronLeft, Loader2, Menu } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { serverFetch } from "@/lib/relay-server";

import { ChatNotice } from "@/components/ChatErrorBanner";
import { ChatView } from "@/components/ChatView";
import { CommandPalette } from "@/components/CommandPalette";
import {
  DesktopCapabilitiesProvider,
  WindowDragStrip,
  useCaptionChrome,
  useDesktopCapabilities,
  windowFramed,
} from "@/components/DesktopCapabilities";
import { HandoffExchangeHost } from "@/components/HandoffExchange";
import { NewBotNameHost } from "@/components/NewBotName";
import { NotificationRail, NotificationsPanel } from "@/components/NotificationsPanel";
import { OrinAvatar } from "@/components/OrinAvatar";
import { Sidebar } from "@/components/Sidebar";
import { ThreadRefsProvider } from "@/components/ThreadRefs";
import { WindowCaptionButtons } from "@/components/WindowCaptionButtons";
import { WindowFrameBar } from "@/components/WindowFrameBar";
import {
  LazyFirstConversationTour,
  LazyGuidedTour,
} from "@/components/lazy-overlays";
import {
  ActivityPanel,
  BotSettingsDialog,
  InboxPanel,
  InspectorPanel,
  KeyboardShortcutsModal,
  PluginsPanel,
  SettingsModal,
  preloadScreens,
} from "@/components/lazy-screens";
import { ForkPanel, GroupView, NoEngines } from "@/components/lazy-views";
import { isSettingsPage } from "@/components/settings/settings-pages";
import { CrmShell } from "@/crm/components/CrmShell";
import { ObjectSidebar, type CrmObjectId } from "@/crm/components/ObjectSidebar";
import { RecordPanel } from "@/crm/components/RecordPanel";
import { SavedViewsProvider, useSavedViewsContext } from "@/crm/components/SavedViewsProvider";
import { CRM_ROUTES, parseCrmRecordPath } from "@/crm/lib/routes";
import { useBotListDrawer } from "@/hooks/use-bot-list-drawer";
import { useExternalChatLinks, useDesktopNotificationOpens } from "@/hooks/use-external-chat-links";
import { usePhoneBack } from "@/hooks/use-phone-back";
import { useReadShownChatOnFocus } from "@/hooks/use-read-shown-chat";
import { useRememberedSidePanel } from "@/hooks/use-remembered-side-panel";
import { useSwitchHold } from "@/hooks/use-switch-hold";
import { useUsageSnapshot } from "@/hooks/use-usage-snapshot";
import { useAppLoadSignal } from "@/lib/app-load";
import { loadingLine } from "@/lib/app-loading";
import { botUnreadCount, showBrowserUnread } from "@/lib/bot-unread";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import {
  botCycleStep,
  isFocusComposerShortcut,
  shouldOpenKeyboardShortcuts,
} from "@/lib/keyboard-shortcuts";
import { effectiveLanguage, useLanguageChoice, usePageLanguage } from "@/lib/language-preference";
import { useNotificationFeed } from "@/lib/notification-preferences";
import { noEnginesDue } from "@/lib/onboarding";
import { closeSidePanels } from "@/lib/page-open";
import { phoneBackStep, phoneBackSteps } from "@/lib/phone-back";
import {
  anySidePanel,
  panelsMovingSidebar,
  sidebarFoldsForPanel,
  type OpenSidePanels,
} from "@/lib/sidebar-fold";
import { nextShortcutBot, shortcutBots, shownBotIds } from "@/lib/sidebar-shortcut-order";
import { isStartFreshShortcut, startFreshRefusal } from "@/lib/start-fresh";
import { useShowThreads } from "@/lib/thread-preferences";
import { useConnectLink } from "@/lib/use-connect-link";
import {
  PHONE_LAYOUT,
  SIDEBAR_AND_NARROW_PANEL_FIT,
  SIDEBAR_AND_PANEL_FIT,
  SIDEBAR_INLINE,
  useMediaQuery,
} from "@/lib/use-media-query";
import { OnboardingFlow } from "@/onboarding/OnboardingFlow";
import { closeInbox, setInboxSupport, useInboxPanel } from "@/state/inbox";
import { newChatBot } from "@/state/new-chat";
import { api, openBot, StoreProvider, type AppSettingsSection } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { usePrefetchedSwitch, useReadAhead } from "@/state/use-thread-prefetch";

const CRM_PATH_BY_OBJECT: Record<CrmObjectId, string> = {
  overview: "/crm",
  pipeline: "/crm/opportunities",
  companies: "/crm/companies",
  people: "/crm/people",
  campaigns: "/crm/campaigns",
  inbox: "/crm/replies",
  tasks: "/crm/tasks",
  analytics: "/crm/analytics",
  connections: "/crm/connections",
  settings: "/crm/settings",
};

function crmObjectForPath(path: string): CrmObjectId {
  const entry = (Object.entries(CRM_PATH_BY_OBJECT) as Array<[CrmObjectId, string]>).find(([, route]) =>
    route === "/crm" ? path === "/crm" : path === route || path.startsWith(`${route}/`),
  );
  return entry ? entry[0] : "overview";
}

function CrmAppBody({ path, onNavigate }: { path: string; onNavigate: (path: string) => void }) {
  const record = parseCrmRecordPath(path);
  const route =
    record === null
      ? CRM_ROUTES.find((candidate) => candidate.path === path) ?? CRM_ROUTES[0]!
      : null;
  const Page = route?.element ?? CRM_ROUTES[0]!.element;
  const { views, activeView, selectView } = useSavedViewsContext();

  const sidebar = (
    <ObjectSidebar
      activeId={record === null && route ? crmObjectForPath(route.path) : crmObjectForPath(path)}
      onSelect={(id) => onNavigate(CRM_PATH_BY_OBJECT[id])}
      onNavigate={onNavigate}
      savedViews={views.map((view) => ({ id: view.id, label: view.name }))}
      activeViewId={activeView?.id}
      onSelectView={(id) => {
        const view = views.find((candidate) => candidate.id === id);
        if (!view) return;
        selectView(view);
        onNavigate(`/crm/${view.object}`);
      }}
      footer={
        <button
          type="button"
          onClick={() => onNavigate("/")}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-hairline bg-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-ink/[0.08]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Agents
        </button>
      }
    />
  );

  return (
    <CrmShell sidebar={sidebar}>
      <Page />
      {record && (
        <RecordPanel
          object={record.object}
          id={record.id}
          title={CRM_ROUTES.find((candidate) => candidate.path === `/crm/${record.object}`)?.label ?? record.object}
          onClose={() => onNavigate(`/crm/${record.object}`)}
        />
      )}
    </CrmShell>
  );
}

function CrmApp({ path, onNavigate }: { path: string; onNavigate: (path: string) => void }) {
  return (
    <SavedViewsProvider>
      <CrmAppBody path={path} onNavigate={onNavigate} />
    </SavedViewsProvider>
  );
}

function OrinMainShell({ onNavigate }: { onNavigate: (path: string) => void }) {
  const store = useStoreRef();
  const { dispatch } = store;
  const state = useStoreSelector(
    (s) => ({
      bots: s.bots,
      groups: s.groups,
      selectedId: s.selectedId,
      newChat: s.newChat,
      activeView: s.activeView,
      routinesFocus: s.routinesFocus,
      settingsOpen: s.settingsOpen,
      pluginsOpen: s.pluginsOpen,
      inspectorOpen: s.inspectorOpen,
      activityOpen: s.activityOpen,
      notificationsOpen: s.notificationsOpen,
      shortcutsOpen: s.shortcutsOpen,
      appSettingsOpen: s.appSettingsOpen,
      forkPanel: s.forkPanel,
      connected: s.connected,
      instances: s.instances,
      config: s.config,
      hydrated: s.hydrated,
      computerOpen: s.computerOpen,
      notice: s.notice,
      error: s.error,
    }),
    sameFields,
  );

  const {
    bots,
    groups,
    selectedId,
    newChat,
    activeView,
    routinesFocus,
    settingsOpen,
    pluginsOpen,
    inspectorOpen,
    activityOpen,
    notificationsOpen,
    shortcutsOpen,
    appSettingsOpen,
    forkPanel,
    connected,
    instances,
    config,
    hydrated,
    computerOpen,
    notice,
  } = state;

  const showThreads = useShowThreads();
  const advanced = useAdvancedMode();
  const languageChoice = useLanguageChoice();
  const language = effectiveLanguage(languageChoice, config?.language);
  usePageLanguage(language, Boolean(appSettingsOpen && isSettingsPage("appearance")));

  const { capabilities } = useDesktopCapabilities();
  const { dragProps, noDragStyle } = useCaptionChrome();
  const framed = windowFramed(capabilities);

  const bot = useMemo(
    () => bots.find((candidate) => candidate.id === selectedId) ?? bots.find((candidate) => !candidate.hidden) ?? null,
    [bots, selectedId],
  );
  const group = useMemo(() => groups.find((candidate) => candidate.id === selectedId) ?? null, [groups, selectedId]);
  const chatBot = !group ? bot : null;

  const phoneLayout = useMediaQuery(PHONE_LAYOUT, false);
  const externalSource = useMemo(() => ({ hydrated, read: store.state }), [hydrated, store.state]);
  const rememberedPlace = useMemo(
    () => ({ activeView, computerOpen, inspectorOpen, appSettingsOpen }),
    [activeView, computerOpen, inspectorOpen, appSettingsOpen],
  );

  useAppLoadSignal();
  useConnectLink(dispatch, false);
  // ORIN desktop does not ship the upstream Team Inbox backend; disable polling to avoid 404 loops.
  useEffect(() => { setInboxSupport("no"); }, []);
  useEffect(() => {
    const subscribe = window.ogb?.onOpenAppSettings
      ?? (window.ogb as { onOpenSettings?: (cb: (section?: string) => void) => () => void } | undefined)?.onOpenSettings;
    if (typeof subscribe !== "function") return;
    return subscribe((section) => {
      const target = (section && section !== "general" ? section : "overview") as AppSettingsSection;
      dispatch({ type: "toggleAppSettings", open: true, section: target });
    });
  }, [dispatch]);
  useExternalChatLinks(externalSource, dispatch);
  useDesktopNotificationOpens(externalSource, dispatch);
  useRememberedSidePanel(rememberedPlace, dispatch, { enabled: !phoneLayout, inspector: advanced });
  usePrefetchedSwitch(chatBot ?? undefined);
  useReadAhead(store.state);
  useReadShownChatOnFocus();
  useUsageSnapshot();
  useEffect(() => preloadScreens(), []);

  const unreadCount = useMemo(
    () => bots.reduce((sum, entry) => sum + botUnreadCount(entry), 0),
    [bots],
  );
  useEffect(() => {
    showBrowserUnread(unreadCount);
  }, [unreadCount]);

  const drawnChat = useMemo(() => {
    if (activeView !== "chat" || group || !chatBot) return undefined;
    return newChatBot(chatBot, newChat);
  }, [activeView, group, chatBot, newChat]);

  const shownBot =
    useSwitchHold(activeView === "chat" ? drawnChat : undefined, (id) => {
      const held = bots.find((candidate) => candidate.id === id);
      return held ? newChatBot(held, newChat) : undefined;
    }) ??
    drawnChat ??
    (chatBot ? newChatBot(chatBot, newChat) : null);

  const inboxPanel = useInboxPanel();
  const inboxShown = inboxPanel.open;
  const notificationFeed = useNotificationFeed();
  const sidebarInline = useMediaQuery(SIDEBAR_INLINE, true);
  const sidebarAndPanelFit = useMediaQuery(SIDEBAR_AND_PANEL_FIT, true);
  const sidebarAndNarrowPanelFit = useMediaQuery(SIDEBAR_AND_NARROW_PANEL_FIT, true);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const freshPending = useRef(new Set<string>());

  const {
    open: drawerOpen,
    show: openDrawer,
    hide: hideDrawer,
    back: drawerBack,
    backSteps: drawerBackSteps,
  } = useBotListDrawer({
    selectedId,
    botThread: chatBot?.threadId,
    groupThread: group?.threadId,
    view: activeView,
    pluginsOpen,
    settingsOpen,
  });

  const closeDrawer = useCallback(() => {
    hideDrawer();
    menuButtonRef.current?.focus();
  }, [hideDrawer]);

  const sidePanels: OpenSidePanels = {
    simple: !advanced,
    remoteClient: false,
    bot: Boolean(bot) && settingsOpen,
    room: false,
    inbox: inboxShown,
    inboxWide: inboxPanel.wide === true,
    notifications: notificationFeed && notificationsOpen,
    wide: (Boolean(bot) && (inspectorOpen || activityOpen)) || Boolean(forkPanel),
  };
  const panelOpen = anySidePanel(sidePanels);
  const collapseSidebar = sidebarFoldsForPanel(sidePanels, {
    wide: sidebarAndPanelFit,
    narrow: sidebarAndNarrowPanelFit,
  });
  const sidebarBesidePanel = anySidePanel(panelsMovingSidebar(sidePanels)) && !sidebarAndPanelFit;

  const calendarFocus = activeView === "routines" && routinesFocus.view === "calendar";
  const backPlace = {
    calendar: calendarFocus,
    drawerOpen,
    panelOpen,
    preview: false,
    appsPage: pluginsOpen,
    drawerSteps: drawerBackSteps,
  };
  usePhoneBack(phoneLayout, phoneBackSteps(backPlace), () => {
    const step = phoneBackStep(backPlace);
    if (step === "calendar") return dispatch({ type: "showRoutines", view: "list", botId: routinesFocus.botId });
    if (step === "apps-page") dispatch({ type: "togglePlugins", open: false });
    if (step !== "panels") return drawerBack();
    closeSidePanels(dispatch);
    dispatch({ type: "toggleNotifications", open: false });
    dispatch({ type: "closeForkPanel" });
    closeInbox();
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || shortcutsOpen) return;
      if (shouldOpenKeyboardShortcuts(e)) {
        e.preventDefault();
        dispatch({ type: "toggleShortcuts", open: true });
        return;
      }
      if (isFocusComposerShortcut(e)) {
        const composer = document.querySelector<HTMLTextAreaElement>('[data-tour="composer"] textarea:not([disabled])');
        if (composer) {
          e.preventDefault();
          requestAnimationFrame(() => composer.focus());
        }
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const visibleBots = shortcutBots(
        bots.filter((b) => !b.hidden),
        shownBotIds(document.querySelector("[data-sidebar-root]")),
      );
      const step = e.shiftKey ? botCycleStep(e) : null;
      const newThreadKey = e.key.toLowerCase() === "t" && !e.shiftKey && !e.altKey;
      if (isStartFreshShortcut(e)) {
        const selected = bots.find((candidate) => candidate.id === selectedId && !candidate.hidden);
        if (
          !e.repeat &&
          selected &&
          chatBot &&
          activeView === "chat" &&
          selected.yourAccess !== "view" &&
          !chatBot.switchingTo &&
          startFreshRefusal(chatBot) === null &&
          !freshPending.current.has(selected.id)
        ) {
          e.preventDefault();
          freshPending.current.add(selected.id);
          void api(`/api/bots/${selected.id}/start-fresh`, {
            method: "POST",
            body: JSON.stringify({ threadId: chatBot.threadId }),
          })
            .catch((cause: unknown) =>
              dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }),
            )
            .finally(() => freshPending.current.delete(selected.id));
        }
        return;
      }
      if ((e.key.toLowerCase() === "n" || newThreadKey) && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey || newThreadKey) {
          const selected = bots.find((candidate) => candidate.id === selectedId && !candidate.hidden);
          if (!e.repeat && selected && selected.yourAccess !== "view") dispatch({ type: "newTask", botId: selected.id });
        } else {
          dispatch({ type: "newBot" });
        }
      } else if (/^[1-9]$/.test(e.key)) {
        const target = visibleBots[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          openBot(dispatch, target, showThreads);
        }
      } else if (step !== null) {
        const next = nextShortcutBot(visibleBots, selectedId, step);
        if (next) {
          e.preventDefault();
          openBot(dispatch, next, showThreads);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bots, selectedId, activeView, shortcutsOpen, chatBot, showThreads, dispatch]);

  const noEngines = noEnginesDue({ connected, instances });
  const sidebarOpen = sidebarInline ? true : drawerOpen;

  return (
    <div className="relative flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-ink">
      {framed && <WindowFrameBar />}
      {!framed && <WindowDragStrip />}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          open={sidebarOpen}
          onClose={closeDrawer}
          collapseToIcons={collapseSidebar}
          besidePanel={sidebarBesidePanel}
        />

        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
          {!sidebarInline && (
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-hairline/40 px-3" {...dragProps}>
              <button
                ref={menuButtonRef}
                type="button"
                onClick={openDrawer}
                style={noDragStyle}
                aria-label={t("sidebar.newChat.open")}
                className="flex size-8 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised hover:text-ink"
              >
                {drawerOpen ? <ChevronLeft size={18} /> : <Menu size={18} />}
              </button>
              <div className="flex items-center gap-2" style={noDragStyle}>
                <button
                  type="button"
                  onClick={() => onNavigate("/crm")}
                  className="rounded-lg border border-hairline/50 px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-raised hover:text-ink"
                >
                  CRM
                </button>
                <WindowCaptionButtons visible={framed} />
              </div>
            </div>
          )}

          {notice && <ChatNotice notice={notice} />}

          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {activeView === "routines" ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                <h2 className="text-[18px] font-semibold text-ink">Automations</h2>
                <p className="max-w-[420px] text-[13px] leading-5 text-ink-secondary">
                  Scheduled background routines are not enabled in this desktop edition yet. Manage automated outbound sequences from CRM Campaigns.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate("/crm/campaigns")}
                    className="rounded-lg bg-accent px-3.5 py-2 text-[13px] font-medium text-white hover:opacity-90"
                  >
                    Open CRM Campaigns
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = chatBot ?? bots.find((candidate) => !candidate.hidden);
                      if (target) openBot(dispatch, target, showThreads);
                      else dispatch({ type: "select", id: "" });
                    }}
                    className="rounded-lg border border-hairline px-3.5 py-2 text-[13px] font-medium text-ink-secondary hover:bg-raised hover:text-ink"
                  >
                    Back to chat
                  </button>
                </div>
              </div>
            ) : noEngines ? (
              <div className="flex min-w-0 flex-1 overflow-y-auto">
                <NoEngines />
              </div>
            ) : group ? (
              <GroupView group={group} />
            ) : shownBot ? (
              <HandoffExchangeHost bot={shownBot}>
                <ChatView bot={shownBot} />
              </HandoffExchangeHost>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <OrinAvatar size={48} />
                <div className="flex items-center gap-2 text-sm text-ink-secondary">
                  <Loader2 size={15} className="animate-spin" />
                  <span>{t(loadingLine({ connected, hydrated: Boolean(hydrated), developer: false }).text)}</span>
                </div>
              </div>
            )}

            {bot && settingsOpen && <BotSettingsDialog bot={bot} overlay={!sidebarAndPanelFit} />}
            {bot && inspectorOpen && <InspectorPanel bot={bot} />}
            {bot && activityOpen && <ActivityPanel bot={bot} />}
            {forkPanel && <ForkPanel />}
            {inboxShown && <InboxPanel />}
            {notificationFeed && notificationsOpen && <NotificationsPanel />}
          </div>
        </main>

        {notificationFeed && <NotificationRail />}
      </div>

      {pluginsOpen && <PluginsPanel />}
      {appSettingsOpen && <SettingsModal />}
      {shortcutsOpen && (
        <KeyboardShortcutsModal
          open={shortcutsOpen}
          onClose={() => dispatch({ type: "toggleShortcuts", open: false })}
        />
      )}
      <CommandPalette />
      <NewBotNameHost />
      <LazyGuidedTour />
      <LazyFirstConversationTour />
    </div>
  );
}

export default function App() {
  const [route, setRoute] = useState(() => window.location.pathname);
  const [bootChecked, setBootChecked] = useState(() => window.location.pathname.startsWith("/onboarding"));

  const navigate = useCallback((to: string) => {
    if (to === window.location.pathname) return;
    window.history.pushState(null, "", to);
    setRoute(window.location.pathname);
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const [bootError, setBootError] = useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);

  // First-run boot gate: enforce License -> Parallax Engine Installer -> Welcome -> Onboarding
  useEffect(() => {
    if (bootChecked) return;
    let cancelled = false;
    setBootError(null);
    void (async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const res = await serverFetch("/api/onboarding/status", { signal: AbortSignal.timeout(6_000) });
          if (res.ok) {
            const data = (await res.json()) as { licensed?: boolean; onboardingCompleted?: boolean };
            if (!cancelled && !data.onboardingCompleted) {
              window.history.replaceState(null, "", "/onboarding");
              setRoute("/onboarding");
            }
            if (!cancelled) setBootChecked(true);
            return;
          }
        } catch {
          // Retry once before showing a retry prompt instead of bypassing the onboarding gate.
        }
        if (attempt === 0 && !cancelled) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }
      if (!cancelled) setBootError("Could not reach the local ORIN server. Check that ORIN is running and try again.");
    })();
    return () => { cancelled = true; };
  }, [bootChecked, bootAttempt]);

  if (!bootChecked) {
    return (
      <div className="flex h-dvh w-screen flex-col items-center justify-center gap-3 bg-[#080A0F] text-slate-200">
        {bootError ? (
          <>
            <p className="max-w-[360px] text-center text-[13px] text-slate-300">{bootError}</p>
            <button
              type="button"
              onClick={() => setBootAttempt((n) => n + 1)}
              className="mt-1 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-[12px] font-medium text-slate-100 hover:bg-slate-800"
            >
              Retry
            </button>
          </>
        ) : (
          <>
            <Loader2 size={20} className="animate-spin text-amber-300" />
            <span className="font-mono text-[12px] tracking-[0.12em] text-slate-400 uppercase">Starting ORIN…</span>
          </>
        )}
      </div>
    );
  }

  if (route.startsWith("/onboarding")) {
    return (
      <DesktopCapabilitiesProvider>
        <div className="h-dvh w-screen overflow-y-auto bg-app text-ink">
          <OnboardingFlow onNavigate={navigate} />
        </div>
      </DesktopCapabilitiesProvider>
    );
  }

  if (route.startsWith("/crm")) {
    return (
      <DesktopCapabilitiesProvider>
        <CrmApp path={route} onNavigate={navigate} />
      </DesktopCapabilitiesProvider>
    );
  }

  return (
    <StoreProvider>
      <DesktopCapabilitiesProvider>
        <ThreadRefsProvider>
          <OrinMainShell onNavigate={navigate} />
        </ThreadRefsProvider>
      </DesktopCapabilitiesProvider>
    </StoreProvider>
  );
}
