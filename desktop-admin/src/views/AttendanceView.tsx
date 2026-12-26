import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FileText } from "lucide-react";
import {
  isAttendanceLatePendingReview,
  isAttendancePendingApproval,
  type AttendanceRecordItem,
  type AttendanceStatus,
} from "@/domain/models";
import { attendanceService, organizationService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { cleanShiftName, formatDurationMinutes, formatIdr, formatShortDate, formatTime } from "@/i18n";
import {
  getAttendanceNote,
  getAttendanceStatusPresentation,
} from "@/lib/attendanceHeatmap";
import {
  EmployeeHoverName,
  EmployeeProfileSheet,
  type EmployeeProfileTarget,
} from "@/components/EmployeeProfileSheet";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/hig/Badge";
import { Sheet } from "@/components/hig/Sheet";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { ToggleSwitch } from "@/components/hig/ToggleSwitch";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { MacDatePicker } from "@/components/hig/MacDatePicker";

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

function getTodayDateStrInTz(timeZone: string): string {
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

function isoToTzHHMM(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return dt.toLocaleTimeString("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return dt.toLocaleTimeString("en-GB", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
}

function tzOffsetString(timeZone: string, dateStr: string): string {
  if (timeZone === "Asia/Jakarta") return "+07:00";
  if (timeZone === "Asia/Makassar") return "+08:00";
  if (timeZone === "Asia/Jayapura") return "+09:00";
  try {
    const probe = new Date(`${dateStr}T12:00:00Z`);
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(probe);
    const raw = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/i.exec(raw);
    if (m) {
      return `${m[1]}${m[2].padStart(2, "0")}:${(m[3] || "00").padStart(2, "0")}`;
    }
  } catch {
    // fallback below
  }
  return "+07:00";
}

function tzLabelFor(timeZone: string): string {
  if (timeZone === "Asia/Jakarta") return "WIB";
  if (timeZone === "Asia/Makassar") return "WITA";
  if (timeZone === "Asia/Jayapura") return "WIT";
  return timeZone;
}

function tzDateTimeToIso(shiftDate: string, hhmm: string, timeZone: string): string | undefined {
  const clean = hhmm.trim();
  if (!clean) return undefined;
  if (/^\d{2}:\d{2}$/.test(clean) && /^\d{4}-\d{2}-\d{2}$/.test(shiftDate)) {
    return `${shiftDate}T${clean}:00${tzOffsetString(timeZone, shiftDate)}`;
  }
  return clean;
}

function hhmmToMinutes(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function AttendanceView({
  refreshSignal,
  isActive = true,
  onResolved,
}: {
  refreshSignal: number;
  isActive?: boolean;
  onResolved?: () => void;
}) {
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [tab, setTab] = useState<"daily" | "approvals">("daily");
  const [orgTz, setOrgTz] = useState("Asia/Jakarta");
  const [records, setRecords] = useState<AttendanceRecordItem[]>([]);
  const [shiftDate, setShiftDate] = useState("");
  const [statusFilter, setStatusFilter] = useState<AttendanceStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [correcting, setCorrecting] = useState<AttendanceRecordItem | null>(null);
  const [profileTarget, setProfileTarget] = useState<EmployeeProfileTarget | null>(null);
  const [checkInTime, setCheckInTime] = useState("");
  const [checkOutTime, setCheckOutTime] = useState("");
  const [status, setStatus] = useState<AttendanceStatus>("COMPLETED");
  const [earlyApproved, setEarlyApproved] = useState(false);
  const [waiveLate, setWaiveLate] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const loadSeqRef = React.useRef(0);
  const resolvingIdsRef = React.useRef<Set<string>>(new Set());

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    const reqId = ++loadSeqRef.current;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const [list, orgInfo] = await Promise.all([
        attendanceService.list({
          shiftDate: shiftDate || undefined,
          status: statusFilter || undefined,
        }),
        silent ? Promise.resolve(null) : organizationService.get().catch(() => null),
      ]);
      if (reqId !== loadSeqRef.current) return;
      setRecords(list);
      if (orgInfo?.timezone) setOrgTz(orgInfo.timezone);
    } catch (err) {
      if (reqId !== loadSeqRef.current) return;
      if (!silent) setError(DomainError.fromUnknown(err).message);
    } finally {
      if (reqId === loadSeqRef.current && !silent) {
        setLoading(false);
      }
    }
  }, [shiftDate, statusFilter]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  // Live silent refresh every 30s and on window focus ONLY when this tab is active and visible
  useEffect(() => {
    if (!isActive) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void load({ silent: true });
    }, 30_000);
    const onFocus = () => {
      if (!document.hidden) void load({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load, isActive]);

  const todayInOrgTz = getTodayDateStrInTz(orgTz);

  const pendingApprovals = useMemo(
    () => records.filter((r) => isAttendancePendingApproval(r, todayInOrgTz)),
    [records, todayInOrgTz]
  );

  const recordsByEmployee = useMemo(() => {
    const map = new Map<string, AttendanceRecordItem[]>();
    for (const rec of records) {
      const list = map.get(rec.employeeId);
      if (list) list.push(rec);
      else map.set(rec.employeeId, [rec]);
    }
    return map;
  }, [records]);

  const openEmployeeProfile = (rec: AttendanceRecordItem) => {
    setProfileTarget({
      employeeId: rec.employeeId,
      fullName: rec.employee.fullName,
      employeeCode: rec.employee.employeeId,
      position: rec.employee.position ?? null,
      shiftName: rec.shift.name,
    });
  };

  const openCorrect = (
    rec: AttendanceRecordItem,
    overrides?: {
      status?: AttendanceStatus;
      checkOutTime?: string;
      earlyApproved?: boolean;
      waiveLate?: boolean;
    }
  ) => {
    setCorrecting(rec);
    setCheckInTime(isoToTzHHMM(rec.checkInTime, orgTz));
    setCheckOutTime(overrides?.checkOutTime ?? isoToTzHHMM(rec.checkOutTime, orgTz));
    setStatus(overrides?.status ?? rec.status);
    setEarlyApproved(overrides?.earlyApproved ?? Boolean(rec.earlyCheckOutApproved));
    setWaiveLate(overrides?.waiveLate ?? Boolean(rec.lateDeductionWaived));
    setReason("");
  };

  const addCalendarDay = (isoDate: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
    if (!m) return isoDate;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
    return d.toISOString().slice(0, 10);
  };

  const handleCorrect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correcting) return;
    setSubmitting(true);
    try {
      // Detect post-midnight check-in on overnight shifts (e.g. 22:00-06:00 shift with 00:15 check-in)
      const shiftStartMin = hhmmToMinutes(correcting.shift.startTime);
      const shiftEndMin = hhmmToMinutes(correcting.shift.endTime);
      const checkInMin = hhmmToMinutes(checkInTime);
      const checkOutMin = hhmmToMinutes(checkOutTime);
      const isOvernightShift =
        shiftStartMin !== null && shiftEndMin !== null && shiftEndMin <= shiftStartMin;

      const inDate =
        isOvernightShift &&
        shiftStartMin !== null &&
        checkInMin !== null &&
        shiftStartMin - checkInMin > 360
          ? addCalendarDay(correcting.shiftDate)
          : correcting.shiftDate;

      const outDate =
        checkInMin !== null && checkOutMin !== null && checkOutMin < checkInMin
          ? addCalendarDay(inDate)
          : inDate;

      await attendanceService.correct({
        recordId: correcting.id,
        checkInTime: tzDateTimeToIso(inDate, checkInTime, orgTz),
        checkOutTime: tzDateTimeToIso(outDate, checkOutTime, orgTz),
        status,
        earlyCheckOutApproved: earlyApproved,
        waiveLateDeduction: waiveLate,
        lateReviewDismissed: true,
        correctionReason: reason.trim(),
      });
      setCorrecting(null);
      showToast(t.attendance.correctedSuccess, "success");
      await load();
      onResolved?.();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const quickWaiveLate = async (rec: AttendanceRecordItem, waive: boolean) => {
    if (resolvingIdsRef.current.has(rec.id)) return;
    resolvingIdsRef.current.add(rec.id);
    try {
      await attendanceService.correct({
        recordId: rec.id,
        ...(rec.checkOutTime && rec.status !== "EXCEPTION" && rec.status !== "REJECTED"
          ? { status: waive ? "COMPLETED" : "LATE_COMPLETED" }
          : {}),
        ...(waive && rec.isEarlyCheckOut ? { earlyCheckOutApproved: true } : {}),
        waiveLateDeduction: waive,
        lateReviewDismissed: true,
        correctionReason: waive
          ? isId
            ? "Potongan keterlambatan dihapus oleh Owner dari konsol desktop"
            : "Owner waived late deduction from desktop console"
          : isId
          ? "Potongan keterlambatan dipertahankan oleh Owner dari konsol desktop"
          : "Owner confirmed late deduction from desktop console",
      });
      showToast(
        waive
          ? isId
            ? "Potongan keterlambatan dihapus."
            : "Late deduction erased."
          : isId
          ? "Potongan keterlambatan dikonfirmasi."
          : "Late deduction kept.",
        "success"
      );
      await load();
      onResolved?.();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      resolvingIdsRef.current.delete(rec.id);
    }
  };

  const quickResolve = async (rec: AttendanceRecordItem, approve: boolean) => {
    if (approve && !rec.checkOutTime) {
      openCorrect(rec, {
        status: rec.lateMinutes > 0 && !rec.lateDeductionWaived ? "LATE_COMPLETED" : "COMPLETED",
        checkOutTime: rec.shift.endTime || "17:00",
        earlyApproved: true,
      });
      return;
    }
    if (resolvingIdsRef.current.has(rec.id)) return;
    resolvingIdsRef.current.add(rec.id);
    try {
      await attendanceService.correct({
        recordId: rec.id,
        status: approve
          ? rec.lateMinutes > 0 && !rec.lateDeductionWaived
            ? "LATE_COMPLETED"
            : "COMPLETED"
          : "REJECTED",
        earlyCheckOutApproved: approve,
        correctionReason: approve
          ? isId
            ? "Disetujui oleh Owner dari konsol desktop"
            : "Owner approved attendance exception from desktop console"
          : isId
          ? "Ditolak oleh Owner dari konsol desktop"
          : "Owner rejected attendance exception from desktop console",
      });
      showToast(t.attendance.correctedSuccess, "success");
      await load();
      onResolved?.();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      resolvingIdsRef.current.delete(rec.id);
    }
  };

  const quickReasons = isId
    ? [
        "Dinas luar / perjalanan kerja",
        "Izin terlambat disetujui",
        "Lupa scan pulang",
        "Kendala teknis perangkat",
      ]
    : [
        "Business trip / abroad",
        "Excused late arrival",
        "Forgot to scan check-out",
        "Device or technical issue",
      ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: "daily", label: isId ? "Log Harian" : "Daily Log" },
            {
              value: "approvals",
              label: isId ? "Perlu Persetujuan" : "Needs Approval",
              count: pendingApprovals.length,
            },
          ]}
        />

        {tab === "daily" && (
          <div className="flex items-center gap-2.5">
            <MacDatePicker
              value={shiftDate}
              onChange={setShiftDate}
              locale={locale}
              placeholder={isId ? "Semua Tanggal" : "All Dates"}
            />
            <select
              className="hig-input w-44 font-medium"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AttendanceStatus | "")}
            >
              <option value="">{t.attendance.statusFilter}</option>
              <option value="COMPLETED">{isId ? "Tepat Waktu / Izin" : "Completed / Excused"}</option>
              <option value="LATE_COMPLETED">{isId ? "Terlambat" : "Late Completed"}</option>
              <option value="CHECKED_IN">{isId ? "Belum Pulang" : "Checked In"}</option>
              <option value="EXCEPTION">{isId ? "Pengecualian" : "Exception"}</option>
            </select>
          </div>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {tab === "daily" ? (
        <Card padding="none">
          {loading && records.length === 0 ? (
            <EmptyState title={t.app.loading} />
          ) : records.length === 0 ? (
            <EmptyState title={t.app.noData} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{isId ? "Karyawan" : "Employee"}</TableHead>
                  <TableHead>{isId ? "Jam Masuk" : "Check In"}</TableHead>
                  <TableHead>{isId ? "Jam Pulang" : "Check Out"}</TableHead>
                  <TableHead>{t.app.status}</TableHead>
                  <TableHead>{isId ? "Catatan" : "Notes"}</TableHead>
                  <TableHead>{isId ? "Potongan" : "Deduction"}</TableHead>
                  <TableHead className="text-right">{t.app.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((rec) => {
                  const badge = getAttendanceStatusPresentation(rec, todayInOrgTz, locale);
                  const noteText = getAttendanceNote(rec);
                  return (
                    <TableRow key={rec.id}>
                      <TableCell>
                        <EmployeeHoverName
                          name={rec.employee.fullName}
                          employeeCode={rec.employee.employeeId}
                          shiftLabel={cleanShiftName(rec.shift.name)}
                          recordsForEmployee={recordsByEmployee.get(rec.employeeId)}
                          todayDate={todayInOrgTz}
                          onClick={() => openEmployeeProfile(rec)}
                        />
                        <div className="text-[11px] text-muted tabular-nums">
                          {cleanShiftName(rec.shift.name)} · {formatShortDate(rec.shiftDate, locale)}
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums font-medium">
                        {formatTime(rec.checkInTime, locale, orgTz)}
                      </TableCell>
                      <TableCell className="tabular-nums font-medium">
                        {rec.checkOutTime ? (
                          formatTime(rec.checkOutTime, locale, orgTz)
                        ) : rec.shiftDate < todayInOrgTz ? (
                          <span className="text-danger">-</span>
                        ) : (
                          <span className="text-muted">-</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </TableCell>
                      <TableCell className="max-w-[220px]">
                        {noteText ? (
                          <button
                            type="button"
                            onClick={() => openEmployeeProfile(rec)}
                            title={noteText}
                            className="group inline-flex items-start gap-1.5 text-left max-w-full rounded-md px-2 py-1 -mx-2 -my-1 hover:bg-surface-alt transition-colors"
                          >
                            <FileText className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
                            <span className="text-[12px] text-ink line-clamp-2 break-words group-hover:text-accent">
                              {noteText}
                            </span>
                          </button>
                        ) : (
                          <span className="text-[12px] text-subtle">-</span>
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums font-semibold">
                        {rec.status === "CHECKED_IN" ? (
                          <span className="text-muted">
                            {rec.lateDeductionWaived
                              ? isId
                                ? "Bebas Telat"
                                : "Waived"
                              : "-"}
                          </span>
                        ) : rec.lateDeduction > 0 ? (
                          <span className="text-danger">-{formatIdr(rec.lateDeduction)}</span>
                        ) : (
                          <span className="text-muted">{formatIdr(0)}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {(rec.lateDeduction > 0 ||
                            (rec.lateMinutes > 0 && !rec.lateDeductionWaived)) &&
                            rec.status !== "REJECTED" && (
                              <button
                                type="button"
                                onClick={() => void quickWaiveLate(rec, true)}
                                className="h-7 px-2.5 rounded-[7px] bg-success hover:opacity-90 text-white text-[11.5px] font-semibold transition-opacity"
                              >
                                {isId ? "Hapus Potongan" : "Erase Deduction"}
                              </button>
                            )}
                          <Button size="sm" variant="secondary" onClick={() => openCorrect(rec)}>
                            {t.attendance.correctButton}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      ) : pendingApprovals.length === 0 ? (
        <Card>
          <EmptyState
            title={isId ? "Semua presensi sudah bersih" : "All attendance records are resolved"}
            description={
              isId
                ? "Tidak ada keterlambatan, pengecualian, atau absen pulang tertunda yang perlu disetujui."
                : "There are no pending late deductions, exceptions, or missing check-outs awaiting approval."
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {pendingApprovals.map((rec) => {
            const badge = getAttendanceStatusPresentation(rec, todayInOrgTz, locale);
            const hasExceptionOrCheckoutIssue =
              rec.status === "EXCEPTION" ||
              (rec.status === "CHECKED_IN" && !rec.checkOutTime && rec.shiftDate < todayInOrgTz) ||
              (Boolean(rec.isEarlyCheckOut) && !rec.earlyCheckOutApproved);
            const isLateReviewOnly =
              !hasExceptionOrCheckoutIssue && isAttendanceLatePendingReview(rec);

            return (
              <Card
                key={rec.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => openEmployeeProfile(rec)}
                    title={isId ? "Lihat profil & peta kehadiran" : "View attendance profile & heatmap"}
                    className={`w-10 h-10 rounded-full text-white text-[12px] font-bold flex items-center justify-center shrink-0 hover:opacity-90 transition-opacity ${avatarColor(
                      rec.employee.fullName
                    )}`}
                  >
                    {initialsOf(rec.employee.fullName)}
                  </button>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <EmployeeHoverName
                        name={rec.employee.fullName}
                        employeeCode={rec.employee.employeeId}
                        shiftLabel={cleanShiftName(rec.shift.name)}
                        recordsForEmployee={recordsByEmployee.get(rec.employeeId)}
                        todayDate={todayInOrgTz}
                        onClick={() => openEmployeeProfile(rec)}
                      />
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <span className="text-[11px] text-muted tabular-nums">
                        {rec.shiftDate} · {cleanShiftName(rec.shift.name)} ({rec.shift.startTime}) ·{" "}
                        {isId ? "Masuk" : "In"} {formatTime(rec.checkInTime, locale, orgTz)}
                      </span>
                    </div>
                    <p className="text-[12px] text-muted">
                      {getAttendanceNote(rec) ||
                        (isLateReviewOnly
                          ? isId
                            ? `Terlambat ${formatDurationMinutes(rec.lateMinutes, locale)} dari jadwal shift ${rec.shift.startTime}. Hapus potongan jika keterlambatan diizinkan.`
                            : `Late by ${formatDurationMinutes(rec.lateMinutes, locale)} after ${rec.shift.startTime} shift start. Erase deduction if excused.`
                          : isId
                          ? "Memerlukan verifikasi jam pulang atau pengecualian shift dari pemilik."
                          : "Requires Owner review for shift exception or missing check-out.")}
                    </p>
                    <div className="text-[12px] font-semibold text-accent tabular-nums">
                      {isLateReviewOnly && rec.lateDeduction > 0
                        ? `${isId ? "Potongan telat:" : "Late deduction:"} -${formatIdr(rec.lateDeduction)}`
                        : isLateReviewOnly
                        ? `${isId ? "Gaji shift:" : "Shift pay:"} ${formatIdr(rec.dailySalarySnapshot)} · ${
                            isId ? "Potongan dihitung saat pulang" : "Deduction applies at check-out"
                          }`
                        : `${isId ? "Dampak:" : "Impact:"} ${formatIdr(rec.dailySalarySnapshot)}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <Button size="sm" variant="ghost" onClick={() => openCorrect(rec)}>
                    {t.attendance.correctButton}
                  </Button>
                  {isLateReviewOnly ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void quickWaiveLate(rec, false)}
                      >
                        {isId ? "Pertahankan" : "Keep Penalty"}
                      </Button>
                      <button
                        type="button"
                        onClick={() => void quickWaiveLate(rec, true)}
                        className="h-8 px-3.5 rounded-[8px] bg-success hover:opacity-90 text-white text-[12px] font-semibold transition-opacity"
                      >
                        {isId ? "Hapus Potongan" : "Erase Deduction"}
                      </button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void quickResolve(rec, false)}
                      >
                        {isId ? "Tolak" : "Reject"}
                      </Button>
                      <button
                        type="button"
                        onClick={() => void quickResolve(rec, true)}
                        className="h-8 px-3.5 rounded-[8px] bg-success hover:opacity-90 text-white text-[12px] font-semibold transition-opacity"
                      >
                        {isId ? "Setujui" : "Approve"}
                      </button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Sheet
        open={Boolean(correcting)}
        onClose={() => setCorrecting(null)}
        title={t.attendance.correctTitle}
        subtitle={`${correcting?.employee.fullName ?? ""} · ${correcting?.shiftDate ?? ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCorrecting(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" form="correct-att-form" variant="primary" loading={submitting}>
              {t.app.save}
            </Button>
          </>
        }
      >
        <form id="correct-att-form" onSubmit={handleCorrect} className="space-y-3.5">
          {correcting && getAttendanceNote(correcting) && (
            <div className="rounded-[10px] border border-separator bg-surface-alt/70 px-3.5 py-2.5 flex items-start gap-2">
              <FileText className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-muted uppercase tracking-wide">
                  {isId ? "Catatan Sebelumnya" : "Previous Note"}
                </div>
                <div className="text-[12.5px] text-ink break-words">
                  {getAttendanceNote(correcting)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1">
                {isId ? `Jam Masuk (${tzLabelFor(orgTz)})` : `Check-In (${tzLabelFor(orgTz)})`}
              </label>
              <input
                type="time"
                className="hig-input tabular-nums"
                value={checkInTime}
                onChange={(e) => setCheckInTime(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1">
                {isId ? `Jam Pulang (${tzLabelFor(orgTz)})` : `Check-Out (${tzLabelFor(orgTz)})`}
              </label>
              <input
                type="time"
                className="hig-input tabular-nums"
                value={checkOutTime}
                onChange={(e) => setCheckOutTime(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium mb-1">{t.app.status}</label>
            <select
              className="hig-input"
              value={status}
              onChange={(e) => {
                const nextStatus = e.target.value as AttendanceStatus;
                setStatus(nextStatus);
                if (nextStatus === "COMPLETED") {
                  setWaiveLate(true);
                } else if (nextStatus === "LATE_COMPLETED") {
                  setWaiveLate(false);
                }
              }}
            >
              <option value="CHECKED_IN">{isId ? "Sedang Bekerja" : "Checked In"}</option>
              <option value="COMPLETED">
                {waiveLate
                  ? isId
                    ? "Izin · Bebas Potongan (Selesai)"
                    : "Excused · Waived (Completed)"
                  : isId
                    ? "Selesai · Dikoreksi"
                    : "Completed · Corrected"}
              </option>
              <option value="LATE_COMPLETED">{isId ? "Terlambat" : "Late Completed"}</option>
              <option value="EXCEPTION">{isId ? "Perlu Tinjauan" : "Exception"}</option>
              <option value="REJECTED">{isId ? "Ditolak" : "Rejected"}</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-separator bg-surface-alt/70 px-3.5 py-2.5">
            <div>
              <div className="text-[13px] font-semibold">
                {isId ? "Hapus Potongan Keterlambatan" : "Erase Late Deduction"}
              </div>
              <div className="text-[11.5px] text-muted">
                {waiveLate
                  ? isId
                    ? "Ditandai sebagai Izin · Bebas Potongan (Rp 0, gaji shift penuh)."
                    : "Marked as Excused · Waived (Rp 0 deduction, full shift pay)."
                  : correcting && correcting.lateDeduction > 0
                  ? isId
                    ? `Saat ini terpotong -${formatIdr(correcting.lateDeduction)}. Aktifkan untuk menghapus ke Rp 0.`
                    : `Currently deducted -${formatIdr(correcting.lateDeduction)}. Toggle on to wipe to Rp 0.`
                  : isId
                  ? "Jam masuk asli tetap tercatat, potongan telat menjadi Rp 0."
                  : "Keeps actual check-in time while erasing late deduction to Rp 0."}
              </div>
            </div>
            <ToggleSwitch
              checked={waiveLate}
              onChange={(next) => {
                setWaiveLate(next);
                if (next && status === "LATE_COMPLETED") {
                  setStatus("COMPLETED");
                } else if (!next && status === "COMPLETED" && correcting && correcting.lateMinutes > 0) {
                  setStatus("LATE_COMPLETED");
                }
              }}
            />
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[13px] font-medium">{t.attendance.earlyApproved}</span>
            <ToggleSwitch checked={earlyApproved} onChange={setEarlyApproved} />
          </div>
          <div className="space-y-2">
            <label className="block text-[12px] font-medium">
              {isId ? "Alasan Koreksi (Tercatat di Log)" : "Correction Reason (Logged)"}
            </label>
            <input
              className="hig-input"
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isId
                  ? "Contoh: Dinas luar / izin macet / lupa scan pulang"
                  : "e.g. Business trip abroad / excused traffic / forgot check-out"
              }
              required
            />
            <div className="flex flex-wrap gap-1.5">
              {quickReasons.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-separator bg-surface-alt hover:border-accent hover:text-accent transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </form>
      </Sheet>

      <EmployeeProfileSheet
        target={profileTarget}
        todayDate={todayInOrgTz}
        orgTz={orgTz}
        onClose={() => setProfileTarget(null)}
        onEditRecord={(rec) => openCorrect(rec)}
      />
    </div>
  );
}
