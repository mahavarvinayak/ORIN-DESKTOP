import type { SettingsPageId } from "../settings-index";
import {
  OrinAppearancePage,
  OrinCrmLayersPage,
  OrinEmailLinkedInPage,
  OrinEnginesPage,
  OrinLicenseDiagnosticsPage,
} from "./OrinSettingsPages";

export function preloadSettingsPage(_page: SettingsPageId): Promise<void> {
  return Promise.resolve();
}

export function preloadSettingsPages(): Promise<void> {
  return Promise.resolve();
}

export function SettingsPageBody({ page }: { page: SettingsPageId; onShown?: () => void }) {
  switch (page) {
    case "ai":
      return <OrinEnginesPage />;
    case "features":
      return <OrinEmailLinkedInPage />;
    case "bots":
      return <OrinCrmLayersPage />;
    case "usage":
      return <OrinLicenseDiagnosticsPage />;
    case "appearance":
      return <OrinAppearancePage />;
    default:
      return <OrinEnginesPage />;
  }
}
