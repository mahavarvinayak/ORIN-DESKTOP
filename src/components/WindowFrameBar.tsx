import { Settings } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { CHROME_EYES, CHROME_GRADIENT } from "@/lib/mascot";
import { useStoreDispatch } from "@/state/store-select";
import { captionChrome, useDesktopCapabilities, windowFramed } from "./DesktopCapabilities";
import { NotificationBell } from "./NotificationsPanel";
import { OrinAvatar } from "./OrinAvatar";

export const FRAME_BAR_BUTTON =
  "flex size-[22px] shrink-0 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-ink/[0.07] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus";

export function WindowFrameBar({
  notifications = false,
}: {
  notifications?: boolean;
  sidebarUpdate?: boolean;
  railInSidebar?: boolean;
}) {
  const { capabilities } = useDesktopCapabilities();
  const dispatch = useStoreDispatch();
  const framed = windowFramed(capabilities);
  if (!framed) return null;
  const mac = capabilities.windowChrome === "mac-inset";
  const { dragProps } = captionChrome(capabilities.windowChrome);
  return (
    <div
      data-window-frame-bar
      {...dragProps}
      className="grid h-7 shrink-0 grid-cols-[1fr_auto_1fr] items-center bg-frame"
    >
      <div className={cn("flex items-center gap-1", mac ? "pl-20" : "pl-3")} />
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium tracking-[0.02em] text-ink-secondary">
        <OrinAvatar size={15} animated={false} state="idle" gradient={CHROME_GRADIENT} eyeColor={CHROME_EYES} />
        <span className="truncate">ORIN</span>
      </span>
      <div className={cn("flex items-center justify-end gap-0.5", mac ? "pr-2" : "pr-[140px]")}>
        {notifications && <NotificationBell bar={FRAME_BAR_BUTTON} />}
        <button
          type="button"
          data-frame-settings
          aria-label={t("sidebar.menu.settings")}
          title={t("sidebar.menu.settings")}
          onClick={() => dispatch({ type: "toggleAppSettings", open: true })}
          className={FRAME_BAR_BUTTON}
        >
          <Settings size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
