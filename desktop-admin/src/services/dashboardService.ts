import { getTransport, type ITransport } from "@/core/transport";
import type { AttendanceAnalyticsResponse } from "@/domain/models";

export class DashboardService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async getAnalytics(range: "7d" | "30d" = "7d"): Promise<AttendanceAnalyticsResponse> {
    const query = new URLSearchParams({ range });
    const raw = await this.transport.request<Record<string, any>>({
      method: "GET",
      path: `/api/owner/analytics/attendance?${query.toString()}`,
    });

    // Already normalized (e.g. unit test mocks)
    if (raw && raw.summary && Array.isArray(raw.dailySeries)) {
      return raw as AttendanceAnalyticsResponse;
    }

    // Normalize authoritative backend contract: { kpi, dailyTrends, employeeRoster }
    const kpi = raw?.kpi ?? {};
    const dailyTrends: Array<Record<string, any>> = Array.isArray(raw?.dailyTrends)
      ? raw.dailyTrends
      : [];
    const rosterList: Array<Record<string, any>> = Array.isArray(raw?.employeeRoster)
      ? raw.employeeRoster
      : [];
    const todayStr: string =
      raw?.endDate ||
      dailyTrends[dailyTrends.length - 1]?.rawDate ||
      dailyTrends[dailyTrends.length - 1]?.date ||
      "";
    const todayTrend =
      dailyTrends.find((d) => d.rawDate === todayStr || d.date === todayStr) ||
      dailyTrends[dailyTrends.length - 1];

    const dailySeries = dailyTrends.map((d) => {
      const present = Number(d.hadir ?? 0) + Number(d.terlambat ?? 0);
      const scheduled = Number(d.scheduled ?? 0);
      const denom = scheduled > 0 ? scheduled : present > 0 ? Math.max(present, rosterList.length || 1) : 0;
      const rate = denom > 0 ? Math.min(100, (present / denom) * 100) : 0;
      return {
        date: String(d.rawDate ?? d.date ?? ""),
        label: String(d.label ?? d.date ?? ""),
        presentCount: present,
        onTimeCount: Number(d.hadir ?? 0),
        lateCount: Number(d.terlambat ?? 0),
        absentCount: Number(d.alpa ?? 0),
        attendanceRate: Number.isFinite(rate) ? Math.round(rate * 10) / 10 : 0,
        totalLateMinutes: Number(d.lateMinutes ?? 0),
        totalDeductions: Number(d.deductions ?? 0),
        totalNetEarnings: Number(d.wages ?? 0),
      };
    });

    const todayRoster = rosterList.map((emp) => {
      const todayRec = Array.isArray(emp.records)
        ? emp.records.find((r: Record<string, any>) => r.shiftDate === todayStr) || emp.records[0]
        : null;
      let status: "ON_TIME" | "LATE" | "ABSENT" | "CHECKED_IN" = "ABSENT";
      if (todayRec) {
        if (todayRec.status === "CHECKED_IN") status = "CHECKED_IN";
        else if (Number(todayRec.lateMinutes ?? 0) > 0 || todayRec.status === "LATE_COMPLETED") status = "LATE";
        else status = "ON_TIME";
      }
      return {
        employeeId: String(emp.employeeId ?? emp.id ?? ""),
        code: String(emp.employeeCode ?? emp.code ?? ""),
        fullName: String(emp.name ?? emp.fullName ?? ""),
        shiftName: String(emp.shiftName ?? "-"),
        status,
        checkInTime: todayRec?.checkInTime ?? null,
        checkOutTime: todayRec?.checkOutTime ?? null,
        lateMinutes: Number(todayRec?.lateMinutes ?? emp.totalLateMinutes ?? 0),
        lateDeduction: Number(todayRec?.lateDeduction ?? 0),
      };
    });

    const onTimeToday = Number(todayTrend?.hadir ?? kpi.totalPresentOnTime ?? 0);
    const lateToday = Number(todayTrend?.terlambat ?? kpi.totalPresentLate ?? 0);
    const absentToday = Number(todayTrend?.alpa ?? kpi.totalAbsent ?? 0);

    return {
      success: Boolean(raw?.success ?? true),
      range: String(raw?.range ?? range),
      summary: {
        totalActiveEmployees: rosterList.length,
        presentToday: onTimeToday + lateToday,
        onTimeToday,
        lateToday,
        absentToday,
        averageAttendanceRate: Number(kpi.attendanceRatePercentage ?? 0),
        totalLateMinutesInRange: Number(kpi.totalLateMinutes ?? 0),
        totalDeductionsInRange: Number(kpi.totalLateDeductions ?? 0),
      },
      dailySeries,
      todayRoster,
    };
  }
}

export const dashboardService = new DashboardService();
