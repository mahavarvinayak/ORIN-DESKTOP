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
  "Asia Pacific",
  "Latin America",
  "Middle East",
  "Africa",
  "Global",
] as const;

export interface IcpProfile {
  roles: string[];
  industries: string[];
  companySize: CompanySize | "";
  geography: string[];
  offer: string;
  valueProp: string;
  triggers: string[];
  notes: string;
}

export type IcpField = keyof IcpProfile;
export type IcpErrors = Partial<Record<IcpField, string>>;

export const ICP_FIELDS: readonly IcpField[] = [
  "roles", "industries", "companySize", "geography", "offer", "valueProp", "triggers", "notes",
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
    notes: "",
  };
}

export function isEmptyIcpProfile(profile: IcpProfile): boolean {
  return ICP_FIELDS.every((field) => {
    const value = profile[field];
    return typeof value === "string" ? value.trim().length === 0 : value.length === 0;
  });
}

/** The fields a person must fill before the ICP step can continue, with one plain sentence per problem. */
export function validateIcp(profile: IcpProfile): IcpErrors {
  const errors: IcpErrors = {};
  if (profile.roles.length === 0) errors.roles = "Pick at least one role.";
  if (profile.industries.length === 0) errors.industries = "Pick at least one industry.";
  if (!profile.companySize) errors.companySize = "Pick a company size.";
  if (!profile.offer.trim()) errors.offer = "Say what you sell.";
  if (!profile.valueProp.trim()) errors.valueProp = "Say why customers pick it.";
  return errors;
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
    notes: text(record.notes),
  };
}
