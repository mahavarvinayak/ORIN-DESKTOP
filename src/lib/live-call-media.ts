import { useSyncExternalStore } from "react";
import type { LiveCallState, LiveProvider } from "../../shared/wire";

export type LiveMediaPhase = "idle" | "starting" | "live" | "ending" | "ended" | "failed";
export type LiveCallAction = "retry" | "open-in-browser";

export function isLiveCallRunning(phase: LiveMediaPhase): boolean {
  return phase === "starting" || phase === "live" || phase === "ending";
}

export interface LiveMediaState {
  phase: LiveMediaPhase;
  callId: string | null;
  botId: string | null;
  threadId: string | null;
  provider?: LiveProvider;
  startedAt: number | null;
  muted: boolean;
  caption: string;
  heard: string;
  notice: string | null;
  needsKey: boolean;
  busyWith: LiveCallState | null;
  action: LiveCallAction | null;
  hangingUp: boolean;
  micSettings?: boolean;
  verbatim?: boolean;
}

const IDLE: LiveMediaState = {
  phase: "idle",
  callId: null,
  botId: null,
  threadId: null,
  startedAt: null,
  muted: false,
  caption: "",
  heard: "",
  notice: null,
  needsKey: false,
  busyWith: null,
  action: null,
  hangingUp: false,
};

export function liveMedia(): LiveMediaState {
  return IDLE;
}

export function subscribeLiveMedia(_watcher: () => void): () => void {
  return () => {};
}

export function useLiveMedia(): LiveMediaState {
  return useSyncExternalStore(subscribeLiveMedia, liveMedia, liveMedia);
}

export async function startLiveCall(_target: { botId: string; threadId: string; provider?: LiveProvider }): Promise<void> {}
export async function stopLiveCall(): Promise<void> {}
export function setLiveMuted(_muted: boolean): void {}
export function resetLiveMedia(): void {}
