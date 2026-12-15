/**
 * ORIN 334-Skill Deterministic Router
 *
 * Prevents agents from wandering across all 334 installed GTM/engineering skills
 * by binding each specialist role + current task intent to a tight top-K subset.
 */

export interface SkillDescriptor {
  id: string;
  name: string;
  description: string;
  tags?: readonly string[];
  bodyChars?: number;
}

export type OrinRoleId =
  | "chief-of-staff"
  | "lead-researcher"
  | "signal-analyst"
  | "outreach-writer"
  | "crm-manager"
  | "campaign-operator"
  | "custom";

interface RoleSkillProfile {
  primaryDomains: readonly string[];
  secondaryDomains: readonly string[];
  blockedDomains: readonly string[];
  maxSkills: number;
}

export const ORIN_ROLE_SKILL_PROFILES: Record<OrinRoleId, RoleSkillProfile> = {
  "chief-of-staff": {
    primaryDomains: ["orchestration", "strategy", "gtm", "planning", "routing", "briefing", "qa", "review"],
    secondaryDomains: ["crm", "pipeline", "analytics", "outreach", "research"],
    blockedDomains: ["raw-scrape", "smtp-lowlevel"],
    maxSkills: 6,
  },
  "lead-researcher": {
    primaryDomains: ["prospecting", "lead", "research", "enrichment", "company", "domain", "maps", "directory", "osint", "icp"],
    secondaryDomains: ["linkedin", "contact", "qualification", "account"],
    blockedDomains: ["email-send", "copywriting", "campaign-schedule"],
    maxSkills: 6,
  },
  "signal-analyst": {
    primaryDomains: ["signal", "hiring", "jobs", "funding", "intent", "tech-stack", "scoring", "icp", "trigger", "monitor"],
    secondaryDomains: ["research", "analytics", "market", "competitor"],
    blockedDomains: ["email-send", "copywriting"],
    maxSkills: 6,
  },
  "outreach-writer": {
    primaryDomains: ["copywriting", "cold-email", "linkedin", "messaging", "sequence", "personalization", "hook", "follow-up", "cta", "objection"],
    secondaryDomains: ["positioning", "value-prop", "tone", "gtm"],
    blockedDomains: ["dns", "dmarc", "sqlite", "raw-scrape"],
    maxSkills: 6,
  },
  "crm-manager": {
    primaryDomains: ["crm", "sqlite", "pipeline", "dedupe", "hygiene", "enrichment", "stage", "tagging", "reporting", "csv"],
    secondaryDomains: ["verification", "deliverability", "analytics"],
    blockedDomains: ["copywriting", "raw-scrape"],
    maxSkills: 5,
  },
  "campaign-operator": {
    primaryDomains: ["deliverability", "dmarc", "spf", "mx", "smtp", "imap", "outbox", "approval", "cadence", "warmup", "linkedin", "composio", "campaign"],
    secondaryDomains: ["reply", "bounce", "compliance", "pacing"],
    blockedDomains: ["raw-scrape", "market-sizing"],
    maxSkills: 6,
  },
  custom: {
    primaryDomains: ["gtm", "research", "outreach", "crm", "automation"],
    secondaryDomains: ["analytics", "writing", "planning"],
    blockedDomains: [],
    maxSkills: 6,
  },
};

export interface RoutedSkillResult {
  role: OrinRoleId;
  selected: SkillDescriptor[];
  totalCatalogSize: number;
  prunedCount: number;
}

function normalizeRole(roleOrBotId: string | undefined): OrinRoleId {
  const raw = (roleOrBotId ?? "").toLowerCase().trim();
  if (raw.includes("chief")) return "chief-of-staff";
  if (raw.includes("lead") || raw.includes("research")) return "lead-researcher";
  if (raw.includes("signal") || raw.includes("analyst")) return "signal-analyst";
  if (raw.includes("writer") || raw.includes("copy") || raw.includes("outreach")) return "outreach-writer";
  if (raw.includes("crm") || raw.includes("hygiene")) return "crm-manager";
  if (raw.includes("campaign") || raw.includes("operator") || raw.includes("deliver")) return "campaign-operator";
  return "custom";
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
}

/**
 * Deterministically routes a 334-skill catalog down to the top-K relevant skills
 * for a given agent role and current user task prompt.
 */
export function routeSkillsForAgent(params: {
  roleOrBotId?: string;
  taskPrompt: string;
  catalog: readonly SkillDescriptor[];
  maxSkills?: number;
}): RoutedSkillResult {
  const role = normalizeRole(params.roleOrBotId);
  const profile = ORIN_ROLE_SKILL_PROFILES[role];
  const limit = Math.max(1, Math.min(params.maxSkills ?? profile.maxSkills, 8));
  const promptTokens = tokenize(params.taskPrompt);

  const scored = params.catalog.map((skill) => {
    const haystack = `${skill.id} ${skill.name} ${skill.description} ${(skill.tags ?? []).join(" ")}`.toLowerCase();
    const skillTokens = tokenize(haystack);

    let score = 0;

    for (const blocked of profile.blockedDomains) {
      if (haystack.includes(blocked)) {
        score -= 100;
      }
    }
    for (const primary of profile.primaryDomains) {
      if (haystack.includes(primary)) score += 10;
    }
    for (const secondary of profile.secondaryDomains) {
      if (haystack.includes(secondary)) score += 4;
    }
    for (const tok of promptTokens) {
      if (skillTokens.has(tok)) score += 6;
    }

    return { skill, score };
  });

  scored.sort((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id));

  const selected = scored
    .filter((entry) => entry.score > 0)
    .slice(0, limit)
    .map((entry) => entry.skill);

  return {
    role,
    selected,
    totalCatalogSize: params.catalog.length,
    prunedCount: Math.max(0, params.catalog.length - selected.length),
  };
}
