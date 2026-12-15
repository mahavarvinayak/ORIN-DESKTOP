// The privacy switches as Settings changes them: this page's own choice (lib/usage-data.ts) and the server's
// config.json `privacy`, which @devs and the engines read.
import { useSyncExternalStore } from "react";
import type { PrivacyConfig } from "../../shared/privacy";
import type { ConfigStatus } from "@/state/config-status";
import { api } from "@/state/api";
import { onUsageDataChange, remoteIconsAllowed } from "./usage-data";

/** Website icons may be fetched now, kept current. */
export const useRemoteIcons = (): boolean => useSyncExternalStore(onUsageDataChange, remoteIconsAllowed, remoteIconsAllowed);

async function savePrivacy(privacy: PrivacyConfig): Promise<ConfigStatus> {
  return api<ConfigStatus>("/api/config", { method: "PUT", body: JSON.stringify({ privacy }), signal: AbortSignal.timeout(10_000) });
}

/** Off the grid leaves the detailed choices as they are, so turning it off again brings them back. */
export const saveOffTheGrid = (on: boolean): Promise<ConfigStatus> => savePrivacy({ offTheGrid: on });
