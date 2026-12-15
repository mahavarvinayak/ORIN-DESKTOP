// Sending limits for the CRM: a daily cap, drip spacing, and the workday window
// a send may land in.
//
// The cap and the window are read from the settings table on every check, so a
// change applies without a restart. A send takes a reservation before it goes
// out and settles it afterwards: while it is in flight the reservation counts
// against the cap, so two workers can never both take the last slot.
//
// Times are evaluated in an IANA timezone with Intl, never in the host's local
// zone. An unknown timezone falls back to UTC rather than failing a send.

import type { IsoTimestamp } from "./types.ts";

export const CAP_SETTINGS = {
  dailyCap: "crm.send.daily_cap",
  dripMin: "crm.send.drip_min",
  dripMax: "crm.send.drip_max",
  workdayStart: "crm.send.workday_start",
  workdayEnd: "crm.send.workday_end",
  workdayDays: "crm.send.workday_days",
  timezone: "crm.send.timezone",
} as const;

/** The part of SettingsRepository this module reads. */
export interface SettingsReader {
  get(key: string): { readonly value: string } | null;
}

export interface WorkdayWindow {
  /** Minutes after midnight, inclusive. */
  readonly startMinutes: number;
  /** Minutes after midnight, exclusive. */
  readonly endMinutes: number;
  /** 0 is Sunday, matching SQLite and Date. */
  readonly days: readonly number[];
  readonly timezone: string;
}

export interface CapsConfig {
  /** Sends allowed per local day; 0 means unlimited. */
  readonly dailyCap: number;
  readonly dripMinMinutes: number;
  readonly dripMaxMinutes: number;
  /** Null means any hour is allowed. */
  readonly workday: WorkdayWindow | null;
  readonly timezone: string;
}

export interface CapsUsage {
  /** Messages already accepted today, in the configured timezone. */
  readonly sentToday: number;
  /** When the last send was accepted, across days. */
  readonly lastSentAt: IsoTimestamp | null;
}

export interface CapsReservation {
  readonly id: number;
  readonly at: IsoTimestamp;
  /** Earliest time the next send may be reserved. */
  readonly nextAllowedAt: IsoTimestamp;
}

export type CapsBlock = "CAP" | "DRIP" | "OFF_HOURS";

export type ReserveResult =
  | { readonly ok: true; readonly reservation: CapsReservation }
  | { readonly ok: false; readonly reason: CapsBlock; readonly retryAt?: IsoTimestamp };

export interface CapsGateOptions {
  /** Chooses the drip gap inside [min, max]; inject it for a deterministic test. */
  readonly random?: () => number;
}

const ALL_DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const WEEKDAY_BY_NAME: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function settingText(settings: SettingsReader, key: string): string | null {
  const row = settings.get(key);
  return row === null ? null : row.value;
}

function settingNumber(settings: SettingsReader, key: string, fallback: number): number {
  const text = settingText(settings, key);
  if (text === null || text.trim() === "") return fallback;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

/** "HH:MM" to minutes after midnight; null when it is not a clock time. */
export function parseClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/u.exec(value.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Days as a JSON array, a comma list of numbers, or day names; null when unreadable. */
export function parseDays(value: string): number[] | null {
  const text = value.trim();
  if (text === "") return null;

  let tokens: string[];
  if (text.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    if (!Array.isArray(parsed)) return null;
    tokens = parsed.map((entry) => String(entry));
  } else {
    tokens = text.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  }

  const days: number[] = [];
  for (const token of tokens) {
    const numeric = Number(token);
    if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 6) {
      days.push(numeric);
      continue;
    }
    const byName = DAY_NAMES.findIndex(
      (name) => name === token.slice(0, 3).toLowerCase(),
    );
    if (byName < 0) return null;
    days.push(byName);
  }
  return [...new Set(days)].sort((left, right) => left - right);
}

export function readCapsConfig(settings: SettingsReader): CapsConfig {
  const configuredTimezone = settingText(settings, CAP_SETTINGS.timezone)?.trim() ?? "";
  const timezone = configuredTimezone === "" ? "UTC" : configuredTimezone;

  const dailyCap = settingNumber(settings, CAP_SETTINGS.dailyCap, 0);
  const dripMinMinutes = settingNumber(settings, CAP_SETTINGS.dripMin, 0);
  const dripMaxMinutes = Math.max(
    dripMinMinutes,
    settingNumber(settings, CAP_SETTINGS.dripMax, dripMinMinutes),
  );

  const startText = settingText(settings, CAP_SETTINGS.workdayStart);
  const endText = settingText(settings, CAP_SETTINGS.workdayEnd);
  const startMinutes = startText === null ? null : parseClock(startText);
  const endMinutes = endText === null ? null : parseClock(endText);
  const daysText = settingText(settings, CAP_SETTINGS.workdayDays);
  const days = daysText === null ? ALL_DAYS : (parseDays(daysText) ?? ALL_DAYS);

  const workday =
    startMinutes !== null && endMinutes !== null
      ? { startMinutes, endMinutes, days, timezone }
      : null;

  return { dailyCap, dripMinMinutes, dripMaxMinutes, workday, timezone };
}

function validTimeZone(timezone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return "UTC";
  }
}

