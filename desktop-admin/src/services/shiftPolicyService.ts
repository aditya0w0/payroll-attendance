import { getTransport, type ITransport } from "@/core/transport";
import type {
  DeductionMode,
  DeductionPolicyItem,
  HourlyRounding,
  ShiftItem,
} from "@/domain/models";

export interface ShiftPayload {
  id?: string;
  name: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  gracePeriodMinutes: number;
  earlyCheckInMinutes?: number;
  applicableDays: string;
  deductionPolicyId: string;
}

export interface PolicyPayload {
  id?: string;
  name: string;
  mode: DeductionMode;
  rate: number;
  hourlyRounding: HourlyRounding;
  gracePeriodMinutes: number;
  maxDeductionPercent: number;
  enableEarlyCheckOutDeduction?: boolean;
}

export class ShiftPolicyService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async listShifts(): Promise<ShiftItem[]> {
    const res = await this.transport.request<{ shifts: ShiftItem[] }>({
      method: "GET",
      path: "/api/owner/shifts",
    });
    return res.shifts;
  }

  createShift(payload: ShiftPayload): Promise<{ shift: ShiftItem }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/shifts",
      body: payload,
    });
  }

  updateShift(payload: ShiftPayload & { id: string }): Promise<{ shift: ShiftItem }> {
    return this.transport.request({
      method: "PUT",
      path: "/api/owner/shifts",
      body: payload,
    });
  }

  deleteShift(id: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "DELETE",
      path: `/api/owner/shifts?id=${encodeURIComponent(id)}`,
    });
  }

  async listPolicies(): Promise<DeductionPolicyItem[]> {
    const res = await this.transport.request<{ policies: DeductionPolicyItem[] }>({
      method: "GET",
      path: "/api/owner/policies",
    });
    return res.policies;
  }

  createPolicy(payload: PolicyPayload): Promise<{ policy: DeductionPolicyItem }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/policies",
      body: payload,
    });
  }

  updatePolicy(payload: PolicyPayload & { id: string }): Promise<{ policy: DeductionPolicyItem }> {
    return this.transport.request({
      method: "PUT",
      path: "/api/owner/policies",
      body: payload,
    });
  }

  deletePolicy(id: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "DELETE",
      path: `/api/owner/policies?id=${encodeURIComponent(id)}`,
    });
  }
}

export const shiftPolicyService = new ShiftPolicyService();
