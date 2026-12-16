import { en, type TranslationKeys } from "./en";
import { id } from "./id";

export type Locale = "en" | "id";

export const dictionaries: Record<Locale, TranslationKeys> = {
  en,
  id,
};

const IDR_FORMATTER = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const dtFmtCache = new Map<string, Intl.DateTimeFormat>();
const timeFmtCache = new Map<string, Intl.DateTimeFormat>();
const shortDateFmtCache = new Map<string, Intl.DateTimeFormat>();

function getCachedFmt(
  cache: Map<string, Intl.DateTimeFormat>,
  key: string,
  factory: () => Intl.DateTimeFormat
): Intl.DateTimeFormat {
  let fmt = cache.get(key);
  if (!fmt) {
    fmt = factory();
    if (cache.size > 32) cache.clear();
    cache.set(key, fmt);
  }
  return fmt;
}

export function formatIdr(amount: number): string {
  return IDR_FORMATTER.format(amount || 0);
}

export function formatDateTime(
  iso: string | null | undefined,
  locale: Locale = "en",
  timeZone?: string
): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const tag = locale === "id" ? "id-ID" : "en-US";
  const key = `${tag}|${timeZone || ""}`;
  return getCachedFmt(
    dtFmtCache,
    key,
    () =>
      new Intl.DateTimeFormat(tag, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        ...(timeZone ? { timeZone } : {}),
      })
  ).format(d);
}

export function formatTime(
  iso: string | null | undefined,
  locale: Locale = "en",
  timeZone?: string
): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const tag = locale === "id" ? "id-ID" : "en-US";
  const key = `${tag}|${timeZone || ""}`;
  return getCachedFmt(
    timeFmtCache,
    key,
    () =>
      new Intl.DateTimeFormat(tag, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        ...(timeZone ? { timeZone } : {}),
      })
  ).format(d);
}

const SHIFT_TIME_SUFFIX_RE = /\s*\(\s*\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}\s*\)\s*$/;

export function cleanShiftName(raw: string | null | undefined): string {
  const base = (raw || "").split("—")[0].trim();
  const stripped = base.replace(SHIFT_TIME_SUFFIX_RE, "").trim();
  return stripped || "-";
}

export function formatDurationMinutes(minutes: number, locale: Locale = "en"): string {
  const mins = Math.max(0, Math.round(minutes || 0));
  if (mins === 0) return "0m";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const hUnit = locale === "id" ? "j" : "h";
  return m === 0 ? `${h}${hUnit}` : `${h}${hUnit} ${m}m`;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export function formatShortDate(
  isoDate: string | null | undefined,
  locale: Locale = "en",
  includeYear = true
): string {
  if (!isoDate) return "-";
  const m = ISO_DATE_RE.exec(isoDate.trim());
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return isoDate;
  const tag = locale === "id" ? "id-ID" : "en-US";
  const key = `${tag}|${includeYear ? "1" : "0"}`;
  return getCachedFmt(
    shortDateFmtCache,
    key,
    () =>
      new Intl.DateTimeFormat(tag, {
        day: "numeric",
        month: "short",
        ...(includeYear ? { year: "numeric" } : {}),
        timeZone: "UTC",
      })
  ).format(d);
}
