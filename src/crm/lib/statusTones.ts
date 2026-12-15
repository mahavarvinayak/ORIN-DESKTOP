export type StatusTone = "neutral" | "accent" | "success" | "warning" | "danger";

const TONE_BY_STATUS: Readonly<Record<string, StatusTone>> = {
  // Opportunities
  SIGNAL: "neutral",
  ENRICHED: "accent",
  VERIFIED: "success",
  DRAFT_READY: "warning",
  APPROVED: "success",
  SENT: "accent",
  REPLIED: "success",
  BOUNCED: "danger",
  ARCHIVED: "neutral",
  // Messages
  DRAFT: "neutral",
  PENDING_HUMAN_APPROVAL: "warning",
  SENDING: "accent",
  FAILED: "danger",
  // Email addresses
  UNVERIFIED: "neutral",
  MX_SYNTAX_ONLY: "warning",
  INVALID_SYNTAX: "danger",
  DISPOSABLE: "warning",
  NO_MX_RECORD: "danger",
  UNDELIVERABLE: "danger",
  // Campaigns
  ACTIVE: "success",
  PAUSED: "warning",
  // Connections
  CONNECTED: "success",
  DISCONNECTED: "neutral",
  ERROR: "danger",
  // Tasks
  DONE: "success",
  OPEN: "accent",
};

export function statusTone(status: string): StatusTone {
  return TONE_BY_STATUS[status.trim().toUpperCase()] ?? "neutral";
}

export function humanizeStatus(status: string): string {
  const words = status.replace(/[_-]+/g, " ").trim().toLowerCase();
  if (!words) return "Unknown";
  return words.charAt(0).toUpperCase() + words.slice(1);
}
