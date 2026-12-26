import React, { useCallback, useEffect, useState } from "react";
import { Users, CheckCircle2, Clock, Percent, Wallet } from "lucide-react";
import type { AttendanceAnalyticsResponse } from "@/domain/models";
import { dashboardService, organizationService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { cleanShiftName, formatDurationMinutes, formatIdr, formatShortDate, formatTime } from "@/i18n";
import { getTodayDateStrInTz } from "@/lib/attendanceHeatmap";
import {
  EmployeeProfileSheet,
  type EmployeeProfileTarget,
} from "@/components/EmployeeProfileSheet";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/hig/Badge";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";

function formatRosterStatus(
  status: "ON_TIME" | "LATE" | "ABSENT" | "CHECKED_IN" | "EXCEPTION",
  isId: boolean
): string {
  if (status === "ON_TIME") return isId ? "Tepat Waktu" : "On Time";
  if (status === "LATE") return isId ? "Terlambat" : "Late";
  if (status === "CHECKED_IN") return isId ? "Sedang Bekerja" : "Checked In";
  if (status === "EXCEPTION") return isId ? "Perlu Tinjauan" : "Exception";
  return isId ? "Belum Hadir" : "Absent";
}

export function DashboardView({
  refreshSignal,
  isActive = true,
}: {
  refreshSignal: number;
  isActive?: boolean;
}) {
  const { t, locale } = usePreferences();
  const isId = locale === "id";
  const [range, setRange] = useState<"7d" | "30d">("7d");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [data, setData] = useState<AttendanceAnalyticsResponse | null>(null);
  const [orgTz, setOrgTz] = useState("Asia/Jakarta");
  const [profileTarget, setProfileTarget] = useState<EmployeeProfileTarget | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const [res, orgInfo] = await Promise.all([
        dashboardService.getAnalytics(range),
        silent ? Promise.resolve(null) : organizationService.get().catch(() => null),
      ]);
      setData(res);
      if (orgInfo?.timezone) setOrgTz(orgInfo.timezone);
    } catch (err) {
      if (!silent) setError(DomainError.fromUnknown(err).message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [range]);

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

  const summary = data?.summary;
  const series = data?.dailySeries ?? [];
  const roster = data?.todayRoster ?? [];
  const activeIdx = hoveredIdx ?? selectedIdx;

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <KpiCard
          label={t.dashboard.activeEmployees}
          value={loading ? "-" : String(summary?.totalActiveEmployees ?? 0)}
          icon={<Users className="w-4 h-4 text-accent" />}
        />
        <KpiCard
          label={t.dashboard.presentToday}
          value={loading ? "-" : String(summary?.presentToday ?? 0)}
          icon={<CheckCircle2 className="w-4 h-4 text-success" />}
        />
        <KpiCard
          label={t.dashboard.lateToday}
          value={loading ? "-" : String(summary?.lateToday ?? 0)}
          icon={<Clock className="w-4 h-4 text-warning" />}
        />
        <KpiCard
          label={t.dashboard.attendanceRate}
          value={loading ? "-" : `${Math.round(summary?.averageAttendanceRate ?? 0)}%`}
          icon={<Percent className="w-4 h-4 text-accent" />}
        />
        <KpiCard
          label={t.dashboard.totalDeductions}
          value={loading ? "-" : formatIdr(summary?.totalDeductionsInRange ?? 0)}
          icon={<Wallet className="w-4 h-4 text-danger" />}
        />
      </div>

      {/* Attendance Trend Bar Chart */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight">{t.dashboard.trendTitle}</h2>
            {activeIdx !== null && series[activeIdx] ? (
              <p className="text-[12px] text-muted tabular-nums mt-0.5">
                <span className="font-medium text-ink">
                  {formatShortDate(series[activeIdx].date, locale, false) || series[activeIdx].label}
                </span>
                {" · "}
                {Math.round(series[activeIdx].attendanceRate)}%
                {" · "}
                {series[activeIdx].presentCount} {isId ? "hadir" : "present"}
                {series[activeIdx].lateCount > 0
                  ? `, ${series[activeIdx].lateCount} ${isId ? "telat" : "late"}`
                  : ""}
              </p>
            ) : (
              <p className="text-[12px] text-muted tabular-nums mt-0.5">
                {range === "7d"
                  ? isId
                    ? "7 hari terakhir · Klik batang untuk detail harian"
                    : "Last 7 days · Click a bar to pin daily breakdown"
                  : isId
                  ? "30 hari terakhir · Klik batang untuk detail harian"
                  : "Last 30 days · Click a bar to pin daily breakdown"}
              </p>
            )}
          </div>
          <SegmentedControl
            size="sm"
            value={range}
            onChange={(next) => {
              setHoveredIdx(null);
              setSelectedIdx(null);
              setRange(next);
            }}
            options={[
              { value: "7d", label: t.dashboard.range7d },
              { value: "30d", label: t.dashboard.range30d },
            ]}
          />
        </div>
        {loading && series.length === 0 ? (
          <div role="status" className="py-12 text-center text-[13px] text-muted">
            {isId ? "Memuat tren kehadiran..." : "Loading attendance trend..."}
          </div>
        ) : series.length === 0 ? (
          <EmptyState
            title={t.app.noData}
            description={
              isId
                ? "Belum ada catatan kehadiran pada periode ini. Data akan muncul setelah karyawan memindai QR."
                : "No attendance recorded in this period yet. Data will appear after employees scan QR."
            }
          />
        ) : (
          <div className="relative pt-2">
            {/* Subtle Y-axis reference lines (100%, 50%, 0%) */}
            <div className="pointer-events-none absolute inset-x-0 top-2 bottom-7 flex flex-col justify-between">
              {[100, 50, 0].map((mark) => (
                <div key={mark} className="flex items-center gap-2">
                  <span className="w-8 text-right text-[10px] text-subtle tabular-nums shrink-0">
                    {mark}%
                  </span>
                  <div className="flex-1 border-t border-dashed border-separator" />
                </div>
              ))}
            </div>

            <div className="pl-10 h-52 xl:h-60 flex items-end gap-1.5 sm:gap-2.5">
              {series.map((pt, idx) => {
                const rate = Math.max(0, Math.min(100, Math.round(pt.attendanceRate)));
                const hasData = pt.presentCount > 0 || rate > 0;
                const barHeightPct = hasData ? Math.max(10, rate) : 0;
                const isHovered = activeIdx === idx;
                const isPinned = selectedIdx === idx;
                const showTickLabel =
                  series.length <= 10 ||
                  idx === 0 ||
                  idx === series.length - 1 ||
                  idx % 5 === 0;

                const barLabel = formatShortDate(pt.date, locale, false) || pt.label;
                return (
                  <button
                    key={pt.date || idx}
                    type="button"
                    aria-pressed={isPinned}
                    onClick={() => setSelectedIdx((cur) => (cur === idx ? null : idx))}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                    onFocus={() => setHoveredIdx(idx)}
                    onBlur={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                    aria-label={`${barLabel}: ${rate}% (${pt.presentCount} ${isId ? "hadir" : "present"})`}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-2 min-w-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent group"
                  >
                    <div className="relative w-full flex-1 flex flex-col items-center justify-end">
                      {hasData && (series.length <= 10 || isHovered) && (
                        <span className="mb-1 text-[10.5px] font-semibold text-ink tabular-nums">
                          {pt.presentCount}
                        </span>
                      )}
                      {hasData ? (
                        <div
                          style={{ height: `${barHeightPct}%` }}
                          className={`w-full ${
                            series.length > 14 ? "max-w-[16px]" : "max-w-[36px]"
                          } rounded-t-[6px] transition-all duration-150 ${
                            isHovered ? "bg-accent-hover shadow-sm" : "bg-accent"
                          }`}
                        />
                      ) : (
                        <div
                          className={`w-full ${
                            series.length > 14 ? "max-w-[16px]" : "max-w-[36px]"
                          } h-[3px] rounded-full transition-colors ${
                            isHovered ? "bg-muted" : "bg-pill"
                          }`}
                        />
                      )}
                    </div>
                    <span
                      className={`h-4 text-[10px] tabular-nums truncate max-w-full transition-colors ${
                        isHovered
                          ? "text-ink font-semibold"
                          : showTickLabel
                          ? "text-subtle"
                          : "text-transparent"
                      }`}
                    >
                      {barLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {/* Today's Roster */}
      <Card padding="none">
        <div className="px-5 py-3.5 border-b border-separator flex items-center justify-between">
          <h2 className="text-[14px] font-semibold tracking-tight">{t.dashboard.rosterTitle}</h2>
          <span className="text-[12px] text-muted tabular-nums">
            {roster.length}
          </span>
        </div>
        {loading && roster.length === 0 ? (
          <div role="status" className="py-12 text-center text-[13px] text-muted">
            {isId ? "Memuat daftar kehadiran hari ini..." : "Loading today's attendance roster..."}
          </div>
        ) : roster.length === 0 ? (
          <EmptyState
            title={t.dashboard.emptyRoster}
            description={
              isId
                ? "Tambahkan karyawan di menu Karyawan lalu tampilkan QR Kiosk agar mereka mulai presensi."
                : "Add employees in Workforce and open the QR Kiosk so staff can check in."
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.dashboard.employee}</TableHead>
                <TableHead>{t.dashboard.shift}</TableHead>
                <TableHead>{t.app.status}</TableHead>
                <TableHead>{t.dashboard.checkIn}</TableHead>
                <TableHead>{t.dashboard.checkOut}</TableHead>
                <TableHead className="text-right">{t.dashboard.lateMin}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roster.map((row) => {
                const tone =
                  row.status === "ON_TIME"
                    ? "green"
                    : row.status === "LATE"
                    ? "orange"
                    : row.status === "CHECKED_IN"
                    ? "blue"
                    : row.status === "EXCEPTION"
                    ? "red"
                    : "neutral";
                return (
                  <TableRow key={row.employeeId}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() =>
                          setProfileTarget({
                            employeeId: row.employeeId,
                            fullName: row.fullName,
                            employeeCode: row.code,
                            shiftName: row.shiftName,
                          })
                        }
                        className="text-left font-medium text-ink hover:text-accent hover:underline decoration-accent/50 underline-offset-2 transition-colors"
                      >
                        {row.fullName}
                      </button>
                      <div className="text-[11px] text-muted tabular-nums">{row.code}</div>
                    </TableCell>
                    <TableCell className="text-muted">{cleanShiftName(row.shiftName)}</TableCell>
                    <TableCell>
                      <Badge tone={tone}>{formatRosterStatus(row.status, isId)}</Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatTime(row.checkInTime, locale, orgTz)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatTime(row.checkOutTime, locale, orgTz)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.lateMinutes > 0 ? formatDurationMinutes(row.lateMinutes, locale) : "-"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <EmployeeProfileSheet
        target={profileTarget}
        todayDate={getTodayDateStrInTz(orgTz)}
        orgTz={orgTz}
        onClose={() => setProfileTarget(null)}
      />
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
}) {
  return (
    <Card padding="sm" className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-muted truncate">
          {label}
        </span>
        {icon}
      </div>
      <div className="text-[20px] font-semibold tracking-tight tabular-nums truncate">
        {value}
      </div>
    </Card>
  );
}
