import React, { useCallback, useEffect, useState } from "react";
import { Users, CheckCircle2, Clock, Percent, Wallet } from "lucide-react";
import type { AttendanceAnalyticsResponse } from "@/domain/models";
import { dashboardService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { formatIdr, formatTime } from "@/i18n";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/hig/Badge";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";

function formatRosterStatus(
  status: "ON_TIME" | "LATE" | "ABSENT" | "CHECKED_IN",
  isId: boolean
): string {
  if (status === "ON_TIME") return isId ? "Tepat Waktu" : "On Time";
  if (status === "LATE") return isId ? "Terlambat" : "Late";
  if (status === "CHECKED_IN") return isId ? "Sedang Bekerja" : "Checked In";
  return isId ? "Belum Hadir" : "Absent";
}

export function DashboardView({ refreshSignal }: { refreshSignal: number }) {
  const { t, locale } = usePreferences();
  const isId = locale === "id";
  const [range, setRange] = useState<"7d" | "30d">("7d");
  const [data, setData] = useState<AttendanceAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await dashboardService.getAnalytics(range);
      setData(res);
    } catch (err) {
      if (!silent) setError(DomainError.fromUnknown(err).message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  // Live silent refresh every 15s and on window focus so new check-ins appear without switching tabs
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void load({ silent: true });
    }, 15000);
    const onFocus = () => void load({ silent: true });
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const summary = data?.summary;
  const series = data?.dailySeries ?? [];
  const roster = data?.todayRoster ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div className="text-[12px] text-muted">
          {t.dashboard.title}
        </div>
        <SegmentedControl
          size="sm"
          value={range}
          onChange={setRange}
          options={[
            { value: "7d", label: t.dashboard.range7d },
            { value: "30d", label: t.dashboard.range30d },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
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
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-[14px] font-semibold tracking-tight">{t.dashboard.trendTitle}</h2>
          <span className="text-[11px] text-muted tabular-nums">
            {series.length} {range === "7d" ? t.dashboard.range7d : t.dashboard.range30d}
          </span>
        </div>
        {series.length === 0 ? (
          <EmptyState title={t.app.noData} />
        ) : (
          <div className="h-52 xl:h-64 flex items-end gap-2 pt-4">
            {series.map((pt) => {
              const heightPct = Math.max(4, Math.min(100, Math.round(pt.attendanceRate)));
              return (
                <div
                  key={pt.date}
                  className="flex-1 flex flex-col items-center gap-1.5 group min-w-0"
                  title={`${pt.label}: ${Math.round(pt.attendanceRate)}% (${pt.presentCount} present, ${pt.lateCount} late)`}
                >
                  <div className="w-full h-40 xl:h-52 flex items-end justify-center">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className="w-full max-w-[32px] rounded-t-md bg-accent/85 group-hover:bg-accent transition-all"
                    />
                  </div>
                  <span className="text-[10px] text-subtle truncate max-w-full tabular-nums">
                    {pt.label}
                  </span>
                </div>
              );
            })}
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
        {roster.length === 0 ? (
          <EmptyState title={t.dashboard.emptyRoster} />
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
                    : "neutral";
                return (
                  <TableRow key={row.employeeId}>
                    <TableCell>
                      <div className="font-medium">{row.fullName}</div>
                      <div className="text-[11px] text-muted tabular-nums">{row.code}</div>
                    </TableCell>
                    <TableCell className="text-muted">{row.shiftName}</TableCell>
                    <TableCell>
                      <Badge tone={tone}>{formatRosterStatus(row.status, isId)}</Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatTime(row.checkInTime, locale)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatTime(row.checkOutTime, locale)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.lateMinutes > 0 ? `${row.lateMinutes}m` : "-"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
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
