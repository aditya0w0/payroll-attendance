import { getTransport, type ITransport } from "@/core/transport";
import type { AccountStatus, EmployeeItem, EmploymentStatus, SalaryType } from "@/domain/models";

export interface EmployeePairingCode {
  id: string;
  code: string;
  formattedCode: string;
  qrPayload: string;
  purpose: "ONBOARDING" | "DEVICE_SWITCH";
  expiresAt: string;
}

export interface CreateEmployeeInput {
  fullName: string;
  employeeId?: string;
  username?: string;
  email?: string;
  initialPassword?: string;
  salaryType?: SalaryType;
  hourlyRate?: number | null;
  dailySalary: number;
  shiftId: string;
  branchId?: string | null;
  employmentStatus: EmploymentStatus;
  position?: string | null;
  bankAccount?: string | null;
}

export interface UpdateEmployeeInput {
  fullName?: string;
  position?: string | null;
  bankAccount?: string | null;
  salaryType?: SalaryType;
  hourlyRate?: number | null;
  dailySalary?: number;
  shiftId?: string;
  branchId?: string | null;
  employmentStatus?: EmploymentStatus;
  status?: AccountStatus;
  reason?: string;
}

export class EmployeeService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async list(): Promise<EmployeeItem[]> {
    const res = await this.transport.request<{ employees: EmployeeItem[] }>({
      method: "GET",
      path: "/api/owner/employees",
    });
    return res.employees;
  }

  create(input: CreateEmployeeInput): Promise<{ employee: EmployeeItem; pairingCode?: EmployeePairingCode }> {
    return this.transport.request<{ employee: EmployeeItem; pairingCode?: EmployeePairingCode }>({
      method: "POST",
      path: "/api/owner/employees",
      body: input,
    });
  }

  issuePairingCode(
    id: string,
    purpose?: "ONBOARDING" | "DEVICE_SWITCH"
  ): Promise<{
    employee: { id: string; fullName: string; employeeId: string; position?: string | null };
    pairingCode: EmployeePairingCode;
  }> {
    return this.transport.request({
      method: "POST",
      path: `/api/owner/employees/${encodeURIComponent(id)}/pairing-code`,
      body: purpose ? { purpose } : {},
    });
  }

  update(id: string, input: UpdateEmployeeInput): Promise<{ employee: EmployeeItem }> {
    return this.transport.request<{ employee: EmployeeItem }>({
      method: "PATCH",
      path: `/api/owner/employees/${encodeURIComponent(id)}`,
      body: input,
    });
  }

  remove(id: string, reason?: string): Promise<{ success: boolean; message: string }> {
    return this.transport.request<{ success: boolean; message: string }>({
      method: "DELETE",
      path: `/api/owner/employees/${encodeURIComponent(id)}`,
      body: reason ? { reason } : {},
    });
  }
}

export const employeeService = new EmployeeService();
