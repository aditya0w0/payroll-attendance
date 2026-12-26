import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Award, Calendar, CheckCircle2, FileText, Flame, ShieldAlert } from "lucide-react";
import type { AttendanceRecordItem } from "@/domain/models";
import { attendanceService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { cleanShiftName, formatIdr, formatShortDate, formatTime } from "@/i18n";
import {
  buildEmployeeAttendanceProfile,
  getAttendanceNote,
  getAttendanceStatusPresentation,
  type HeatmapCell,
  type HeatmapDayState,
} from "@/lib/attendanceHeatmap";
import { Badge } from "@/components/hig/Badge";
import { Button } from "@/components/hig/Button";
import { Sheet } from "@/components/hig/Sheet";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";

const AVATAR_BG = [
  "bg-[#0062C4]",
  "bg-[#A65100]",
  "bg-[#167934]",
  "bg-[#4946B5]",
  "bg-[#8934B5]",
  "bg-[#C5221F]",
  "bg-[#0E7490]",
];

function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_BG[Math.abs(hash) % AVATAR_BG.length];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function heatmapCellClass(state: HeatmapDayState): string {
  switch (state) {
    case "perfect":
      return "bg-[#1f883d] dark:bg-[#30d158]";
    case "excused":
      return "bg-[#0062c4] dark:bg-[#409cff]";
    case "late":
      return "bg-[#d97706] dark:bg-[#ff9f0a]";
    case "exception":
      return "bg-[#c5221f] dark:bg-[#ff6961]";
    case "working":
      return "bg-[#4f46e5] dark:bg-[#818cf8]";
    case "future":
      return "bg-transparent border border-dashed border-black/[0.06] dark:border-white/[0.06]";
    default:
      return "bg-black/[0.07] dark:bg-white/[0.09]";
  }
}

export interface EmployeeProfileTarget {
  employeeId: string;
  fullName: string;
  employeeCode?: string;
  position?: string | null;
  shiftName?: string;
}

interface EmployeeProfileSheetProps {
  target: EmployeeProfileTarget | null;
  todayDate: string;
  orgTz: string;
  onClose: () => void;
  onEditRecord?: (rec: AttendanceRecordItem) => void;
}

export function EmployeeProfileSheet({
  target,
  todayDate,
  orgTz,
  onClose,
  onEditRecord,
}: EmployeeProfileSheetProps) {
  const { locale, t } = usePreferences();
  const isId = locale === "id";

  const [records, setRecords] = useState<AttendanceRecordItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCellDate, setSelectedCellDate] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!target) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const list = await attendanceService.list({
        employeeId: target.employeeId,
        limit: 180,
      });
      if (seq !== reqSeqRef.current) return;
      setRecords(list);
      setSelectedCellDate(list[0]?.shiftDate ?? todayDate);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(DomainError.fromUnknown(err).message);
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [target, todayDate]);

  useEffect(() => {
    if (!target) {
      setRecords([]);
      setSelectedCellDate(null);
      setError(null);
      return;
    }
    void load();
  }, [target, load]);

  const profile = useMemo(
    () => buildEmployeeAttendanceProfile(records, todayDate, 16, locale),
    [records, todayDate, locale]
  );

  const cellByDate = useMemo(() => {
    const map = new Map<string, HeatmapCell>();
    for (const col of profile.weeks) {
      for (const cell of col) {
        map.set(cell.date, cell);
      }
    }
    return map;
  }, [profile.weeks]);

  const activeCell = useMemo(() => {
    if (selectedCellDate && cellByDate.has(selectedCellDate)) {
      return cellByDate.get(selectedCellDate) ?? null;
    }
    const latestWithRecord = profile.weeks
      .flat()
      .filter((c) => c.record !== null)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    return latestWithRecord ?? cellByDate.get(todayDate) ?? null;
  }, [selectedCellDate, cellByDate, profile.weeks, todayDate]);

  const resolvedPosition = target?.position ?? records[0]?.employee.position ?? null;
  const resolvedCode = target?.employeeCode ?? records[0]?.employee.employeeId ?? "";
  const resolvedShift = target?.shiftName ?? records[0]?.shift.name ?? "";

  const standingUi = useMemo(() => {
    const s = profile.summary;
    if (s.standing === "straight_perfect") {
      return {
        tone: "green" as const,
        icon: Award,
        label: isId ? "Absensi Sempurna" : "Perfect Attendance",
        detail: isId
          ? `${s.perfectDays} hari murni tepat waktu · 0 koreksi`
          : `${s.perfectDays} untouched on-time days · 0 corrections`,
      };
    }
    if (s.standing === "clean_excused") {
      return {
        tone: "blue" as const,
        icon: CheckCircle2,
        label: isId
          ? `Bersih (${s.excusedDays} Izin/Koreksi)`
          : `Clean (${s.excusedDays} Excused)`,
        detail: isId
          ? `${s.perfectDays} murni · ${s.excusedDays} dikoreksi/bebas potongan`
          : `${s.perfectDays} pure · ${s.excusedDays} excused or corrected`,
      };
    }
    if (s.standing === "needs_attention") {
      return {
        tone: s.exceptionDays > 0 ? ("red" as const) : ("orange" as const),
        icon: ShieldAlert,
        label: isId ? "Ada Catatan Kehadiran" : "Has Attendance Flags",
        detail: isId
          ? `${s.lateDays} telat · ${s.exceptionDays} pengecualian`
          : `${s.lateDays} late · ${s.exceptionDays} exceptions`,
      };
    }
    return {
      tone: "neutral" as const,
      icon: Calendar,
      label: isId ? "Belum Ada Riwayat" : "No History Yet",
      detail: isId ? "Belum ada presensi tercatat" : "No attendance recorded yet",
    };
  }, [profile.summary, isId]);

  const StandingIcon = standingUi.icon;
  const dayLabels = isId
    ? ["Sen", "", "Rab", "", "Jum", "", "Min"]
    : ["Mon", "", "Wed", "", "Fri", "", "Sun"];

  return (
    <Sheet
      open={Boolean(target)}
      onClose={onClose}
      title={target?.fullName ?? ""}
      subtitle={
        [
          resolvedCode,
          resolvedPosition,
          resolvedShift ? cleanShiftName(resolvedShift) : "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined
      }
      maxWidth="max-w-3xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {isId ? "Tutup" : "Close"}
        </Button>
      }
    >
      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {loading && records.length === 0 ? (
        <EmptyState title={t.app.loading} />
      ) : (
        <div className="space-y-4">
          {/* Top Hero Bento Strip */}
          <div className="rounded-xl border border-separator bg-surface-alt/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-11 h-11 rounded-full text-white text-[13px] font-bold flex items-center justify-center shrink-0 ${avatarColor(
                  target?.fullName ?? "?"
                )}`}
              >
                {initialsOf(target?.fullName ?? "?")}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[15px] font-bold text-ink truncate">
                    {target?.fullName}
                  </span>
                  {resolvedCode && (
                    <span className="text-[11px] font-mono text-muted px-1.5 py-0.5 rounded bg-pill">
                      {resolvedCode}
                    </span>
                  )}
                </div>
                <div className="text-[12px] text-muted mt-0.5">{standingUi.detail}</div>
              </div>
            </div>

            <div className="shrink-0 flex items-center gap-2">
              <Badge tone={standingUi.tone} className="py-1 px-3 text-[12px] gap-1.5">
                <StandingIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{standingUi.label}</span>
              </Badge>
            </div>
          </div>

          {/* 4-Tile Bento KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-separator bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted uppercase tracking-wide">
                <span>{isId ? "Tepat Murni" : "Pure On-Time"}</span>
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#1f883d] dark:bg-[#30d158]" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[22px] font-bold tabular-nums text-ink">
                  {profile.summary.perfectDays}
                </span>
                <span className="text-[11.5px] font-semibold text-success tabular-nums">
                  {profile.summary.purePerfectRate}%
                </span>
              </div>
              <div className="mt-1 text-[11px] text-muted flex items-center gap-1 tabular-nums">
                <Flame className="w-3 h-3 text-success shrink-0" />
                <span>
                  {isId
                    ? `${profile.summary.pureStreak} hari beruntun`
                    : `${profile.summary.pureStreak} day streak`}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-separator bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted uppercase tracking-wide">
                <span>{isId ? "Izin / Koreksi" : "Excused / Edited"}</span>
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0062c4] dark:bg-[#409cff]" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[22px] font-bold tabular-nums text-ink">
                  {profile.summary.excusedDays}
                </span>
                <span className="text-[11.5px] text-muted">
                  {isId ? "hari" : "days"}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-muted tabular-nums">
                {isId
                  ? `${profile.noteLogs.length} catatan tersimpan`
                  : `${profile.noteLogs.length} logged notes`}
              </div>
            </div>

            <div className="rounded-xl border border-separator bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted uppercase tracking-wide">
                <span>{isId ? "Telat & Isu" : "Late & Issues"}</span>
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#d97706] dark:bg-[#ff9f0a]" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[22px] font-bold tabular-nums text-ink">
                  {profile.summary.lateDays + profile.summary.exceptionDays}
                </span>
                <span className="text-[11.5px] text-muted">
                  {isId ? "kali" : "flags"}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-muted tabular-nums">
                {isId
                  ? `${profile.summary.lateDays} telat · ${profile.summary.exceptionDays} tinjauan`
                  : `${profile.summary.lateDays} late · ${profile.summary.exceptionDays} exceptions`}
              </div>
            </div>

            <div className="rounded-xl border border-separator bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted uppercase tracking-wide">
                <span>{isId ? "Total Potongan" : "Deductions"}</span>
              </div>
              <div
                className={`mt-1.5 text-[18px] font-bold tabular-nums truncate ${
                  profile.summary.totalDeductions > 0 ? "text-danger" : "text-ink"
                }`}
              >
                {profile.summary.totalDeductions > 0
                  ? `-${formatIdr(profile.summary.totalDeductions)}`
                  : formatIdr(0)}
              </div>
              <div className="mt-1 text-[11px] text-muted tabular-nums">
                {isId
                  ? `${profile.summary.totalDays} hari tercatat`
                  : `${profile.summary.totalDays} days logged`}
              </div>
            </div>
          </div>

          {/* GitHub-Style 16-Week Contribution Heatmap Bento Card */}
          <div className="rounded-xl border border-separator bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-semibold text-ink">
                {isId
                  ? "Peta Kehadiran (16 Minggu Terakhir)"
                  : "Attendance Heatmap (Last 16 Weeks)"}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#1f883d] dark:bg-[#30d158]" />
                  {isId ? "Tepat" : "Pure"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0062c4] dark:bg-[#409cff]" />
                  {isId ? "Izin/Koreksi" : "Excused"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#d97706] dark:bg-[#ff9f0a]" />
                  {isId ? "Telat" : "Late"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#c5221f] dark:bg-[#ff6961]" />
                  {isId ? "Tinjauan" : "Issue"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-black/[0.07] dark:bg-white/[0.09]" />
                  {isId ? "Libur/Kosong" : "None"}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="inline-block min-w-max">
                {/* Month Headers */}
                <div className="flex items-center pl-8 mb-1.5">
                  <div
                    className="grid gap-[4px]"
                    style={{
                      gridTemplateColumns: `repeat(${profile.weeks.length}, 18px)`,
                    }}
                  >
                    {profile.weeks.map((_, idx) => {
                      const monthLabel = profile.monthLabels.find((m) => m.weekIndex === idx);
                      return (
                        <div
                          key={idx}
                          className="text-[10.5px] font-medium text-muted leading-none whitespace-nowrap"
                        >
                          {monthLabel?.label ?? ""}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 7-Row x 16-Col Grid */}
                <div className="flex items-start gap-2">
                  <div className="grid grid-rows-7 gap-[4px] w-6 text-[10px] text-muted leading-none pt-[2px]">
                    {dayLabels.map((lbl, idx) => (
                      <div key={idx} className="h-[18px] flex items-center">
                        {lbl}
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-[4px]">
                    {profile.weeks.map((week, wIdx) => (
                      <div key={wIdx} className="grid grid-rows-7 gap-[4px]">
                        {week.map((cell) => {
                          const isSelected = activeCell?.date === cell.date;
                          const isDisabled = cell.state === "future";
                          const cellNote = cell.record ? getAttendanceNote(cell.record) : "";
                          return (
                            <button
                              key={cell.date}
                              type="button"
                              disabled={isDisabled}
                              onMouseEnter={() => !isDisabled && setSelectedCellDate(cell.date)}
                              onFocus={() => !isDisabled && setSelectedCellDate(cell.date)}
                              onClick={() => !isDisabled && setSelectedCellDate(cell.date)}
                              aria-label={`${cell.date}: ${cell.state}${cellNote ? ` - ${cellNote}` : ""}`}
                              title={`${formatShortDate(cell.date, locale)}${
                                cellNote ? ` · ${cellNote}` : ""
                              }`}
                              className={`w-[18px] h-[18px] rounded-[4px] transition-transform ${heatmapCellClass(
                                cell.state
                              )} ${
                                isSelected && !isDisabled
                                  ? "ring-2 ring-accent ring-offset-1 ring-offset-surface scale-110"
                                  : !isDisabled
                                    ? "hover:scale-110"
                                    : ""
                              }`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Day Inspector */}
            {activeCell && (
              <div className="rounded-lg border border-separator bg-surface-alt/70 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12.5px] font-semibold text-ink tabular-nums">
                      {formatShortDate(activeCell.date, locale)}
                    </span>
                    {activeCell.record ? (
                      <>
                        {(() => {
                          const pres = getAttendanceStatusPresentation(
                            activeCell.record,
                            todayDate,
                            locale
                          );
                          return <Badge tone={pres.tone}>{pres.label}</Badge>;
                        })()}
                        <span className="text-[11.5px] text-muted tabular-nums">
                          {formatTime(activeCell.record.checkInTime, locale, orgTz)} {"->"}{" "}
                          {activeCell.record.checkOutTime
                            ? formatTime(activeCell.record.checkOutTime, locale, orgTz)
                            : "-"}
                        </span>
                        <span
                          className={`text-[11.5px] font-semibold tabular-nums ${
                            activeCell.record.lateDeduction > 0 ? "text-danger" : "text-muted"
                          }`}
                        >
                          {activeCell.record.lateDeduction > 0
                            ? `-${formatIdr(activeCell.record.lateDeduction)}`
                            : formatIdr(0)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[12px] text-muted">
                        {isId ? "Tidak ada presensi pada hari ini" : "No attendance record on this day"}
                      </span>
                    )}
                  </div>

                  {activeCell.record && getAttendanceNote(activeCell.record) && (
                    <div className="text-[12px] text-ink flex items-start gap-1.5 pt-0.5">
                      <FileText className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
                      <span className="break-words">{getAttendanceNote(activeCell.record)}</span>
                    </div>
                  )}
                </div>

                {activeCell.record && onEditRecord && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="shrink-0"
                    onClick={() => {
                      const recToEdit = activeCell.record!;
                      onClose();
                      onEditRecord(recToEdit);
                    }}
                  >
                    {t.attendance.correctButton}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Correction & Excuse Note Logs Bento Card */}
          <div className="rounded-xl border border-separator bg-surface overflow-hidden">
            <div className="px-4 py-3 border-b border-separator bg-surface-alt/50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-accent" />
                <span className="text-[13px] font-semibold text-ink">
                  {isId ? "Log Catatan & Koreksi" : "Correction & Excuse Note Logs"}
                </span>
              </div>
              <Badge tone={profile.noteLogs.length > 0 ? "blue" : "neutral"}>
                {profile.noteLogs.length}
              </Badge>
            </div>

            {profile.noteLogs.length === 0 ? (
              <div className="px-4 py-5 text-center text-[12.5px] text-muted">
                {isId
                  ? "Belum ada catatan koreksi atau penghapusan potongan untuk karyawan ini."
                  : "No manual corrections or waived deduction notes recorded for this employee."}
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-separator">
                {profile.noteLogs.map((rec) => {
                  const pres = getAttendanceStatusPresentation(rec, todayDate, locale);
                  const note = getAttendanceNote(rec);
                  return (
                    <div
                      key={rec.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2 hover:bg-surface-alt/50 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[12px] font-semibold text-ink tabular-nums">
                            {formatShortDate(rec.shiftDate, locale)}
                          </span>
                          <Badge tone={pres.tone}>{pres.label}</Badge>
                          <span className="text-[11px] text-muted tabular-nums">
                            {formatTime(rec.checkInTime, locale, orgTz)} {"->"}{" "}
                            {rec.checkOutTime ? formatTime(rec.checkOutTime, locale, orgTz) : "-"}
                          </span>
                          <span
                            className={`text-[11px] font-semibold tabular-nums ${
                              rec.lateDeduction > 0 ? "text-danger" : "text-success"
                            }`}
                          >
                            {rec.lateDeduction > 0
                              ? `-${formatIdr(rec.lateDeduction)}`
                              : formatIdr(0)}
                          </span>
                        </div>
                        <p className="text-[12.5px] text-ink break-words">
                          {note ||
                            (isId
                              ? "Potongan dihapus tanpa catatan tambahan."
                              : "Deduction waived with no additional note.")}
                        </p>
                      </div>

                      {onEditRecord && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="shrink-0"
                          onClick={() => {
                            onClose();
                            onEditRecord(rec);
                          }}
                        >
                          {t.attendance.correctButton}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

interface EmployeeHoverNameProps {
  name: string;
  employeeCode?: string;
  shiftLabel?: string;
  recordsForEmployee?: AttendanceRecordItem[];
  todayDate: string;
  onClick: () => void;
}

export function EmployeeHoverName({
  name,
  employeeCode,
  shiftLabel,
  recordsForEmployee,
  todayDate,
  onClick,
}: EmployeeHoverNameProps) {
  const { locale } = usePreferences();
  const isId = locale === "id";
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const timerRef = useRef<number | null>(null);

  const miniProfile = useMemo(() => {
    if (!coords || !recordsForEmployee) return null;
    return buildEmployeeAttendanceProfile(recordsForEmployee, todayDate, 4, locale);
  }, [coords, recordsForEmployee, todayDate, locale]);

  const showPreview = () => {
    if (!recordsForEmployee || recordsForEmployee.length === 0) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const rect = btnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cardW = 280;
      const cardH = 148;
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - cardW - 12));
      const preferBelow = rect.bottom + 8 + cardH < window.innerHeight;
      const top = preferBelow ? rect.bottom + 8 : Math.max(12, rect.top - cardH - 8);
      setCoords({ top, left });
    }, 180);
  };

  const hidePreview = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setCoords(null);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => {
          hidePreview();
          onClick();
        }}
        onMouseEnter={showPreview}
        onMouseLeave={hidePreview}
        onFocus={showPreview}
        onBlur={hidePreview}
        className="text-left font-semibold text-ink hover:text-accent hover:underline decoration-accent/50 underline-offset-2 transition-colors focus-visible:outline-none focus-visible:text-accent"
      >
        {name}
      </button>

      {coords &&
        miniProfile &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            style={{ top: coords.top, left: coords.left, width: 280 }}
            className="fixed z-50 pointer-events-none rounded-xl border border-line bg-surface shadow-xl p-3 space-y-2.5 animate-in fade-in duration-100"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold text-ink truncate">{name}</div>
                {(employeeCode || shiftLabel) && (
                  <div className="text-[10.5px] text-muted truncate">
                    {[employeeCode, shiftLabel].filter(Boolean).join(" · ")}
                  </div>
                )}
              </div>
              {miniProfile.summary.standing === "straight_perfect" ? (
                <Badge tone="green">{isId ? "Sempurna" : "Perfect"}</Badge>
              ) : miniProfile.summary.standing === "clean_excused" ? (
                <Badge tone="blue">{isId ? "Ada Izin" : "Excused"}</Badge>
              ) : (
                <Badge tone="orange">{isId ? "Ada Catatan" : "Flagged"}</Badge>
              )}
            </div>

            {/* Mini 14-day GitHub strip */}
            <div className="flex items-center gap-[3px]">
              {miniProfile.recentDays.map((cell) => (
                <span
                  key={cell.date}
                  className={`w-[15px] h-[15px] rounded-[3px] ${heatmapCellClass(cell.state)}`}
                />
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg bg-surface-alt px-2 py-1">
                <div className="text-[13px] font-bold tabular-nums text-success">
                  {miniProfile.summary.perfectDays}
                </div>
                <div className="text-[9.5px] text-muted">{isId ? "Tepat" : "Pure"}</div>
              </div>
              <div className="rounded-lg bg-surface-alt px-2 py-1">
                <div className="text-[13px] font-bold tabular-nums text-accent">
                  {miniProfile.summary.excusedDays}
                </div>
                <div className="text-[9.5px] text-muted">{isId ? "Izin" : "Excused"}</div>
              </div>
              <div className="rounded-lg bg-surface-alt px-2 py-1">
                <div className="text-[13px] font-bold tabular-nums text-warning">
                  {miniProfile.summary.lateDays + miniProfile.summary.exceptionDays}
                </div>
                <div className="text-[9.5px] text-muted">{isId ? "Telat/Isu" : "Flags"}</div>
              </div>
            </div>

            <div className="text-[10.5px] text-accent font-medium text-center">
              {isId ? "Klik nama untuk Bento Grid & log lengkap" : "Click name for Bento Grid & full logs"}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
