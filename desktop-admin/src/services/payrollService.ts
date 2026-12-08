import { getTransport, type ITransport } from "@/core/transport";
import type { PayrollAdjustmentItem, PayrollResponse } from "@/domain/models";

export interface AddPayrollAdjustmentInput {
  year: number;
  month: number;
  employeeId: string;
  amount: number;
  reason: string;
}

export class PayrollService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  getPeriod(year: number, month: number): Promise<PayrollResponse> {
    const qs = new URLSearchParams({ year: String(year), month: String(month) });
    return this.transport.request<PayrollResponse>({
      method: "GET",
      path: `/api/owner/payroll?${qs.toString()}`,
    });
  }

  finalizePeriod(year: number, month: number): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/payroll",
      body: { year, month },
    });
  }

  addAdjustment(
    input: AddPayrollAdjustmentInput
  ): Promise<{ success: boolean; adjustment: PayrollAdjustmentItem }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/payroll/adjustments",
      body: input,
    });
  }

  removeAdjustment(id: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "DELETE",
      path: `/api/owner/payroll/adjustments?id=${encodeURIComponent(id)}`,
    });
  }
}

export const payrollService = new PayrollService();
