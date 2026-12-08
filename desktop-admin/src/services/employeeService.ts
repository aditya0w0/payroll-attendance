import { getTransport, type ITransport } from "@/core/transport";
import type { AccountStatus, EmployeeItem, EmploymentStatus } from "@/domain/models";

export interface CreateEmployeeInput {
  fullName: string;
  employeeId: string;
  username: string;
  email: string;
  initialPassword: string;
  dailySalary: number;
  shiftId: string;
  employmentStatus: EmploymentStatus;
  position?: string | null;
  bankAccount?: string | null;
}

export interface UpdateEmployeeInput {
  fullName?: string;
  position?: string | null;
  bankAccount?: string | null;
  dailySalary?: number;
  shiftId?: string;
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

  create(input: CreateEmployeeInput): Promise<{ employee: EmployeeItem }> {
    return this.transport.request<{ employee: EmployeeItem }>({
      method: "POST",
      path: "/api/owner/employees",
      body: input,
    });
  }

  update(id: string, input: UpdateEmployeeInput): Promise<{ employee: EmployeeItem }> {
    return this.transport.request<{ employee: EmployeeItem }>({
      method: "PATCH",
      path: `/api/owner/employees/${encodeURIComponent(id)}`,
      body: input,
    });
  }
}

export const employeeService = new EmployeeService();
