import {
  isAttendanceRejected,
  type AttendanceRecordItem,
} from "@/domain/models";
import { formatDurationMinutes, type Locale } from "@/i18n";
import type { BadgeTone } from "@/components/ui/badge";

export function getTodayDateStrInTz(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }
}

export type HeatmapDayState =
  | "perfect"
  | "excused"
  | "late"
  | "exception"
  | "working"
  | "empty"
  | "future";

export type EmployeeAttendanceStanding =
  | "straight_perfect"
  | "clean_excused"
  | "needs_attention"
  | "no_data";

export interface AttendanceStatusPresentation {
  label: string;
  shortLabel: string;
  tone: BadgeTone;
  state: Exclude<HeatmapDayState, "empty" | "future">;
}

export interface HeatmapCell {
  date: string; // YYYY-MM-DD
  dayOfWeek: number; // 0 = Mon .. 6 = Sun
  state: HeatmapDayState;
  record: AttendanceRecordItem | null;
}

export interface HeatmapMonthLabel {
  weekIndex: number;
  label: string;
}

export interface EmployeeAttendanceSummary {
  totalDays: number;
  perfectDays: number;
  excusedDays: number;
  lateDays: number;
  exceptionDays: number;
  workingDays: number;
  totalDeductions: number;
  onTimeRate: number; // (perfect + excused) / settled
  purePerfectRate: number; // perfect / settled
  cleanStreak: number; // consecutive recent settled days with perfect or excused
  pureStreak: number; // consecutive recent settled days with untouched perfect only
  standing: EmployeeAttendanceStanding;
}

export interface EmployeeAttendanceProfile {
  weeks: HeatmapCell[][];
  monthLabels: HeatmapMonthLabel[];
  summary: EmployeeAttendanceSummary;
  noteLogs: AttendanceRecordItem[];
  recentDays: HeatmapCell[];
}

export function getAttendanceNote(
  rec: Pick<AttendanceRecordItem, "manualCorrectionNote" | "earlyCheckOutReason">
): string {
  const manual = rec.manualCorrectionNote?.trim();
  if (manual) return manual;
  const early = rec.earlyCheckOutReason?.trim();
  if (early) return early;
  return "";
}

export function isAttendanceExcusedOrCorrected(
  rec: Pick<
    AttendanceRecordItem,
    "lateDeductionWaived" | "earlyCheckOutApproved" | "manualCorrectionNote" | "correctedByUserId"
  >
): boolean {
  return Boolean(
    rec.lateDeductionWaived ||
      rec.earlyCheckOutApproved ||
      rec.manualCorrectionNote?.trim() ||
      rec.correctedByUserId
  );
}

export function classifyAttendanceRecord(
  rec: Pick<
    AttendanceRecordItem,
    | "status"
    | "shiftDate"
    | "checkOutTime"
    | "lateMinutes"
    | "lateDeductionWaived"
    | "earlyCheckOutApproved"
    | "manualCorrectionNote"
    | "correctedByUserId"
  >,
  todayDate: string
): Exclude<HeatmapDayState, "empty" | "future"> {
  if (isAttendanceRejected(rec) || rec.status === "EXCEPTION") {
    return "exception";
  }
  if (rec.status === "CHECKED_IN" && !rec.checkOutTime && rec.shiftDate < todayDate) {
    return "exception";
  }
  if (rec.status === "LATE_COMPLETED") {
    return "late";
  }
  if (rec.status === "CHECKED_IN") {
    if (rec.lateMinutes > 0 && !rec.lateDeductionWaived) {
      return "late";
    }
    if (rec.lateDeductionWaived) {
      return "excused";
    }
    return "working";
  }
  if (rec.status === "COMPLETED") {
    return isAttendanceExcusedOrCorrected(rec) ? "excused" : "perfect";
  }
  return "exception";
}

