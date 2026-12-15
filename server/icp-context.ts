// The saved ideal-customer profile, rendered for prompts and skill ranking. The profile lives in the CRM settings
// table (routes/icp.ts writes it), so every agent surface reads the same one.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "./config.ts";
import { getCrmService } from "./crm/service.ts";
import { parseIcp, type IcpProfile } from "./icp.ts";

const SETTING_KEY = "icp_profile";

interface CachedIcp {
  /** The settings text the render came from; a changed profile re-renders. */
  raw: string | null;
  profile: IcpProfile | null;
  block: string;
  terms: string;
}

let cached: CachedIcp | null = null;

/** No CRM database means nothing was ever saved, so a prompt build never pays to open (or create) one. */
function storedRaw(): string | null {
  if (!existsSync(join(DATA_DIR, "crm.sqlite"))) return null;
  return getCrmService().repositories.settings.get(SETTING_KEY)?.value ?? null;
}

function parseStored(raw: string | null): IcpProfile | null {
  if (raw === null) return null;
  try {
    return parseIcp(JSON.parse(raw));
  } catch {
    return null;
  }
}

function current(): CachedIcp {
  const raw = storedRaw();
  if (cached !== null && cached.raw === raw) return cached;
  const profile = parseStored(raw);
  cached = { raw, profile, block: icpPromptBlock(profile), terms: icpRankingText(profile) };
  return cached;
}

/** Clears the cached render after the profile is written, so the next turn sees it. */
export function invalidateIcpContext(): void {
  cached = null;
}

/** The saved profile, or null when none is saved (or the stored text no longer validates). */
export function readIcpProfile(): IcpProfile | null {
  return current().profile;
}

/** The prompt block for the saved profile, cached until the profile changes. Empty with no ICP. */
export function currentIcpPrompt(): string {
  return current().block;
}

/** Words for layer-skill ranking: the profile's own vocabulary, cached like the prompt block. */
export function currentIcpRankingText(): string {
  return current().terms;
}

/** A compact prompt block naming who the person sells to. Empty for no profile, so callers can drop it. */
export function icpPromptBlock(icp: IcpProfile | null): string {
  if (icp === null) return "";
  const lines = [
    "Your ideal customer (ICP), so you aim your work at the people who actually buy:",
    `- Roles: ${icp.roles.join(", ")}`,
    `- Industries: ${icp.industries.join(", ")}`,
    `- Company size: ${icp.companySize}`,
    `- Geography: ${icp.geography.countries.join(", ")}`,
    `- Offer: ${icp.offer}`,
    `- Value proposition: ${icp.valueProp}`,
  ];
  if (icp.triggers.length > 0) lines.push(`- Buying triggers: ${icp.triggers.join(", ")}`);
  return `\n\n${lines.join("\n")}\n`;
}

/** The same vocabulary as one line, for ranking skills against what the person sells. */
export function icpRankingText(icp: IcpProfile | null): string {
  if (icp === null) return "";
  return [
    ...icp.roles,
    ...icp.industries,
    icp.companySize,
    ...icp.geography.countries,
    icp.offer,
    icp.valueProp,
    ...icp.triggers,
  ].join(" ");
}
