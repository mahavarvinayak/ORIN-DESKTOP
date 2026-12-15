export interface StallTickerOptions {
  thresholdMs: number;
  repeatMs: number;
  perStall: number;
  recordsPerHour: number;
  profilesPerHour: number;
  intervalMs?: number;
  lateMs?: number;
}

export function createStallTicker(options: StallTickerOptions) {
  const intervalMs = options.intervalMs ?? 1000;
  const lateMs = options.lateMs ?? 1500;
  let lastTick: number | null = null;
  let resumedAt = -Infinity;
  let previousBeatAge = 0;
  let taken = 0;
  let lastTakenAt = -Infinity;
  let records: number[] = [];
  let profiles: number[] = [];
  const ageAt = (now: number, beat: number) => now - Math.max(beat, resumedAt);

  return {
    tick(now: number, beat: number): boolean {
      const late = lastTick === null ? 0 : now - lastTick - intervalMs;
      lastTick = now;
      const fresh = previousBeatAge < lateMs;
      previousBeatAge = now - beat;
      if (late > lateMs && fresh) {
        resumedAt = now;
        return false;
      }
      if (ageAt(now, beat) < options.thresholdMs) {
        taken = 0;
        return false;
      }
      records = records.filter((at) => now - at < 3_600_000);
      if (taken >= options.perStall || records.length >= options.recordsPerHour || now - lastTakenAt < options.repeatMs) {
        return false;
      }
      taken += 1;
      lastTakenAt = now;
      records.push(now);
      return true;
    },
    age: (now: number, beat: number) => ageAt(now, beat),
    mayProfile(now: number): boolean {
      profiles = profiles.filter((at) => now - at < 3_600_000);
      if (profiles.length >= options.profilesPerHour) return false;
      profiles.push(now);
      return true;
    },
  };
}
