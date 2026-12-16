import { en, type TranslationKeys } from "./en";
import { id } from "./id";

export type Locale = "en" | "id";

export const dictionaries: Record<Locale, TranslationKeys> = {
  en,
  id,
};

export function formatIdr(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatDateTime(
  iso: string | null | undefined,
  locale: Locale = "en",
  timeZone?: string
): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale === "id" ? "id-ID" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
  });
}

export function formatTime(
  iso: string | null | undefined,
  locale: Locale = "en",
  timeZone?: string
): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(locale === "id" ? "id-ID" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
  });
}

export function cleanShiftName(raw: string | null | undefined): string {
  const base = (raw || "").split("—")[0].trim();
  const stripped = base
    .replace(/\s*\(\s*\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}\s*\)\s*$/, "")
    .trim();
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

export function formatShortDate(
  isoDate: string | null | undefined,
  locale: Locale = "en",
  includeYear = true
): string {
  if (!isoDate) return "-";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-US", {
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(d);
}