interface ZonedTime {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly minutes: number;
}

function zonedTime(now: Date, timezone: string): ZonedTime {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: validTimeZone(timezone),
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  const parts = format.formatToParts(now);
  const read = (type: string): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    weekday: WEEKDAY_BY_NAME[read("weekday")] ?? 0,
    minutes: Number(read("hour")) * 60 + Number(read("minute")),
  };
}

/** The local calendar day, `YYYY-MM-DD`, in the given timezone. */
export function localDay(now: Date, timezone: string): string {
  const zoned = zonedTime(now, timezone);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${zoned.year}-${pad(zoned.month)}-${pad(zoned.day)}`;
}

/**
 * Whether `now` falls inside the window. A window whose end is before its start
 * wraps past midnight (22:00-06:00), and the end minute is exclusive.
 */
export function isWorkdayOpen(window: WorkdayWindow, now: Date): boolean {
  const zoned = zonedTime(now, window.timezone);
  if (!window.days.includes(zoned.weekday)) return false;
  if (window.startMinutes <= window.endMinutes) {
    return zoned.minutes >= window.startMinutes && zoned.minutes < window.endMinutes;
  }
  return zoned.minutes >= window.startMinutes || zoned.minutes < window.endMinutes;
}

function dripMinutes(config: CapsConfig, random: () => number): number {
  if (config.dripMaxMinutes <= config.dripMinMinutes) return config.dripMinMinutes;
  const span = config.dripMaxMinutes - config.dripMinMinutes + 1;
  return config.dripMinMinutes + Math.floor(random() * span);
}

/**
 * Holds this process's reservations. The accepted-send count comes from the
 * database on each reserve, so a reservation only has to cover the gap between
 * a send starting and its outcome being recorded.
 */
export class CapsGate {
  readonly #settings: SettingsReader;
  readonly #random: () => number;
  readonly #open = new Map<number, CapsReservation>();
  #nextId = 1;
  #lastReservedAt: number | null = null;

  constructor(settings: SettingsReader, options: CapsGateOptions = {}) {
    this.#settings = settings;
    this.#random = options.random ?? Math.random;
  }

  config(): CapsConfig {
    return readCapsConfig(this.#settings);
  }

  get reserved(): number {
    return this.#open.size;
  }

  reserve(usage: CapsUsage, now: Date): ReserveResult {
    const config = this.config();

    if (config.workday !== null && !isWorkdayOpen(config.workday, now)) {
      return { ok: false, reason: "OFF_HOURS" };
    }

    if (config.dailyCap > 0 && usage.sentToday + this.#open.size >= config.dailyCap) {
      return { ok: false, reason: "CAP" };
    }

    const drip = dripMinutes(config, this.#random);
    const lastSent = usage.lastSentAt === null ? 0 : Date.parse(usage.lastSentAt);
    const last = Math.max(
      this.#lastReservedAt ?? 0,
      Number.isNaN(lastSent) ? 0 : lastSent,
    );
    if (drip > 0 && last > 0) {
      const earliest = last + drip * 60_000;
      if (now.getTime() < earliest) {
        return {
          ok: false,
          reason: "DRIP",
          retryAt: new Date(earliest).toISOString(),
        };
      }
    }

    const reservation: CapsReservation = {
      id: this.#nextId,
      at: now.toISOString(),
      nextAllowedAt: new Date(now.getTime() + drip * 60_000).toISOString(),
    };
    this.#nextId += 1;
    this.#open.set(reservation.id, reservation);
    this.#lastReservedAt = now.getTime();
    return { ok: true, reservation };
  }

  /** Releases a reservation after its send resolved; true when it was still open. */
  settle(reservation: CapsReservation): boolean {
    return this.#open.delete(reservation.id);
  }
}
