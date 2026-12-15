export type LinkOpened =
  | { gone: true }
  | { refused: string }
  | { failed: string }
  | { join: (client: unknown, early: unknown[]) => void; cancel: () => void };
export const linkPath: (computerId: string) => string;
export const LINK_ASLEEP: number;
export const LINK_ENDED: number;
export const STREAM_WINDOW: number;
export const MAX_CHUNK: number;
export const MAX_STREAMS: number;
export const OPEN_MS: number;
export function createLinkMux(opts: Record<string, unknown>): Record<string, unknown>;
