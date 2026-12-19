/**
 * Authoritative Timezone & Shift Scheduling Utilities (IANA-aware, Asia/Jakarta default)
 */

export const BUSINESS_TIMEZONE = "Asia/Jakarta";

const tzValidityCache = new Map<string, boolean>([[BUSINESS_TIMEZONE, true]]);
const dateFmtCache = new Map<string, Intl.DateTimeFormat>();
const timeFmtCache = new Map<string, Intl.DateTimeFormat>();
const dateTimeFmtCache = new Map<string, Intl.DateTimeFormat>();
const timeSecFmtCache = new Map<string, Intl.DateTimeFormat>();
const wallPartsFmtCache = new Map<string, Intl.DateTimeFormat>();

function getOrCreateFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  tz: string,
  factory: () => Intl.DateTimeFormat
): Intl.DateTimeFormat {
  let fmt = cache.get(tz);
  if (!fmt) {
    fmt = factory();
    if (cache.size > 64) cache.clear();
    cache.set(tz, fmt);
  }
  return fmt;
}

export function isValidIanaTimeZone(tz: string): boolean {
  const cached = tzValidityCache.get(tz);
  if (cached !== undefined) return cached;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    if (tzValidityCache.size > 128) tzValidityCache.clear();
    tzValidityCache.set(tz, true);
    return true;
  } catch {
    if (tzValidityCache.size > 128) tzValidityCache.clear();
    tzValidityCache.set(tz, false);
    return false;
  }
}

function resolveTimeZone(tz?: string | null): string {
  if (tz && isValidIanaTimeZone(tz)) return tz;
  return BUSINESS_TIMEZONE;
}

/**
 * Gets current date/time as a standard UTC Date instant.
 */
export function getJakartaNow(): Date {
  return new Date();
}

/**
 * Returns date string formatted as "YYYY-MM-DD" in the target IANA timezone (default Asia/Jakarta).
 */
export function getJakartaDateString(
  date: Date = new Date(),
  timeZone: string = BUSINESS_TIMEZONE
): string {
  const tz = resolveTimeZone(timeZone);
  const formatter = getOrCreateFormatter(
    dateFmtCache,
    tz,
    () =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
  );
  return formatter.format(date);
}

/**
 * Returns time string formatted as "HH:mm" in the target IANA timezone (default Asia/Jakarta).
 */
export function getJakartaTimeString(
  date: Date = new Date(),
  timeZone: string = BUSINESS_TIMEZONE
): string {
  const tz = resolveTimeZone(timeZone);
  const formatter = getOrCreateFormatter(
    timeFmtCache,
    tz,
    () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        hourCycle: "h23",
      })
  );
  return formatter.format(date);
}

/**
 * Returns a human-friendly formatted date/time string in the target IANA timezone.
 */
