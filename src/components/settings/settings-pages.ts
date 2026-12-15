/** The 5 ORIN Settings tabs. */
export const SETTINGS_PAGES_IDS = [
  "ai",
  "features",
  "bots",
  "usage",
  "appearance",
] as const;

export type SettingsPageId = (typeof SETTINGS_PAGES_IDS)[number];

export const isSettingsPage = (value: string): value is SettingsPageId =>
  (SETTINGS_PAGES_IDS as readonly string[]).includes(value);
