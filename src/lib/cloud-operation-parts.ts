import type { CloudOperation } from "../types/cloud-operation";

/** How long the Cloud's own page waits between asks while its live stream stays down: 10 s, then 20, 40 and 60 s from then on. */
export const OPERATION_ASK_MS: readonly number[] = Object.freeze([10_000, 20_000, 40_000, 60_000]);
/** A screen that says what has a Cloud down stops by itself this long past the operation's own deadline (the Admin's alert has
 * gone out by then), whatever the Admin says: it is the plain "couldn't reach" again, with Try again. */
export const OPERATION_GRACE_MS = 15 * 60_000;

/** When a screen that says what has a Cloud down ends by itself: by this computer's clock, from `firstSeenAt` (when it was first
 * shown for this outage), the time then left to the operation's deadline, never more than the operation's whole span (so a
 * clock ahead of or behind the Admin's moves it by at most that), plus OPERATION_GRACE_MS. */
export function operationEndsAt(operation: CloudOperation, firstSeenAt: number): number {
  const span = Math.max(0, operation.until - operation.since);
  return firstSeenAt + Math.min(span, Math.max(0, operation.until - firstSeenAt)) + OPERATION_GRACE_MS;
}

/** Each place's outage, from the first time its operation is shown until `clear` (the place answered): its hard end is fixed
 * then (`operationEndsAt`), so an Admin that keeps sending one, or one whose `since` moves, never keeps the screen up past it. */
export function createOperationOutages(now: () => number = Date.now) {
  const ends = new Map<string, number>();
  return {
    /** `operation` while its outage's end hasn't passed; null past it, or for none. */
    shown(place: string, operation: CloudOperation | null): CloudOperation | null {
      if (!operation) return null;
      if (!ends.has(place)) ends.set(place, operationEndsAt(operation, now()));
      return now() < ends.get(place)! ? operation : null;
    },
    /** The place answered: its next operation is a new outage. */
    clear(place: string): void { ends.delete(place); },
    /** When the outage at `place` ends, or null for none. */
    endsAt: (place: string): number | null => ends.get(place) ?? null,
  };
}
