import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  isAttendancePendingApproval,
  isAttendanceRejected,
  type AttendanceRecordItem,
  type AttendanceStatus,
} from "@/domain/models";
import { attendanceService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { cleanShiftName, formatDurationMinutes, formatIdr, formatShortDate, formatTime } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge, type BadgeTone } from "@/components/hig/Badge";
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

function getTodayJakartaDateStr(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function isoToJakartaHHMM(iso: string | null | undefined): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function jakartaDateTimeToIso(shiftDate: string, hhmm: string): string | undefined {
  const clean = hhmm.trim();
  if (!clean) return undefined;
  if (/^\d{2}:\d{2}$/.test(clean) && /^\d{4}-\d{2}-\d{2}$/.test(shiftDate)) {
    return `${shiftDate}T${clean}:00+07:00`;
  }
  return clean;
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
  const [records, setRecords] = useState<AttendanceRecordItem[]>([]);
  const [shiftDate, setShiftDate] = useState("");
  const [statusFilter, setStatusFilter] = useState<AttendanceStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [correcting, setCorrecting] = useState<AttendanceRecordItem | null>(null);
  const [checkInTime, setCheckInTime] = useState("");
  const [checkOutTime, setCheckOutTime] = useState("");
  const [status, setStatus] = useState<AttendanceStatus>("COMPLETED");
  const [earlyApproved, setEarlyApproved] = useState(false);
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
      const list = await attendanceService.list({
        shiftDate: shiftDate || undefined,
        status: statusFilter || undefined,
      });
      if (reqId !== loadSeqRef.current) return;
      setRecords(list);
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

  const todayJakarta = getTodayJakartaDateStr();

  const pendingApprovals = useMemo(
    () => records.filter((r) => isAttendancePendingApproval(r, todayJakarta)),
    [records, todayJakarta]
  );

  const openCorrect = (
    rec: AttendanceRecordItem,
    overrides?: { status?: AttendanceStatus; checkOutTime?: string; earlyApproved?: boolean }
  ) => {
    setCorrecting(rec);
    setCheckInTime(isoToJakartaHHMM(rec.checkInTime));
    setCheckOutTime(overrides?.checkOutTime ?? isoToJakartaHHMM(rec.checkOutTime));
    setStatus(overrides?.status ?? rec.status);
    setEarlyApproved(overrides?.earlyApproved ?? Boolean(rec.earlyCheckOutApproved));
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
      const outDate =
        checkInTime && checkOutTime && checkOutTime < checkInTime
          ? addCalendarDay(correcting.shiftDate)
          : correcting.shiftDate;
      await attendanceService.correct({
        recordId: correcting.id,
        checkInTime: jakartaDateTimeToIso(correcting.shiftDate, checkInTime),
        checkOutTime: jakartaDateTimeToIso(outDate, checkOutTime),
        status,
        earlyCheckOutApproved: earlyApproved,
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

  const quickResolve = async (rec: AttendanceRecordItem, approve: boolean) => {
    if (approve && !rec.checkOutTime) {
      openCorrect(rec, {
        status: rec.lateMinutes > 0 ? "LATE_COMPLETED" : "COMPLETED",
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
        status: approve ? (rec.lateMinutes > 0 ? "LATE_COMPLETED" : "COMPLETED") : "REJECTED",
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

  const getStatusPresentation = (rec: AttendanceRecordItem): { label: string; tone: BadgeTone } => {
    if (rec.status === "COMPLETED") {
      return { label: isId ? "Tepat Waktu" : "On Time", tone: "green" };
    }
    if (rec.status === "LATE_COMPLETED") {
      return {
        label: `${isId ? "Telat" : "Late"} ${formatDurationMinutes(rec.lateMinutes, locale)}`,
        tone: "orange",
      };
    }
    if (rec.status === "CHECKED_IN" && !rec.checkOutTime) {
      if (rec.shiftDate < todayJakarta) {
        return { label: isId ? "Belum Scan Pulang" : "Missing Check-Out", tone: "orange" };
      }
      return { label: isId ? "Sedang Bekerja" : "Working", tone: "blue" };
    }
    if (isAttendanceRejected(rec)) {
      return { label: isId ? "Ditolak" : "Rejected", tone: "red" };
    }
    return { label: isId ? "Perlu Tinjauan" : "Exception", tone: "red" };
  };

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
              <option value="COMPLETED">{isId ? "Tepat Waktu" : "Completed"}</option>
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
                  <TableHead>{isId ? "Potongan" : "Deduction"}</TableHead>
                  <TableHead className="text-right">{t.app.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((rec) => {
                  const badge = getStatusPresentation(rec);
                  return (
                    <TableRow key={rec.id}>
                      <TableCell>
                        <div className="font-semibold">{rec.employee.fullName}</div>
                        <div className="text-[11px] text-muted tabular-nums">
                          {cleanShiftName(rec.shift.name)} · {formatShortDate(rec.shiftDate, locale)}
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums font-medium">
                        {formatTime(rec.checkInTime, locale)}
                      </TableCell>
                      <TableCell className="tabular-nums font-medium">
                        {rec.checkOutTime ? (
                          formatTime(rec.checkOutTime, locale)
                        ) : rec.shiftDate < todayJakarta ? (
                          <span className="text-danger">-</span>
                        ) : (
                          <span className="text-muted">-</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </TableCell>
                      <TableCell className="tabular-nums font-semibold">
                        {rec.status === "CHECKED_IN" ? (
                          <span className="text-muted">-</span>
                        ) : rec.lateDeduction > 0 ? (
                          <span className="text-danger">-{formatIdr(rec.lateDeduction)}</span>
                        ) : (
                          <span className="text-muted">{formatIdr(0)}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => openCorrect(rec)}>
                          {t.attendance.correctButton}
                        </Button>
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
                ? "Tidak ada pengecualian atau absen pulang tertunda yang perlu disetujui."
                : "There are no pending exceptions or missing check-outs awaiting approval."
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {pendingApprovals.map((rec) => {
            const badge = getStatusPresentation(rec);
            return (
              <Card
                key={rec.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-full text-white text-[12px] font-bold flex items-center justify-center shrink-0 ${avatarColor(
                      rec.employee.fullName
                    )}`}
                  >
                    {initialsOf(rec.employee.fullName)}
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[14px] font-semibold">{rec.employee.fullName}</span>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <span className="text-[11px] text-muted tabular-nums">
                        {rec.shiftDate} · {formatTime(rec.checkInTime, locale)}
                      </span>
                    </div>
                    <p className="text-[12px] text-muted">
                      {rec.manualCorrectionNote ||
                        (isId
                          ? "Memerlukan verifikasi jam pulang atau pengecualian shift dari pemilik."
                          : "Requires Owner review for shift exception or missing check-out.")}
                    </p>
                    <div className="text-[12px] font-semibold text-accent tabular-nums">
                      {isId ? "Dampak:" : "Impact:"} {formatIdr(rec.dailySalarySnapshot)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1">
                {isId ? "Jam Masuk (WIB)" : "Check-In (WIB)"}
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
                {isId ? "Jam Pulang (WIB)" : "Check-Out (WIB)"}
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
              onChange={(e) => setStatus(e.target.value as AttendanceStatus)}
            >
              <option value="CHECKED_IN">{isId ? "Sedang Bekerja" : "Checked In"}</option>
              <option value="COMPLETED">{isId ? "Tepat Waktu" : "Completed"}</option>
              <option value="LATE_COMPLETED">{isId ? "Terlambat" : "Late Completed"}</option>
              <option value="EXCEPTION">{isId ? "Perlu Tinjauan" : "Exception"}</option>
              <option value="REJECTED">{isId ? "Ditolak" : "Rejected"}</option>
            </select>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[13px] font-medium">{t.attendance.earlyApproved}</span>
            <ToggleSwitch checked={earlyApproved} onChange={setEarlyApproved} />
          </div>
          <div>
            <label className="block text-[12px] font-medium mb-1">
              {isId ? "Alasan Koreksi" : "Correction Reason"}
            </label>
            <input
              className="hig-input"
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={isId ? "Contoh: Lupa scan pulang saat tutup toko" : "e.g. Forgot to scan out at closing"}
              required
            />
          </div>
        </form>
      </Sheet>
    </div>
  );
}