export function getAttendanceStatusPresentation(
  rec: AttendanceRecordItem,
  todayDate: string,
  locale: Locale
): AttendanceStatusPresentation {
  const isId = locale === "id";
  const state = classifyAttendanceRecord(rec, todayDate);

  if (rec.status === "COMPLETED") {
    if (rec.lateDeductionWaived) {
      return {
        label: isId ? "Izin · Bebas Potongan" : "Excused · Waived",
        shortLabel: isId ? "Bebas Potongan" : "Waived",
        tone: "blue",
        state,
      };
    }
    if (rec.earlyCheckOutApproved) {
      return {
        label: isId ? "Izin Pulang Awal" : "Excused Early Out",
        shortLabel: isId ? "Izin Pulang" : "Excused Out",
        tone: "blue",
        state,
      };
    }
    if (rec.manualCorrectionNote?.trim() || rec.correctedByUserId) {
      return {
        label: isId ? "Dikoreksi · Izin" : "Excused · Corrected",
        shortLabel: isId ? "Dikoreksi" : "Corrected",
        tone: "purple",
        state,
      };
    }
    return {
      label: isId ? "Tepat Waktu" : "On Time",
      shortLabel: isId ? "Tepat Waktu" : "On Time",
      tone: "green",
      state,
    };
  }

  if (rec.status === "LATE_COMPLETED") {
    return {
      label: `${isId ? "Telat" : "Late"} ${formatDurationMinutes(rec.lateMinutes, locale)}`,
      shortLabel: isId ? "Telat" : "Late",
      tone: "orange",
      state,
    };
  }

  if (rec.status === "CHECKED_IN" && !rec.checkOutTime) {
    if (rec.shiftDate < todayDate) {
      return {
        label: isId ? "Belum Scan Pulang" : "Missing Check-Out",
        shortLabel: isId ? "Lupa Pulang" : "No Out",
        tone: "orange",
        state,
      };
    }
    if (rec.lateMinutes > 0 && !rec.lateDeductionWaived) {
      return {
        label: `${isId ? "Bekerja · Telat" : "Working · Late"} ${formatDurationMinutes(rec.lateMinutes, locale)}`,
        shortLabel: isId ? "Telat" : "Late",
        tone: "orange",
        state,
      };
    }
    if (rec.lateDeductionWaived) {
      return {
        label: isId ? "Bekerja · Izin" : "Working · Excused",
        shortLabel: isId ? "Izin" : "Excused",
        tone: "blue",
        state,
      };
    }
    return {
      label: isId ? "Sedang Bekerja" : "Working",
      shortLabel: isId ? "Bekerja" : "Working",
      tone: "blue",
      state,
    };
  }

  if (isAttendanceRejected(rec)) {
    return {
      label: isId ? "Ditolak" : "Rejected",
      shortLabel: isId ? "Ditolak" : "Rejected",
      tone: "red",
      state,
    };
  }

  return {
    label: isId ? "Perlu Tinjauan" : "Exception",
    shortLabel: isId ? "Tinjauan" : "Exception",
    tone: "red",
    state,
  };
}

