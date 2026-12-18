import { Layers, Mail, Palette, ShieldCheck, Sparkles, type LucideIcon } from "lucide-react";
import type { AppSettingsSection, SettingsPageId } from "@/state/store";
import { isSettingsPage } from "./settings-pages";

export type { SettingsPageId };
export type SettingsOwner = "orin";

export interface SettingsContext {
  desktop: boolean;
  here: boolean;
  home: boolean;
  cloud: boolean;
  team: boolean;
  client: boolean;
  admin: boolean;
  places: boolean;
  organization: boolean;
  environments: boolean;
  installations: boolean;
  skills: boolean;
  advanced: boolean;
  storage?: boolean;
  savedSteps?: boolean;
}

export interface SettingsPage {
  id: SettingsPageId;
  owner: SettingsOwner;
  label: string;
  icon: LucideIcon;
  synonyms: string[];
  when: (ctx: SettingsContext) => boolean;
}

/** ORIN's clean 5-tab Settings structure. */
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    id: "ai",
    owner: "orin",
    label: "AI & Models",
    icon: Sparkles,
    synonyms: ["engines", "models", "ai", "claude", "codex", "antigravity", "gemini", "opencode", "ollama", "api", "keys", "harness"],
    when: () => true,
  },
  {
    id: "features",
    owner: "orin",
    label: "Email & LinkedIn",
    icon: Mail,
    synonyms: ["email", "gmail", "outlook", "smtp", "imap", "linkedin", "connector", "connectors"],
    when: () => true,
  },
  {
    id: "bots",
    owner: "orin",
    label: "CRM & Tools",
    icon: Layers,
    synonyms: ["crm", "tools", "layers", "icp", "pipeline", "job boards", "maps", "domain lookup", "runtime", "research"],
    when: () => true,
  },
  {
    id: "usage",
    owner: "orin",
    label: "License & Diagnostics",
    icon: ShieldCheck,
    synonyms: ["license", "ed25519", "hardware", "key", "diagnostics", "health", "version", "usage"],
    when: () => true,
  },
  {
    id: "appearance",
    owner: "orin",
    label: "Appearance",
    icon: Palette,
    synonyms: ["appearance", "theme", "dark", "light", "font", "profile", "about me", "display name"],
    when: () => true,
  },
];

export const OWNERS: readonly SettingsOwner[] = ["orin"];

export const pageById = (id: SettingsPageId): SettingsPage =>
  SETTINGS_PAGES.find((page) => page.id === id) ?? SETTINGS_PAGES[0]!;

export function visiblePages(_ctx: SettingsContext): SettingsPage[] {
  return [...SETTINGS_PAGES];
}

export interface SettingsTarget {
  page: SettingsPageId;
  anchor?: string;
}

const FALLBACK_PAGE_MAP: Record<string, SettingsPageId> = {
  overview: "ai",
  devices: "ai",
  desktops: "bots",
  vault: "usage",
  transfer: "bots",
  storage: "usage",
  data: "usage",
  people: "bots",
  installations: "bots",
  account: "usage",
  app: "usage",
  general: "appearance",
  privacy: "usage",
  engines: "ai",
  connections: "features",
  skills: "bots",
  updates: "usage",
};

export function resolveSettingsTarget(requested: AppSettingsSection, _ctx: SettingsContext): SettingsTarget {
  if (isSettingsPage(requested)) {
    const known = SETTINGS_PAGES.find((p) => p.id === requested);
    if (known) return { page: known.id };
  }
  const mapped = FALLBACK_PAGE_MAP[requested];
  return { page: mapped ?? "ai" };
}

export function needsAdvanced(_target: SettingsTarget, _ctx: SettingsContext): boolean {
  return false;
}

export const fullContext = (over: Partial<SettingsContext> = {}): SettingsContext => ({
  desktop: true,
  here: true,
  home: true,
  cloud: false,
  team: false,
  client: false,
  admin: true,
  places: false,
  organization: false,
  environments: false,
  installations: false,
  skills: true,
  advanced: true,
  ...over,
});

export interface SearchHit {
  page: SettingsPage;
  anchor?: string;
  label: string;
}

export function searchSettings(rawQuery: string): SearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  return SETTINGS_PAGES.filter(
    (p) => p.label.toLowerCase().includes(q) || p.synonyms.some((s) => s.includes(q)),
  ).map((page) => ({ page, label: page.label }));
}
