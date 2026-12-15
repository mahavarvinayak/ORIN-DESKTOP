/** ORIN only surfaces Email connectors here; LinkedIn runs through linkedin-mcp-server. */
export const CURATED_CONNECTOR_SLUGS = [
  "gmail",
  "outlook",
] as const;

export type CuratedConnectorSlug = (typeof CURATED_CONNECTOR_SLUGS)[number];
