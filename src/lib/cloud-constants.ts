import type { CloudColor } from "../types/cloud-buy";
import type { CloudSwatch } from "../types/cloud-list";

export const CLOUD_HOME_NAME = "My Cloud";

export const CLOUD_SWATCH_COLORS: Readonly<Record<CloudSwatch, CloudColor | null>> =
  Object.freeze({ blue: "blue", green: "teal", amber: "yellow", rose: "red", violet: "purple", slate: null });

export const CHECKOUT_SOURCES: readonly string[] = Object.freeze(["app_card", "app_howto", "app_menu", "app_settings",
  "app_routines", "app_pages", "app_whats_new_pro", "app_whats_new_team", "app_onboarding", "update_popup", "cloud_popup"]);

export const UPGRADE_SOURCES: readonly string[] = Object.freeze(["app_usage", "app_settings", "app_room", "upgrade_card_wait",
  "upgrade_card_memory", "upgrade_card_cpu", "upgrade_card_hours", "upgrade_card_disk", "upgrade_popup"]);
