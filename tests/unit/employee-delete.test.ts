import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockGetCurrentUser, mockRecordAuditLog, mockTx, mockPrisma } = vi.hoisted(() => {
  const tx = {
    session: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    deviceRegistration: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    deviceUnlockRequest: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    employeeLoginCode: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    webAuthnChallenge: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    payrollAdjustment: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    employeeProfile: { delete: vi.fn().mockResolvedValue({ id: "emp_1" }) },
    auditLog: { count: vi.fn().mockResolvedValue(0) },
    user: {
      delete: vi.fn().mockResolvedValue({ id: "user_emp_1" }),
      update: vi.fn().mockResolvedValue({ id: "user_emp_1" }),
    },
  };

  return {
    mockGetCurrentUser: vi.fn(),
    mockRecordAuditLog: vi.fn().mockResolvedValue(undefined),
    mockTx: tx,
    mockPrisma: {
      employeeProfile: { findUnique: vi.fn() },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    },
  };
});

vi.mock("@/lib/auth", () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock("@/lib/audit", () => ({ recordAuditLog: mockRecordAuditLog }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { DELETE } from "@/app/api/owner/employees/[id]/route";

describe("DELETE /api/owner/employees/[id] — Tenant Isolation & WORM AuditLog Safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUser.mockResolvedValue({
      sessionToken: "tok_owner",
      user: {
        id: "owner_1",
        username: "owner",
        role: "OWNER",
        organizationId: "org_1",
      },
    });
  });

  it("rejects non-OWNER callers with 403", async () => {
    mockGetCurrentUser.mockResolvedValue({
      sessionToken: "tok_emp",
      user: { id: "emp_u1", username: "emp", role: "EMPLOYEE", organizationId: "org_1" },
    });

    const req = new NextRequest("http://localhost/api/owner/employees/emp_1", { method: "DELETE" });
    const res = await DELETE(req, { params: Promise.resolve({ id: "emp_1" }) });
    expect(res.status).toBe(403);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("blocks cross-tenant employee deletion with 404", async () => {
    mockPrisma.employeeProfile.findUnique.mockResolvedValue({
      id: "emp_other",
      organizationId: "org_2",
      userId: "user_other",
      employeeId: "EMP-099",
      fullName: "Other Tenant Staff",
      user: { id: "user_other", role: "EMPLOYEE", email: "x@y.com", username: "x" },
    });

    const req = new NextRequest("http://localhost/api/owner/employees/emp_other", { method: "DELETE" });
    const res = await DELETE(req, { params: Promise.resolve({ id: "emp_other" }) });
    expect(res.status).toBe(404);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("hard-deletes EmployeeProfile and User when zero immutable AuditLog rows reference the actor", async () => {
    mockPrisma.employeeProfile.findUnique.mockResolvedValue({
      id: "emp_1",
      organizationId: "org_1",
      userId: "user_emp_1",
      employeeId: "EMP-001",
      fullName: "Budi Santoso",
      position: "Kasir",
      dailySalary: 150000,
      user: { id: "user_emp_1", role: "EMPLOYEE", email: "budi@store.id", username: "budi" },
    });
    mockTx.auditLog.count.mockResolvedValue(0);

    const req = new NextRequest("http://localhost/api/owner/employees/emp_1", {
      method: "DELETE",
      body: JSON.stringify({ reason: "Resigned" }),
    });
    const res = await DELETE(req, { params: Promise.resolve({ id: "emp_1" }) });
    expect(res.status).toBe(200);

    expect(mockTx.employeeProfile.delete).toHaveBeenCalledWith({ where: { id: "emp_1" } });
    expect(mockTx.user.delete).toHaveBeenCalledWith({ where: { id: "user_emp_1" } });
    expect(mockTx.user.update).not.toHaveBeenCalled();
    expect(mockRecordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "EMPLOYEE_DELETED",
        targetId: "emp_1",
        reason: "Resigned",
      })
    );
  });

  it("preserves WORM AuditLog immutability trigger by detaching & anonymizing User when AuditLog rows exist", async () => {
    mockPrisma.employeeProfile.findUnique.mockResolvedValue({
      id: "emp_2",
      organizationId: "org_1",
      userId: "user_emp_2",
      employeeId: "EMP-002",
      fullName: "Siti Aminah",
      position: "Barista",
      dailySalary: 160000,
      user: { id: "user_emp_2", role: "EMPLOYEE", email: "siti@store.id", username: "siti" },
    });
    mockTx.auditLog.count.mockResolvedValue(14);

    const req = new NextRequest("http://localhost/api/owner/employees/emp_2", { method: "DELETE" });
    const res = await DELETE(req, { params: Promise.resolve({ id: "emp_2" }) });
    expect(res.status).toBe(200);

    expect(mockTx.employeeProfile.delete).toHaveBeenCalledWith({ where: { id: "emp_2" } });
    expect(mockTx.user.delete).not.toHaveBeenCalled();
    expect(mockTx.user.update).toHaveBeenCalledWith({
      where: { id: "user_emp_2" },
      data: {
        organizationId: null,
        status: "INACTIVE",
        email: "deleted_user_emp_2@deleted.local",
        username: "deleted_user_emp_2",
      },
    });
  });
});
