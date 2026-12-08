import { getTransport, type ITransport } from "@/core/transport";
import type { AttendanceAnalyticsResponse } from "@/domain/models";

export class DashboardService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  getAnalytics(range: "7d" | "30d" = "7d"): Promise<AttendanceAnalyticsResponse> {
    const query = new URLSearchParams({ range });
    return this.transport.request<AttendanceAnalyticsResponse>({
      method: "GET",
      path: `/api/owner/analytics/attendance?${query.toString()}`,
    });
  }
}

export const dashboardService = new DashboardService();
