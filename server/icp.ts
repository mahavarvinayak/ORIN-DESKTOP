// The ORIN ideal-customer profile (ICP): who the person sells to, what they offer, and what makes an account a fit.

/** A saved ICP. `updatedAt` is server-set metadata: it is stamped on every write and preserved when stored text is read back. */
export interface IcpProfile {
  roles: string[];
  industries: string[];
  companySize: string;
  geography: { countries: string[] };
  offer: string;
  valueProp: string;
  triggers: string[];
  exclusions?: string[];
  notes?: string;
  painPoints?: string[];
  proofPoints?: string;
  lookalikes?: string[];
  techStack?: string[];
  fundingStage?: string;
  outreachTone?: string;
  cta?: string;
  updatedAt: string;
}

export type IcpValidation =
  | { ok: true; value: IcpProfile }
  | { ok: false; errors: Record<string, string> };

type IcpContent = Omit<IcpProfile, "updatedAt">;

const ROLES = { min: 1, max: 8 } as const;
const INDUSTRIES = { min: 1, max: 5 } as const;
const TRIGGERS = { min: 0, max: 8 } as const;
const EXCLUSIONS = { min: 0, max: 12 } as const;
const LONG_TEXT = { min: 12, max: 500 } as const;

function asRecord(input: unknown): Record<string, unknown> | null {
  return input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
}

function stringList(value: unknown, field: string, min: number, max: number | null, errors: Record<string, string>): string[] {
  if (!Array.isArray(value)) {
    errors[field] = "must be a list of strings";
    return [];
  }
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0) {
      errors[field] = "must contain only non-empty strings";
      return [];
    }
    items.push(item.trim());
  }
  if (items.length < min) {
    errors[field] = `must have at least ${min} item${min === 1 ? "" : "s"}`;
  } else if (max !== null && items.length > max) {
    errors[field] = `must have at most ${max} items`;
  }
  return items;
}

function boundedText(source: Record<string, unknown>, field: string, min: number, max: number, errors: Record<string, string>): string {
  const raw = source[field];
  if (typeof raw !== "string") {
    errors[field] = "required";
    return "";
  }
  const value = raw.trim();
  if (value.length < min || value.length > max) {
    errors[field] = `must be ${min}-${max} characters`;
  }
  return value;
}

function requiredText(source: Record<string, unknown>, field: string, errors: Record<string, string>): string {
  const raw = source[field];
  if (typeof raw !== "string" || raw.trim().length === 0) {
    errors[field] = "required";
    return "";
  }
  return raw.trim();
}

function validateContent(input: unknown): { ok: true; value: IcpContent } | { ok: false; errors: Record<string, string> } {
  const source = asRecord(input);
  if (source === null) return { ok: false, errors: { body: "must be a JSON object" } };

  const errors: Record<string, string> = {};
  const roles = stringList(source.roles, "roles", ROLES.min, ROLES.max, errors);
  const industries = stringList(source.industries, "industries", INDUSTRIES.min, INDUSTRIES.max, errors);
  const companySize = requiredText(source, "companySize", errors);
  const geography = asRecord(source.geography);
  let countries: string[] = [];
  if (geography === null) {
    errors.geography = "required";
  } else {
    countries = stringList(geography.countries, "countries", 1, null, errors);
  }
  const offer = boundedText(source, "offer", LONG_TEXT.min, LONG_TEXT.max, errors);
  const valueProp = boundedText(source, "valueProp", LONG_TEXT.min, LONG_TEXT.max, errors);
  const triggers = stringList(source.triggers, "triggers", TRIGGERS.min, TRIGGERS.max, errors);

  let exclusions: string[] | undefined;
  if (source.exclusions !== undefined) {
    const parsed = stringList(source.exclusions, "exclusions", EXCLUSIONS.min, EXCLUSIONS.max, errors);
    if (parsed.length > 0) exclusions = parsed;
  }

  let notes: string | undefined;
  if (source.notes !== undefined) {
    if (typeof source.notes !== "string") {
      errors.notes = "must be a string";
    } else if (source.notes.trim().length > 0) {
      notes = source.notes.trim();
    }
  }

  const optionalList = (field: string, max: number): string[] | undefined => {
    const raw = source[field];
    if (raw === undefined) return undefined;
    const parsed = stringList(raw, field, 0, max, errors);
    return parsed.length > 0 ? parsed : undefined;
  };
  const optionalText = (field: string, max: number): string | undefined => {
    const raw = source[field];
    if (raw === undefined) return undefined;
    if (typeof raw !== "string") {
      errors[field] = "must be a string";
      return undefined;
    }
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (trimmed.length > max) {
      errors[field] = `must be at most ${max} characters`;
      return undefined;
    }
    return trimmed;
  };

  const painPoints = optionalList("painPoints", 6);
  const lookalikes = optionalList("lookalikes", 8);
  const techStack = optionalList("techStack", 10);
  const proofPoints = optionalText("proofPoints", 500);
  const fundingStage = optionalText("fundingStage", 80);
  const outreachTone = optionalText("outreachTone", 80);
  const cta = optionalText("cta", 240);

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      roles,
      industries,
      companySize,
      geography: { countries },
      offer,
      valueProp,
      triggers,
      ...(exclusions === undefined ? {} : { exclusions }),
      ...(notes === undefined ? {} : { notes }),
      ...(painPoints === undefined ? {} : { painPoints }),
      ...(proofPoints === undefined ? {} : { proofPoints }),
      ...(lookalikes === undefined ? {} : { lookalikes }),
      ...(techStack === undefined ? {} : { techStack }),
      ...(fundingStage === undefined ? {} : { fundingStage }),
      ...(outreachTone === undefined ? {} : { outreachTone }),
      ...(cta === undefined ? {} : { cta }),
    },
  };
}

/** Checks a client's ICP body. A valid result carries a fresh `updatedAt`. */
export function validateIcp(input: unknown): IcpValidation {
  const checked = validateContent(input);
  if (!checked.ok) return checked;
  return { ok: true, value: { ...checked.value, updatedAt: new Date().toISOString() } };
}

/** Reads a stored ICP back under the same field rules, keeping the `updatedAt` it was saved with. */
export function parseIcp(input: unknown): IcpProfile | null {
  const checked = validateContent(input);
  if (!checked.ok) return null;
  const updatedAt = asRecord(input)?.updatedAt;
  return typeof updatedAt === "string" && !Number.isNaN(Date.parse(updatedAt)) ? { ...checked.value, updatedAt } : null;
}
