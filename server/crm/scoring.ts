// ICP fit scoring for CRM opportunities: how well a lead matches the saved ideal-customer profile, 0-100.
import type { IcpProfile } from "../icp.ts";

/** What is known about a lead when it is scored; every field is optional because imports and creates carry different data. */
export interface OpportunityFit {
  company?: string;
  industry?: string;
  companySize?: string;
  title?: string;
  location?: string;
  source?: string;
  proofHook?: string;
  value?: string;
}

const MAX_SCORE = 100;
const STOPWORDS = new Set(["and", "are", "for", "from", "the", "that", "this", "with", "you", "your", "our", "their", "they", "who", "what", "when", "where", "how", "all", "any", "can", "into", "out", "not", "but", "its", "it's"]);

function normalize(text: string | undefined): string {
  return (text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function words(text: string): string[] {
  return normalize(text).split(" ").filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

/** A phrase matches as a whole, or every meaningful word of it appears (so "VP Sales" also fits "Vice President, Sales"). */
function containsTerm(haystack: string, term: string): boolean {
  const needle = normalize(term);
  if (needle.length === 0 || haystack.length === 0) return false;
  if (haystack.includes(needle)) return true;
  const parts = words(term);
  return parts.length > 0 && parts.every((part) => haystack.includes(part));
}

/** A higher score is a better fit. Each matching signal only adds, so adding evidence never lowers a score. */
export function scoreOpportunity(icp: IcpProfile, opportunity: OpportunityFit): number {
  const roleText = normalize(opportunity.title);
  const companyText = normalize([opportunity.company, opportunity.industry, opportunity.companySize].filter(Boolean).join(" "));
  const placeText = normalize(opportunity.location);
  const signalText = normalize([opportunity.source, opportunity.proofHook, opportunity.value].filter(Boolean).join(" "));
  const allText = [roleText, companyText, placeText, signalText].join(" ");

  let score = 0;
  for (const role of icp.roles) if (containsTerm(roleText, role)) score += 18;
  for (const industry of icp.industries) {
    if (containsTerm(companyText, industry) || containsTerm(signalText, industry)) score += 14;
  }
  if (containsTerm(companyText, icp.companySize)) score += 12;
  for (const country of icp.geography.countries) {
    if (containsTerm(placeText, country) || containsTerm(allText, country)) score += 8;
  }
  for (const trigger of icp.triggers) if (containsTerm(signalText, trigger)) score += 6;

  const offerWords = new Set(words(`${icp.offer} ${icp.valueProp}`));
  for (const word of offerWords) if (allText.includes(word)) score += 1;

  return Math.min(MAX_SCORE, score);
}
