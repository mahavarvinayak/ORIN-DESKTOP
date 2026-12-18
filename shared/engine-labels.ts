// Central user-facing display names for ORIN's internal engines, runtimes,
// layers, and CRM lead sources so raw upstream package names stay hidden.

const ENGINE_DISPLAY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  obscura: "Web Page Reader",
  "check-if-email-exists": "Email Verification",
  reacher: "Email Verification",
  checkdmarc: "Email Domain Checker",
  "google-maps-scraper": "Google Maps Finder",
  "google-maps": "Google Maps Finder",
  jobspy: "Job Boards",
  "jobspy-indeed": "Job Boards",
  "jobspy-google": "Job Boards",
  "jobspy-glassdoor": "Job Boards",
  "jobspy-zip_recruiter": "Job Boards",
  "jobspy-naukri": "Job Boards",
  "jobspy-linkedin": "LinkedIn Jobs",
  theharvester: "Company & Domain Lookup",
  "linkedin-mcp-server": "LinkedIn Connector",
  "linkedin-mcp": "LinkedIn Connector",
  "linkedin-connector": "LinkedIn Connector",
  "linkedin-agent-skill": "LinkedIn Research Skills",
  "linkedin-skills": "LinkedIn Playbook Skills",
  linkedin: "LinkedIn",
  composio: "One-Click Email",
  uv: "Python Runtime",
  go: "Helper Runtime",
  "agent-browser": "Built-in Browser",
  aiosmtplib: "Email Delivery Runtime",
  "imap-tools": "Inbox Sync Runtime",
  "gtm-agents": "GTM Research Skills",
  marketingskills: "Marketing Skills",
  "crm-engine": "Local CRM Storage",
  "email-engine": "Email Connections",
  "skill-router": "Skill Auto-Router",
  core: "ORIN Core Runtime",
});

const SOURCE_DISPLAY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  linkedin: "LinkedIn",
  "linkedin-jobs": "LinkedIn Jobs",
  "job-boards": "Job Boards",
  "local-directory": "Local Directory",
  "web-research": "Web Research",
  research: "Research",
  "lead-generation": "Lead Research",
  "domain-lookup": "Domain Lookup",
  "email-verification": "Email Verification",
  "connected-email": "Email",
  "funding-round": "Funding Round",
  "job-change": "Job Change",
  hiring: "Hiring Signal",
  referral: "Referral",
  inbound: "Inbound",
  manual: "Manual",
  import: "Imported",
  csv: "Imported",
});

const INTERNAL_NAME_PARENS_RE =
  /\s*\((?:reacher|obscura|checkdmarc|jobspy|theharvester|google-maps-scraper|check-if-email-exists|linkedin-mcp-server|composio|uv)\)/giu;

/** Returns a friendly, neutral display label for an internal engine/layer id. */
export function engineDisplayLabel(id: string | undefined, fallback?: string): string {
  const key = (id ?? "").trim().toLowerCase();
  if (key && ENGINE_DISPLAY_LABELS[key]) return ENGINE_DISPLAY_LABELS[key]!;
  const raw = (fallback ?? id ?? "").trim();
  if (!raw) return "Tool";
  const rawKey = raw.toLowerCase();
  if (ENGINE_DISPLAY_LABELS[rawKey]) return ENGINE_DISPLAY_LABELS[rawKey]!;
  return raw
    .replace(INTERNAL_NAME_PARENS_RE, "")
    .replace(/\bLinkedIn MCP(?:\s+(?:Server|Bridge))?\b/giu, "LinkedIn Connector")
    .replace(/\bJobSpy\b/giu, "Job Boards")
    .replace(/\btheHarvester\b/giu, "Company & Domain Lookup")
    .replace(/\bCheckDMARC\b/giu, "Email Domain Checker")
    .replace(/\bObscura\b/giu, "Web Page Reader")
    .replace(/\bComposio\b/giu, "One-Click Email")
    .replace(/\s{2,}/gu, " ")
    .trim();
}

/** Normalizes noisy or raw-engine CRM lead sources into clean canonical slugs while keeping clean slugs intact. */
export function normalizeLeadSource(raw: string | undefined): string {
  const trimmed = (raw ?? "").replace(INTERNAL_NAME_PARENS_RE, "").trim();
  if (!trimmed) return "research";

  // Strip noisy compound suffixes such as "jobspy + company site" or "linkedin | web".
  const primary = trimmed.split(/\s*(?:\+|\||\/|->|,)\s*/u)[0]?.trim() ?? trimmed;
  const candidate = primary || trimmed;

  if (/^(?:jobspy|scrape[_-]?jobs)(?:[-_\s]+linkedin)$/iu.test(candidate)) return "linkedin-jobs";
  if (/^(?:jobspy|scrape[_-]?jobs)(?:[-_\s]+.+)?$/iu.test(candidate)) return "job-boards";
  if (/^(?:google[-_\s]?maps(?:[-_\s]?scraper|[-_\s]?finder)?|gmaps|maps[-_\s]?scraper)$/iu.test(candidate)) {
    return "local-directory";
  }
  if (/^(?:linkedin[-_\s]?mcp(?:[-_\s]?server)?|linkedin[-_\s]?connector)$/iu.test(candidate)) return "linkedin";
  if (/^(?:linkedin[-_\s]?jobs?)$/iu.test(candidate)) return "linkedin-jobs";
  if (/^(?:theharvester|harvester|domain[-_\s]?osint|osint)$/iu.test(candidate)) return "domain-lookup";
  if (/^(?:obscura|stealth[-_\s]?reader|agent[-_\s]?browser|web[-_\s]?scraper|web[-_\s]?page[-_\s]?reader)$/iu.test(candidate)) {
    return "web-research";
  }
  if (/^(?:checkdmarc|check[-_\s]?if[-_\s]?email[-_\s]?exists|reacher)$/iu.test(candidate)) {
    return "email-verification";
  }
  if (/^composio$/iu.test(candidate)) return "connected-email";

  // Keep already-clean lowercase slug tokens untouched (e.g. "linkedin", "funding-round", "research").
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(candidate) && candidate === trimmed) return candidate;
  const slug = candidate
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slug || "research";
}

/** Converts a CRM lead source (canonical or legacy) into a clean UI label. */
export function formatLeadSourceLabel(raw: string | undefined): string {
  const slug = normalizeLeadSource(raw);
  const mapped = SOURCE_DISPLAY_LABELS[slug];
  if (mapped) return mapped;
  return slug
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
