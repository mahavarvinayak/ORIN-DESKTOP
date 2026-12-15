// Usage data is no longer sent from this app. The privacy switch keeps its state in usage-data.ts; the event calls
// remain as no-ops so their call sites stay unchanged.
import { onUsageDataChange, setLocalUsageChoice, usageDataOn } from "./usage-data";

export { analyticsOnboardingPassed, remoteIconsAllowed, serverPrivacyArrived, settleAnalyticsChoice, usageDataForcedBy } from "./usage-data";
export const analyticsEnabled = usageDataOn;
export const onAnalyticsChange = onUsageDataChange;

export function setAnalyticsEnabled(enabled: boolean) {
  void setLocalUsageChoice(enabled);
}

export function initAnalytics(): Promise<void> {
  return Promise.resolve();
}

export function analyticsSurface(): "local" | "server" {
  return globalThis.window?.ogb?.environments ? "local" : "server";
}

export function track(_event: string, _props?: Record<string, unknown>): void {}

const GATE_KEY = "omb-email-gate";
export function emailGateDone(): boolean {
  return Boolean(localStorage.getItem(GATE_KEY));
}
export function setEmailGateDone(status: "submitted" | "skipped") {
  localStorage.setItem(GATE_KEY, status);
}
