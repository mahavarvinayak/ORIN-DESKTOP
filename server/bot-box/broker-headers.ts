import { validateHeaderName, validateHeaderValue } from "node:http";

export function trimmedHeaderValues(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, typeof value === "string" ? value.trim() : value]));
}

export function unsendableHeader(headers: Record<string, string | string[]>): string | null {
  for (const [name, value] of Object.entries(headers)) {
    try {
      validateHeaderName(name);
      for (const one of Array.isArray(value) ? value : [value]) validateHeaderValue(name, one);
    } catch {
      return name;
    }
  }
  return null;
}

export const UNUSABLE_CREDENTIAL = "unusable_credential";

export function unusableCredentialBody(credential: string, header: string): string {
  return JSON.stringify({
    error: UNUSABLE_CREDENTIAL,
    credential,
    header,
    message: `The saved key for ${credential} cannot be used: it contains characters that are not allowed. Save it again.`,
  });
}