function parseIsoDateUtc(isoDate: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function formatUtcIsoDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addUtcDays(dt: Date, days: number): Date {
  const copy = new Date(dt.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

const SHORT_MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function buildEmployeeAttendanceProfile(
  records: AttendanceRecordItem[],
  todayDate: string,
  weeksCount = 16,
  locale: Locale = "id"
): EmployeeAttendanceProfile {
  const clampedWeeks = Math.max(4, Math.min(26, weeksCount));
  const byDate = new Map<string, AttendanceRecordItem>();
  for (const rec of records) {
    if (!byDate.has(rec.shiftDate)) {
      byDate.set(rec.shiftDate, rec);
    }
  }

  const todayUtc = parseIsoDateUtc(todayDate);
  const todayDowMon0 = (todayUtc.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const endOfWeekUtc = addUtcDays(todayUtc, 6 - todayDowMon0);
  const startUtc = addUtcDays(endOfWeekUtc, -(clampedWeeks * 7 - 1));

  const weeks: HeatmapCell[][] = [];
  const monthLabels: HeatmapMonthLabel[] = [];
  const months = locale === "id" ? SHORT_MONTHS_ID : SHORT_MONTHS_EN;
  let lastLabeledMonth = -1;

  for (let w = 0; w < clampedWeeks; w++) {
    const col: HeatmapCell[] = [];
    for (let d = 0; d < 7; d++) {
      const cellUtc = addUtcDays(startUtc, w * 7 + d);
      const dateStr = formatUtcIsoDate(cellUtc);
      const rec = byDate.get(dateStr) ?? null;
      let state: HeatmapDayState;
      if (dateStr > todayDate) {
        state = "future";
      } else if (rec) {
        state = classifyAttendanceRecord(rec, todayDate);
      } else {
        state = "empty";
      }
      col.push({ date: dateStr, dayOfWeek: d, state, record: rec });
    }
    weeks.push(col);

    // Place month label when the month starts in this week (or for the first week)
    const firstOfMonth = col.find((c) => c.date.endsWith("-01"));
    if (firstOfMonth) {
      const monthIdx = Number(firstOfMonth.date.slice(5, 7)) - 1;
      if (monthIdx !== lastLabeledMonth) {
        // Avoid colliding with week 0 label
        if (monthLabels.length === 0 || w - monthLabels[monthLabels.length - 1].weekIndex >= 2) {
          monthLabels.push({ weekIndex: w, label: months[monthIdx] ?? "" });
        }
        lastLabeledMonth = monthIdx;
      }
    } else if (w === 0) {
      const monthIdx = Number(col[0].date.slice(5, 7)) - 1;
      monthLabels.push({ weekIndex: 0, label: months[monthIdx] ?? "" });
      lastLabeledMonth = monthIdx;
    }
  }

  // Sort unique records descending by shiftDate for stats & streaks
  const sortedDesc = Array.from(byDate.values()).sort((a, b) =>
    b.shiftDate.localeCompare(a.shiftDate)
  );

  let perfectDays = 0;
  let excusedDays = 0;
  let lateDays = 0;
  let exceptionDays = 0;
  let workingDays = 0;
  let totalDeductions = 0;

  for (const rec of sortedDesc) {
    const st = classifyAttendanceRecord(rec, todayDate);
    if (st === "perfect") perfectDays++;
    else if (st === "excused") excusedDays++;
    else if (st === "late") lateDays++;
    else if (st === "exception") exceptionDays++;
    else if (st === "working") workingDays++;
    totalDeductions += Math.max(0, rec.lateDeduction || 0);
  }

  const totalDays = sortedDesc.length;
  const settledDays = perfectDays + excusedDays + lateDays + exceptionDays;
  const onTimeRate =
    settledDays > 0 ? Math.round(((perfectDays + excusedDays) / settledDays) * 100) : 0;
  const purePerfectRate =
    settledDays > 0 ? Math.round((perfectDays / settledDays) * 100) : 0;

  let cleanStreak = 0;
  for (const rec of sortedDesc) {
    const st = classifyAttendanceRecord(rec, todayDate);
    if (st === "working") continue;
    if (st === "perfect" || st === "excused") cleanStreak++;
    else break;
  }

  let pureStreak = 0;
  for (const rec of sortedDesc) {
    const st = classifyAttendanceRecord(rec, todayDate);
    if (st === "working") continue;
    if (st === "perfect") pureStreak++;
    else break;
  }

  let standing: EmployeeAttendanceStanding;
  if (totalDays === 0) {
    standing = "no_data";
  } else if (lateDays === 0 && exceptionDays === 0 && excusedDays === 0 && perfectDays > 0) {
    standing = "straight_perfect";
  } else if (lateDays === 0 && exceptionDays === 0 && (excusedDays > 0 || workingDays > 0)) {
    standing = "clean_excused";
  } else {
    standing = "needs_attention";
  }

  const noteLogs = sortedDesc.filter(
    (rec) => Boolean(getAttendanceNote(rec)) || isAttendanceExcusedOrCorrected(rec)
  );

  const flatNonFuture = weeks.flat().filter((c) => c.state !== "future");
  const recentDays = flatNonFuture.slice(-14);

  return {
    weeks,
    monthLabels,
    summary: {
      totalDays,
      perfectDays,
      excusedDays,
      lateDays,
      exceptionDays,
      workingDays,
      totalDeductions,
      onTimeRate,
      purePerfectRate,
      cleanStreak,
      pureStreak,
      standing,
    },
    noteLogs,
    recentDays,
  };
}
