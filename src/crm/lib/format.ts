export type DateInput = string | number | Date;

const DEFAULT_LOCALE = "en-US";

function toDate(value: DateInput): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: DateInput, locale = DEFAULT_LOCALE): string {
  const date = toDate(value);
  if (!date) return "Unknown date";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatDateTime(value: DateInput, locale = DEFAULT_LOCALE): string {
  const date = toDate(value);
  if (!date) return "Unknown date";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatTime(value: DateInput, locale = DEFAULT_LOCALE): string {
  const date = toDate(value);
  if (!date) return "Unknown time";
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatRelativeTime(value: DateInput, now: number = Date.now()): string {
  const date = toDate(value);
  if (!date) return "Unknown";
  const deltaMs = now - date.getTime();
  const future = deltaMs < 0;
  const seconds = Math.round(Math.abs(deltaMs) / 1000);
  if (seconds < 45) return "just now";
  const suffix = future ? "from now" : "ago";
  if (seconds < 90) return `1m ${suffix}`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ${suffix}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ${suffix}`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ${suffix}`;
  if (days < 30) return `${Math.round(days / 7)}w ${suffix}`;
  return formatDate(date);
}

export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = {},
  locale = DEFAULT_LOCALE,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

export function formatCompactNumber(value: number, locale = DEFAULT_LOCALE): string {
  return formatNumber(value, { notation: "compact", maximumFractionDigits: 1 }, locale);
}

export function formatPercent(value: number, fractionDigits = 0, locale = DEFAULT_LOCALE): string {
  return formatNumber(
    value,
    { style: "percent", minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits },
    locale,
  );
}

export function formatCurrency(
  value: string | number,
  currency = "USD",
  locale = DEFAULT_LOCALE,
): string {
  const amount = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(amount)) return "Not set";
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
}
