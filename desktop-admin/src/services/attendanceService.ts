import { getTransport, type ITransport } from "@/core/transport";
import type { AttendanceRecordItem, AttendanceStatus } from "@/domain/models";

export interface AttendanceFilter {
  shiftDate?: string;
  fromDate?: string;
  status?: AttendanceStatus | "";
  employeeId?: string;
  limit?: number;
}

export interface AttendanceCorrectionInput {
  recordId: string;
  checkInTime?: string;
  checkOutTime?: string;
  status?: AttendanceStatus;
  earlyCheckOutApproved?: boolean;
  waiveLateDeduction?: boolean;
  lateReviewDismissed?: boolean;
  correctionReason: string;
}

export class AttendanceService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async list(filter: AttendanceFilter = {}): Promise<AttendanceRecordItem[]> {
    const params = new URLSearchParams();
    if (filter.shiftDate) params.set("shiftDate", filter.shiftDate);
    if (filter.fromDate) params.set("fromDate", filter.fromDate);
    if (filter.status) params.set("status", filter.status);
    if (filter.employeeId) params.set("employeeId", filter.employeeId);
    if (filter.limit !== undefined) params.set("limit", String(filter.limit));
    const qs = params.toString();
    const res = await this.transport.request<{ records: AttendanceRecordItem[] }>({
      method: "GET",
      path: `/api/owner/attendance${qs ? `?${qs}` : ""}`,
    });
    return res.records;
  }

  correct(input: AttendanceCorrectionInput): Promise<{ record: AttendanceRecordItem }> {
    return this.transport.request({
      method: "PATCH",
      path: "/api/owner/attendance",
      body: input,
    });
  }
}

export const attendanceService = new AttendanceService();
