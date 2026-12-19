/** The ICP step's link to the server's `/api/icp`, and the wire shape it reads and writes. */

import { serverFetch } from "@/lib/relay-server";
import { parseIcpProfile, type IcpProfile } from "./icp-types";

/** The server's ICP body (`server/icp.ts`): geography is grouped, and `updatedAt` is server-set metadata. */
export interface IcpWireProfile {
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
}

export type IcpLoadResult =
  | { ok: true; profile: IcpProfile | null }
  | { ok: false; error: string };

export type IcpSaveResult = { ok: true } | { ok: false; error: string };

const UNREACHABLE = "Couldn't reach the server. Check your connection and try again.";

export function toWireIcp(profile: IcpProfile): IcpWireProfile {
  const wire: IcpWireProfile = {
    roles: profile.roles,
    industries: profile.industries,
    companySize: profile.companySize,
    geography: { countries: profile.geography },
    offer: profile.offer,
    valueProp: profile.valueProp,
    triggers: profile.triggers,
  };
  const exclusions = profile.exclusions.map((item) => item.trim()).filter(Boolean);
  const notes = profile.notes.trim();
  const painPoints = profile.painPoints.map((item) => item.trim()).filter(Boolean);
  const lookalikes = profile.lookalikes.map((item) => item.trim()).filter(Boolean);
  const techStack = profile.techStack.map((item) => item.trim()).filter(Boolean);
  const proofPoints = profile.proofPoints.trim();
  const fundingStage = profile.fundingStage.trim();
  const outreachTone = profile.outreachTone.trim();
  const cta = profile.cta.trim();
  return {
    ...wire,
    offer: profile.offer.trim(),
    valueProp: profile.valueProp.trim(),
    ...(exclusions.length > 0 ? { exclusions } : {}),
    ...(notes ? { notes } : {}),
    ...(painPoints.length > 0 ? { painPoints } : {}),
    ...(proofPoints ? { proofPoints } : {}),
    ...(lookalikes.length > 0 ? { lookalikes } : {}),
    ...(techStack.length > 0 ? { techStack } : {}),
    ...(fundingStage ? { fundingStage } : {}),
    ...(outreachTone ? { outreachTone } : {}),
    ...(cta ? { cta } : {}),
  };
}

export function fromWireIcp(value: unknown): IcpProfile | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const geography = record.geography;
  const countries = typeof geography === "object" && geography !== null
    ? (geography as Record<string, unknown>).countries
    : undefined;
  return parseIcpProfile({ ...record, geography: countries });
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function icpOf(body: unknown): unknown {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>).icp : undefined;
}

function detailOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const errors = record.errors;
  if (typeof errors === "object" && errors !== null) {
    for (const [field, message] of Object.entries(errors)) {
      if (typeof message === "string") return `${field} ${message}`;
    }
  }
  return typeof record.error === "string" ? record.error : null;
}

export async function fetchIcp(): Promise<IcpLoadResult> {
  try {
    const response = await serverFetch("/api/icp");
    const body = await readJson(response);
    if (!response.ok) {
      return { ok: false, error: detailOf(body) ?? `The server answered ${response.status}.` };
    }
    return { ok: true, profile: fromWireIcp(icpOf(body)) };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

export async function saveIcp(profile: IcpProfile): Promise<IcpSaveResult> {
  try {
    const response = await serverFetch("/api/icp", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(toWireIcp(profile)),
    });
    if (response.ok) return { ok: true };
    const detail = detailOf(await readJson(response));
    return { ok: false, error: `Couldn't save your ideal customer profile. ${detail ?? `The server answered ${response.status}.`}` };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}
