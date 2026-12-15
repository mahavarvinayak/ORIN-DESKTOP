// Live call media removed (out of ORIN core scope).
export const isLiveCallRunning = (..._args: any[]) => false;
export function useLiveMedia(..._args: any[]): any {
  return { active: false, phase: "idle", muted: false, speaking: false, error: null, start: async () => {}, stop: () => {}, toggleMute: () => {} };
}
