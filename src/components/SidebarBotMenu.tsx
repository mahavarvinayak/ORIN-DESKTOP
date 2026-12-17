import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Loader2, Pencil, SquarePen, Trash2, Type } from "lucide-react";
import { openBot, type Bot } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { cn } from "@/lib/cn";
import { useHeldMenuMotion } from "./MenuMotion";
import { t } from "@/lib/i18n";
import { allThreadRows, useDeleteAllThreads } from "./BotMenuDelete";
import { navigateThreadMenu } from "./BotProjects";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { userBotMenu } from "@/lib/own-team-bot";
import { mayRename, useTeamPeople } from "@/state/team-people";
import { MENU_ITEM, MENU_ITEM_SEPARATOR, MENU_SHEET } from "./menu-recipe";
import { useShowThreads } from "@/lib/thread-preferences";
import { useAdvancedMode } from "@/lib/interface-mode";
import { setOnlyThreadsUnfolded } from "@/lib/thread-fold-preferences";
import type { MenuState } from "./Sidebar";
import { ShortcutHint } from "./ShortcutHint";

export const BOT_MENU_ITEMS = ["New chat", "Edit bot", "Rename", "Clear chats", "Delete bot"] as const;

export function BotContextMenu(props: {
  menu: MenuState | null;
  onClose: () => void;
  onArchive?: (bot: Bot) => void;
  onDelete: (bot: Bot) => void;
  onMoveToSection?: (botId: string) => void;
  onNewFolder?: (botId: string) => void;
  onNewTaskFolder?: (botId: string) => void;
  onRename?: (botId: string) => void;
  onNewSection?: (botId: string) => void;
  tiles?: { primary: string | null };
}) {
  const { menu, onClose, onDelete, onRename } = props;
  const motion = useHeldMenuMotion(menu);
  const simpleMenu = !useAdvancedMode();
  const shown = motion.value;
  const store = useStoreRef();
  const dispatch = useStoreDispatch();
  const { bot, deleting, selectedIsBot, config } = useStoreSelector((state) => {
    if (!shown) return { bot: undefined, deleting: false, selectedIsBot: false, config: undefined };
    const found = state.bots.find((b) => b.id === shown.botId);
    return {
      bot: found,
      deleting: found ? state.deletingBots[found.id] === true : false,
      selectedIsBot: found ? state.selectedId === found.id : false,
      config: state.config,
    };
  }, sameFields);
  const showThreads = useShowThreads();
  const admin = useOwnerOrAdmin();
  const member = admin === false;
  const clearThreads = useDeleteAllThreads(simpleMenu);
  const team = useTeamPeople();
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element || !shown) return;
    const place = () => {
      const { width, height } = element.getBoundingClientRect();
      element.style.top = `${Math.max(8, Math.min(shown.y, window.innerHeight - height - 8))}px`;
      element.style.left = `${Math.max(8, Math.min(shown.x, window.innerWidth - width - 8))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });

  useEffect(() => {
    if (!menu) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menuRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-bot-menu]")) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [menu, onClose]);

  if (!motion.shown || !bot || !shown) return <>{clearThreads.dialog}</>;

  const user = userBotMenu(bot, team?.me?.email);
  const canRename = Boolean(onRename && (team ? mayRename(bot, team) : !config?.team));
  const threadRows = member ? [] : allThreadRows(bot);
  const canClear = !member && threadRows.length > 0;
  const canDelete = !deleting && (!member || (Boolean(team) && Boolean(user.delete) && user.delete !== "shared"));
  const deleteHint = deleting
    ? t("sidebar.bot.deleteCheckingTitle")
    : member && user.delete === "shared"
      ? t("sidebar.bot.deleteSharedAdminOnly")
      : undefined;

  const openForSettings = () => {
    if (selectedIsBot) dispatch({ type: "select", id: bot.id });
    else openBot(dispatch, bot, showThreads);
  };

  const item = (
    key: string,
    icon: React.ReactNode,
    label: string,
    onClick?: () => void,
    opts?: { danger?: boolean; disabled?: boolean; hint?: string; trailing?: React.ReactNode },
  ) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      data-bot-menu-item={key}
      disabled={opts?.disabled}
      onClick={() => {
        onClick?.();
        onClose();
      }}
      title={opts?.hint}
      className={cn(
        MENU_ITEM,
        opts?.danger ? "text-danger" : "text-ink",
        opts?.disabled ? "cursor-default opacity-40" : "hover:bg-menu-hover",
      )}
    >
      {icon}
      {label}
      {opts?.trailing && <span className="ms-auto">{opts.trailing}</span>}
    </button>
  );

  const newThreadHint = selectedIsBot ? <ShortcutHint id="new-thread" /> : undefined;

  return (
    <>
      {clearThreads.dialog}
      {createPortal(
        <div
          ref={menuRef}
          data-bot-menu
          data-sidebar
          role="menu"
          data-look="menu"
          aria-label={t("sidebar.bot.actions", { name: bot.name })}
          onKeyDown={navigateThreadMenu}
          style={{ top: shown.y, left: shown.x }}
          className={cn("fixed z-40 max-h-[calc(100dvh-16px)] w-max min-w-[198px] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain", MENU_SHEET, motion.className)}
          {...motion.exitProps}
        >
          {item(
            "new-chat",
            <SquarePen size={16} className="text-ink-secondary" />,
            "New chat",
            () => {
              if (simpleMenu) setOnlyThreadsUnfolded(bot.id);
              dispatch({ type: "newTask", botId: bot.id });
            },
            { disabled: bot.yourAccess === "view", trailing: newThreadHint },
          )}
          {item(
            "edit-bot",
            <Pencil size={16} className="text-ink-secondary" />,
            "Edit bot",
            () => {
              openForSettings();
              if (!store.state().settingsOpen) dispatch({ type: "toggleSettings", open: true });
            },
          )}
          {item(
            "rename",
            <Type size={16} className="text-ink-secondary" />,
            "Rename",
            () => onRename?.(bot.id),
            { disabled: !canRename },
          )}
          <div role="separator" className={MENU_ITEM_SEPARATOR} />
          {item(
            "clear-chats",
            <Trash2 size={16} />,
            "Clear chats",
            () => clearThreads.ask(bot.id),
            { danger: true, disabled: !canClear },
          )}
          {item(
            "delete-bot",
            deleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />,
            deleting ? t("sidebar.bot.deleteChecking") : "Delete bot",
            () => onDelete(bot),
            { danger: true, disabled: !canDelete, hint: deleteHint },
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
