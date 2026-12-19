/** The ideal-customer picture ORIN keeps from onboarding, and the rules for a complete one. */

export const ICP_ROLES = [
  "Founder",
  "Sales leader",
  "Marketing",
  "Revenue operations",
  "Agency owner",
  "Recruiter",
  "Customer success",
] as const;

export const ICP_INDUSTRIES = [
  "SaaS",
  "Agency",
  "E-commerce",
  "Financial services",
  "Healthcare",
  "Manufacturing",
  "Professional services",
  "Education",
  "Other",
] as const;

export const ICP_TRIGGERS = [
  "New funding",
  "Hiring",
  "Product launch",
  "Website visit",
  "Content engagement",
  "Job change",
  "Tech stack change",
] as const;

export const COMPANY_SIZES = [
  { value: "1-10", label: "1–10 people" },
  { value: "11-50", label: "11–50 people" },
  { value: "51-200", label: "51–200 people" },
  { value: "201-1000", label: "201–1000 people" },
  { value: "1001+", label: "1001+ people" },
] as const;

export type CompanySize = (typeof COMPANY_SIZES)[number]["value"];

export const GEOGRAPHIES = [
  "North America",
  "Europe",
  "United Kingdom",
  "India",
  "Asia Pacific",
  "Latin America",
  "Middle East",
  "Africa",
  "Global",
] as const;

export const ICP_FUNDING_STAGES = [
  "Bootstrapped / SMB",
  "Pre-Seed / Seed",
  "Series A–B",
  "Growth / Series C+",
  "Enterprise",
] as const;

export const ICP_OUTREACH_TONES = [
  "Direct & concise",
  "Warm & conversational",
  "Consultative & analytical",
  "Casual founder-to-founder",
] as const;

export interface IcpProfile {
  roles: string[];
  industries: string[];
  companySize: CompanySize | "";
  geography: string[];
  offer: string;
  valueProp: string;
  triggers: string[];
  exclusions: string[];
  notes: string;
  painPoints: string[];
  proofPoints: string;
  lookalikes: string[];
  techStack: string[];
  fundingStage: string;
  outreachTone: string;
  cta: string;
}

export type IcpField = keyof IcpProfile;
export type IcpErrors = Partial<Record<IcpField, string>>;

export const ICP_FIELDS: readonly IcpField[] = [
  "roles", "industries", "companySize", "geography", "offer", "valueProp", "triggers", "exclusions", "notes",
  "painPoints", "proofPoints", "lookalikes", "techStack", "fundingStage", "outreachTone", "cta",
];

export function createEmptyIcpProfile(): IcpProfile {
  return {
    roles: [],
    industries: [],
    companySize: "",
    geography: [],
    offer: "",
    valueProp: "",
    triggers: [],
    exclusions: [],
    notes: "",
    painPoints: [],
    proofPoints: "",
    lookalikes: [],
    techStack: [],
    fundingStage: "",
    outreachTone: "",
    cta: "",
  };
}

export function isEmptyIcpProfile(profile: IcpProfile): boolean {
  return ICP_FIELDS.every((field) => {
    const value = profile[field];
    return typeof value === "string" ? value.trim().length === 0 : value.length === 0;
  });
}

/** The fields a person must fill before the ICP step can continue, with one plain sentence per problem. */
export const ICP_MAX_EXCLUSIONS = 12;

export function validateIcp(profile: IcpProfile): IcpErrors {
  const errors: IcpErrors = {};
  if (profile.roles.length === 0) errors.roles = "Pick at least one role.";
  else if (profile.roles.length > 8) errors.roles = "Pick at most 8 roles.";
  if (profile.industries.length === 0) errors.industries = "Pick at least one industry.";
  else if (profile.industries.length > 5) errors.industries = "Pick at most 5 industries.";
  if (!profile.companySize) errors.companySize = "Pick a company size.";
  if (profile.geography.length === 0) errors.geography = "Pick or add at least one country or region.";
  const offer = profile.offer.trim();
  if (!offer) errors.offer = "Say what you sell.";
  else if (offer.length < 12) errors.offer = "Write at least 12 characters so ORIN has enough detail.";
  else if (offer.length > 500) errors.offer = "Keep this under 500 characters.";
  const valueProp = profile.valueProp.trim();
  if (!valueProp) errors.valueProp = "Say why customers pick it.";
  else if (valueProp.length < 12) errors.valueProp = "Write at least 12 characters so ORIN has enough detail.";
  else if (valueProp.length > 500) errors.valueProp = "Keep this under 500 characters.";
  if (profile.triggers.length > 8) errors.triggers = "Pick at most 8 buying triggers.";
  if (profile.exclusions.length > ICP_MAX_EXCLUSIONS) errors.exclusions = `Add at most ${ICP_MAX_EXCLUSIONS} exclusions.`;
  return errors;
}

/** Compact one-line summary for Settings rows. */
export function formatIcpSummary(profile: IcpProfile): string {
  const audience = [...profile.roles.slice(0, 3), ...profile.industries.slice(0, 2)].join(", ");
  const size = COMPANY_SIZES.find((item) => item.value === profile.companySize)?.label ?? profile.companySize;
  const geo = profile.geography.slice(0, 3).join(", ");
  const head = [audience, size, geo].filter(Boolean).join(" · ");
  const offer = profile.offer.trim();
  return [head, offer].filter(Boolean).join(" — ");
}

export function isIcpValid(profile: IcpProfile): boolean {
  return Object.keys(validateIcp(profile)).length === 0;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isCompanySize(value: unknown): value is CompanySize {
  return COMPANY_SIZES.some((size) => size.value === value);
}

/** A size from a form control, or empty when the value is not one this app offers. */
export function parseCompanySize(value: string): CompanySize | "" {
  return isCompanySize(value) ? value : "";
}

/** Reads a saved ICP profile, dropping anything that is not the shape this app wrote. */
export function parseIcpProfile(value: unknown): IcpProfile | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  return {
    roles: stringList(record.roles),
    industries: stringList(record.industries),
    companySize: isCompanySize(record.companySize) ? record.companySize : "",
    geography: stringList(record.geography),
    offer: text(record.offer),
    valueProp: text(record.valueProp),
    triggers: stringList(record.triggers),
    exclusions: stringList(record.exclusions),
    notes: text(record.notes),
    painPoints: stringList(record.painPoints),
    proofPoints: text(record.proofPoints),
    lookalikes: stringList(record.lookalikes),
    techStack: stringList(record.techStack),
    fundingStage: text(record.fundingStage),
    outreachTone: text(record.outreachTone),
    cta: text(record.cta),
  };
}
