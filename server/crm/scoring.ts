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
const STOPWORDS = new Set([
  "and", "are", "for", "from", "the", "that", "this", "with", "you", "your",
  "our", "their", "they", "who", "what", "when", "where", "how", "all", "any",
  "can", "into", "out", "not", "but", "its", "it's",
]);

const REGION_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "north america": ["united states", "usa", "us", "canada", "mexico", "new york", "california", "texas", "san francisco", "austin", "toronto", "vancouver", "chicago", "boston", "seattle", "miami", "los angeles", "atlanta", "denver"],
  "united states": ["usa", "us", "america", "new york", "california", "texas", "san francisco", "austin", "chicago", "boston", "seattle", "miami", "los angeles"],
  "united kingdom": ["uk", "gb", "great britain", "england", "scotland", "wales", "london", "manchester", "birmingham", "edinburgh", "bristol"],
  europe: ["germany", "france", "netherlands", "spain", "italy", "sweden", "norway", "denmark", "finland", "switzerland", "ireland", "belgium", "austria", "poland", "portugal", "czech", "estonia", "berlin", "paris", "amsterdam", "dublin", "madrid", "stockholm", "zurich", "munich", "barcelona", "eu"],
  "asia pacific": ["india", "singapore", "australia", "new zealand", "japan", "south korea", "indonesia", "philippines", "malaysia", "vietnam", "thailand", "hong kong", "taiwan", "bangalore", "bengaluru", "mumbai", "delhi", "hyderabad", "pune", "sydney", "melbourne", "tokyo"],
  "middle east": ["uae", "united arab emirates", "dubai", "abu dhabi", "saudi arabia", "riyadh", "qatar", "doha", "israel", "tel aviv", "bahrain", "kuwait", "oman", "mena"],
  "latin america": ["brazil", "mexico", "colombia", "argentina", "chile", "peru", "uruguay", "costa rica", "sao paulo", "bogota", "buenos aires", "latam"],
  africa: ["south africa", "nigeria", "kenya", "egypt", "ghana", "morocco", "cape town", "johannesburg", "lagos", "nairobi", "cairo"],
  india: ["bengaluru", "bangalore", "mumbai", "delhi", "new delhi", "hyderabad", "pune", "chennai", "kolkata", "ahmedabad", "gurugram", "gurgaon", "noida", "jaipur", "surat"],
});

const ROLE_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  founder: ["co founder", "cofounder", "owner", "ceo", "chief executive"],
  "sales leader": ["vp sales", "vice president sales", "head of sales", "director of sales", "sales director", "cro", "chief revenue", "svp sales"],
  marketing: ["cmo", "chief marketing", "vp marketing", "head of marketing", "marketing director", "director of marketing", "growth"],
  "revenue operations": ["revops", "sales operations", "sales ops", "gtm ops", "head of revops", "vp revops"],
  "agency owner": ["founder", "co founder", "managing director", "managing partner", "principal", "owner", "ceo"],
  recruiter: ["talent acquisition", "head of talent", "recruiting", "people ops", "vp people", "hr director"],
  "customer success": ["vp customer success", "head of customer success", "csm", "cco", "chief customer", "client success"],
});

function normalize(text: string | undefined): string {
  return (text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function words(text: string): string[] {
  return normalize(text).split(" ").filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

function hasWholeWord(paddedHaystack: string, word: string): boolean {
  if (!word) return false;
  return paddedHaystack.includes(` ${word} `);
}

/** Word-boundary phrase match, or every meaningful word of a multi-word phrase appears as a whole word. */
function containsTerm(haystack: string, term: string): boolean {
  const needle = normalize(term);
  if (needle.length === 0 || haystack.length === 0) return false;
  const padded = ` ${haystack} `;
  if (padded.includes(` ${needle} `)) return true;
  const parts = words(term);
  return parts.length > 0 && parts.every((part) => hasWholeWord(padded, part));
}

function matchesRole(roleText: string, role: string): boolean {
  if (containsTerm(roleText, role)) return true;
  const key = normalize(role);
  const aliases = ROLE_ALIASES[key];
  return aliases ? aliases.some((alias) => containsTerm(roleText, alias)) : false;
}

function matchesGeography(placeText: string, allText: string, country: string): boolean {
  const key = normalize(country);
  if (!key) return false;
  if (key === "global" || key === "worldwide" || key === "any") return true;
  if (containsTerm(placeText, key) || containsTerm(allText, key)) return true;
  const aliases = REGION_ALIASES[key];
  if (!aliases) return false;
  return aliases.some((alias) => containsTerm(placeText, alias) || containsTerm(allText, alias));
}

/** A higher score is a better fit. Explicit ICP exclusions drop the score to 0. */
export function scoreOpportunity(icp: IcpProfile, opportunity: OpportunityFit): number {
  const roleText = normalize(opportunity.title);
  const companyText = normalize([opportunity.company, opportunity.industry, opportunity.companySize].filter(Boolean).join(" "));
  const placeText = normalize(opportunity.location);
  const signalText = normalize([opportunity.source, opportunity.proofHook, opportunity.value].filter(Boolean).join(" "));
  const allText = [roleText, companyText, placeText, signalText].filter(Boolean).join(" ");

  if (Array.isArray(icp.exclusions)) {
    for (const excluded of icp.exclusions) {
      if (excluded.trim().length > 0 && containsTerm(allText, excluded)) {
        return 0;
      }
    }
  }

  let roleScore = 0;
  for (const role of icp.roles) {
    if (matchesRole(roleText, role)) roleScore += 18;
  }

  let industryScore = 0;
  for (const industry of icp.industries) {
    if (containsTerm(companyText, industry) || containsTerm(signalText, industry)) industryScore += 14;
  }

  const sizeScore = icp.companySize && containsTerm(companyText, icp.companySize) ? 12 : 0;

  let geoScore = 0;
  for (const country of icp.geography.countries) {
    if (matchesGeography(placeText, allText, country)) geoScore += 10;
  }

  let triggerScore = 0;
  for (const trigger of icp.triggers) {
    if (containsTerm(signalText, trigger)) triggerScore += 8;
  }

  const paddedAll = ` ${allText} `;
  const offerWords = new Set(words(`${icp.offer} ${icp.valueProp}`));
  let offerScore = 0;
  for (const word of offerWords) {
    if (hasWholeWord(paddedAll, word)) offerScore += 2;
  }

  const total =
    Math.min(28, roleScore)
    + Math.min(24, industryScore)
    + sizeScore
    + Math.min(12, geoScore)
    + Math.min(14, triggerScore)
    + Math.min(10, offerScore);

  return Math.min(MAX_SCORE, total);
}