export function formatJakartaDateTime(
  date: Date | string | null | undefined,
  timeZone: string = BUSINESS_TIMEZONE
): string {
  if (!date) return "--";
  const d = typeof date === "string" ? new Date(date) : date;
  const tz = resolveTimeZone(timeZone);
  const parts = getOrCreateFormatter(
    dateTimeFmtCache,
    tz,
    () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        hourCycle: "h23",
      })
  ).formatToParts(d);

  const p: Record<string, string> = {};
  for (const part of parts) {
    p[part.type] = part.value;
  }
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}:${p.second}`;
}

/**
 * Returns time string formatted as "HH:mm:ss" or "HH:mm" in the target IANA timezone.
 */
export function formatJakartaTime(
  date: Date | string | null | undefined,
  includeSeconds: boolean = true,
  timeZone: string = BUSINESS_TIMEZONE
): string {
  if (!date) return "--";
  const d = typeof date === "string" ? new Date(date) : date;
  const tz = resolveTimeZone(timeZone);
  if (!includeSeconds) {
    return getJakartaTimeString(d, tz);
  }
  return getOrCreateFormatter(
    timeSecFmtCache,
    tz,
    () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        hourCycle: "h23",
      })
  ).format(d);
}

/**
 * Converts a wall-clock date+time in an arbitrary IANA timezone into its exact UTC Date instant.
 */
function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const tz = resolveTimeZone(timeZone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const wallFmt = getOrCreateFormatter(
    wallPartsFmtCache,
    tz,
    () =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        hourCycle: "h23",
      })
  );

  const getOffsetMs = (instantMs: number): number => {
    const parts = wallFmt.formatToParts(new Date(instantMs));
    const p: Record<string, number> = {};
    for (const part of parts) {
      if (part.type !== "literal") p[part.type] = parseInt(part.value, 10);
    }
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour === 24 ? 0 : p.hour, p.minute, p.second);
    return asUtc - instantMs;
  };

  // Two-pass refinement handles DST offset boundaries accurately
  const offset1 = getOffsetMs(utcGuess);
  const refined = utcGuess - offset1;
  const offset2 = getOffsetMs(refined);
  return new Date(utcGuess - offset2);
}

/**
 * Subtracts 1 calendar day from a "YYYY-MM-DD" date string safely (DST-independent).
 */
export function subtractCalendarDay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const py = prev.getUTCFullYear();
  const pm = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const pd = String(prev.getUTCDate()).padStart(2, "0");
  return `${py}-${pm}-${pd}`;
}

/**
 * Constructs authoritative scheduled start and end timestamps for a shift given a shiftDate ("YYYY-MM-DD").
 * Supports Asia/Jakarta (WIB), Asia/Makassar (WITA), Asia/Jayapura (WIT), and any IANA timezone.
 */
export function computeShiftTimestamps(
  shiftDateStr: string,
  startTimeStr: string,
  endTimeStr: string,
  isOvernight: boolean,
  timeZone: string = BUSINESS_TIMEZONE
): { scheduledStart: Date; scheduledEnd: Date } {
  const [year, month, day] = shiftDateStr.split("-").map(Number);
  const [startHour, startMin] = startTimeStr.split(":").map(Number);
  const [endHour, endMin] = endTimeStr.split(":").map(Number);

  const scheduledStart = zonedWallTimeToUtc(year, month, day, startHour, startMin, timeZone);

  let endYear = year;
  let endMonth = month;
  let endDay = day;
  if (isOvernight) {
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    endYear = next.getUTCFullYear();
    endMonth = next.getUTCMonth() + 1;
    endDay = next.getUTCDate();
  }
  const scheduledEnd = zonedWallTimeToUtc(endYear, endMonth, endDay, endHour, endMin, timeZone);

  return { scheduledStart, scheduledEnd };
}

/**
 * Determines the authoritative shiftDate for an active check-in or check-out attempt.
 * Uses minute-level precision and calendar-day arithmetic for overnight shifts.
 */
export function determineActiveShiftDate(
  now: Date,
  startTimeStr: string,
  endTimeStr: string,
  isOvernight: boolean,
  timeZone: string = BUSINESS_TIMEZONE
): string {
  const localDate = getJakartaDateString(now, timeZone);
  const localTime = getJakartaTimeString(now, timeZone);

  if (!isOvernight) {
    return localDate;
  }

  const [startH, startM = 0] = startTimeStr.split(":").map(Number);
  const [endH, endM = 0] = endTimeStr.split(":").map(Number);
  const [rawCurrentH, currentM = 0] = localTime.split(":").map(Number);
  const currentH = rawCurrentH === 24 ? 0 : rawCurrentH;

  const startTotalMin = startH * 60 + startM;
  const endTotalMin = endH * 60 + endM;
  const currentTotalMin = currentH * 60 + currentM;

  // Overnight cutoff = min(start - 2h, end + 4h), at least 01:00
  const overnightCutoffMin = Math.max(60, Math.min(startTotalMin - 120, endTotalMin + 240));

  if (currentTotalMin < startTotalMin && currentTotalMin < overnightCutoffMin) {
    return subtractCalendarDay(localDate);
  }

  return localDate;
}
