import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  getCurrentUserMock,
  createSessionMock,
  recordAuditLogMock,
  verifyPasskeyAuthMock,
  prismaMock,
  txMock,
} = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    employeeLoginCode: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    deviceRegistration: {
      findFirst: vi.fn(),
      upsert: vi.fn(),
    },
    session: {
      deleteMany: vi.fn(),
    },
    user: {
      create: vi.fn(),
      update: vi.fn(),
    },
    employeeProfile: {
      update: vi.fn(),
    },
    employeeSalaryHistory: {
      create: vi.fn(),
    },
    payrollPeriod: {
      findFirst: vi.fn(),
    },
    attendanceRecord: {
      update: vi.fn(),
    },
  };

  return {
    getCurrentUserMock: vi.fn(),
    createSessionMock: vi.fn().mockResolvedValue("session_tok_123"),
    recordAuditLogMock: vi.fn().mockResolvedValue(undefined),
    verifyPasskeyAuthMock: vi.fn(),
    txMock: tx,
    prismaMock: {
      employeeLoginCode: {
        findUnique: vi.fn(),
      },
      organization: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
      },
      employeeProfile: {
        count: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
      },
      deviceRegistration: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        updateMany: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
      },
      shift: {
        findFirst: vi.fn(),
      },
      branch: {
        findFirst: vi.fn(),
      },
      adminRoleAssignment: {
        findFirst: vi.fn(),
      },
      payrollPeriod: {
        findFirst: vi.fn(),
      },
      attendanceRecord: {
        findUnique: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    },
  };
});

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: getCurrentUserMock,
  createSession: createSessionMock,
}));
vi.mock("@/lib/audit", () => ({
  recordAuditLog: recordAuditLogMock,
}));
vi.mock("@/lib/webauthn", () => ({
  verifyPasskeyAuthentication: verifyPasskeyAuthMock,
}));

import { POST as pairPost } from "@/app/api/auth/pair/route";
import { POST as webauthnVerifyPost } from "@/app/api/auth/webauthn/login-verify/route";
import { PATCH as patchEmployee } from "@/app/api/owner/employees/[id]/route";
import { GET as getPayroll, POST as finalizePayroll } from "@/app/api/owner/payroll/route";
import { PATCH as patchAttendance } from "@/app/api/owner/attendance/route";

describe("Pre-handover security & multi-branch edge-case regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("POST /api/auth/pair — License & Seat Quota Enforcement", () => {
    it("blocks Android Store Join QR (Path B) when seat quota is reached without creating a user", async () => {
      prismaMock.employeeLoginCode.findUnique.mockResolvedValue(null);
      prismaMock.organization.findFirst.mockResolvedValue({
        id: "org_capped",
        name: "Kopi Ten",
        joinCode: "KOPI-12345678",
        locationLabel: null,
        shifts: [{ id: "shift_1", name: "Shift Pagi", startTime: "08:00", endTime: "17:00" }],
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        maxEmployees: 5,
      });
      prismaMock.employeeProfile.count.mockResolvedValue(5);

      const res = await pairPost(
        new Request("http://localhost/api/auth/pair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            code: "KOPI-12345678",
            deviceFingerprint: "android_fp_999",
            fullName: "Extra Staff",
          }),
        })
      );

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("SEAT_QUOTA_EXCEEDED");
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it("blocks single-use Pairing Code (Path A) on SUSPENDED org without burning the code", async () => {
      prismaMock.employeeLoginCode.findUnique.mockResolvedValue({
        id: "lc_1",
        usedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        user: { organizationId: "org_susp" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        tenantType: "STANDARD",
        licenseStatus: "SUSPENDED",
        licenseExpiresAt: null,
        maxEmployees: 25,
      });

      const res = await pairPost(
        new Request("http://localhost/api/auth/pair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            code: "PAIR-ABCD-1234",
            deviceFingerprint: "android_fp_111",
          }),
        })
      );

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("LICENSE_SUSPENDED");
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/auth/webauthn/login-verify — Workspace License Gate", () => {
    it("blocks passkey sign-in when the employee's workspace license is EXPIRED", async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: "u_emp",
        email: "emp@shop.com",
        username: "emp1",
        role: "EMPLOYEE",
        status: "ACTIVE",
        organizationId: "org_exp",
        employeeProfile: { id: "ep_1", fullName: "Budi" },
        deviceRegistration: { id: "dev_1", isActive: true },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        tenantType: "STANDARD",
        licenseStatus: "EXPIRED",
        licenseExpiresAt: new Date(Date.now() - 86_400_000),
        maxEmployees: 10,
      });

      const res = await webauthnVerifyPost(
        new Request("http://localhost/api/auth/webauthn/login-verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            userId: "u_emp",
            response: { id: "cred_1", rawId: "cred_1", response: {} },
          }),
        })
      );

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("LICENSE_EXPIRED");
      expect(verifyPasskeyAuthMock).not.toHaveBeenCalled();
    });
  });

  describe("PATCH /api/owner/employees/[id] — Seat Quota on Reactivation", () => {
    it("blocks reactivating an INACTIVE employee to ACTIVE when seat quota is already full", async () => {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_owner", username: "owner", role: "OWNER", organizationId: "org_seat" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_seat",
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        maxEmployees: 3,
      });
      prismaMock.employeeProfile.findUnique.mockResolvedValue({
        id: "ep_inactive",
        userId: "u_inactive",
        organizationId: "org_seat",
        branchId: null,
        fullName: "Former Staff",
        position: null,
        bankAccount: null,
        dailySalary: 150_000,
        shiftId: "shift_1",
        employmentStatus: "PERMANENT",
        user: { id: "u_inactive", status: "INACTIVE" },
        shift: { id: "shift_1" },
      });
      prismaMock.employeeProfile.count.mockResolvedValue(3);

      const res = await patchEmployee(
        new NextRequest("http://localhost/api/owner/employees/ep_inactive", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: "ACTIVE" }),
        }),
        { params: Promise.resolve({ id: "ep_inactive" }) }
      );

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("SEAT_QUOTA_EXCEEDED");
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe("GET & POST /api/owner/payroll — Branch Scope Isolation", () => {
    function mockRegionalManager() {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_reg", email: "reg@shop.com", username: "regmgr", role: "MANAGER", organizationId: "org_mb" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_mb",
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        parentPartnerOrgId: null,
      });
      prismaMock.adminRoleAssignment.findFirst.mockResolvedValue({
        id: "ara_1",
        organizationId: "org_mb",
        userId: "u_reg",
        role: "REGIONAL_MANAGER",
        scopeType: "SELECTED_BRANCHES",
        permissions: ["DASHBOARD_VIEW", "PAYROLL_VIEW", "PAYROLL_MANAGE"],
        status: "ACTIVE",
        branchScopes: [{ branchId: "br_1" }],
      });
    }

    it("filters FINALIZED payroll summaries to the manager's assigned branches only", async () => {
      mockRegionalManager();
      prismaMock.payrollPeriod.findFirst.mockResolvedValue({
        id: "pp_1",
        status: "FINALIZED",
        finalizedAt: new Date("2026-12-25T00:00:00.000Z"),
        adjustments: [],
        records: [
          {
            employeeId: "emp_br1",
            dailySalary: 150_000,
            completedDays: 20,
            totalLateMinutes: 0,
            lateArrivalCount: 0,
            totalLateDeductions: 0,
            adjustmentsTotal: 0,
            grossEarnings: 3_000_000,
            netEarnings: 3_000_000,
            employee: { fullName: "Branch 1 Staff", employeeId: "EMP-1", position: "Cashier", bankAccount: "BCA-1", branchId: "br_1" },
          },
          {
            employeeId: "emp_br2",
            dailySalary: 200_000,
            completedDays: 20,
            totalLateMinutes: 0,
            lateArrivalCount: 0,
            totalLateDeductions: 0,
            adjustmentsTotal: 0,
            grossEarnings: 4_000_000,
            netEarnings: 4_000_000,
            employee: { fullName: "Branch 2 Secret Staff", employeeId: "EMP-2", position: "Lead", bankAccount: "BCA-2", branchId: "br_2" },
          },
        ],
      });

      const res = await getPayroll(new NextRequest("http://localhost/api/owner/payroll?year=2026&month=12"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.summaries).toHaveLength(1);
      expect(body.summaries[0].employeeId).toBe("emp_br1");
    });

    it("scopes DRAFT payroll query by branchIds and blocks branch-scoped manager from finalizing org payroll", async () => {
      mockRegionalManager();
      prismaMock.payrollPeriod.findFirst.mockResolvedValue(null);
      prismaMock.employeeProfile.findMany.mockResolvedValue([]);

      const getRes = await getPayroll(new NextRequest("http://localhost/api/owner/payroll?year=2026&month=12"));
      expect(getRes.status).toBe(200);
      expect(prismaMock.employeeProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId: "org_mb", branchId: { in: ["br_1"] } },
        })
      );

      const postRes = await finalizePayroll(
        new NextRequest("http://localhost/api/owner/payroll", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ year: 2026, month: 12 }),
        })
      );
      expect(postRes.status).toBe(403);
    });
  });

  describe("PATCH /api/owner/attendance — Rejected Exception Audit Trail Consistency", () => {
    it("logs netDailyEarnings=0 and full deduction in audit newValues when rejecting an exception", async () => {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_owner", username: "owner", role: "OWNER", organizationId: "org_att" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_att",
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        parentPartnerOrgId: null,
      });
      prismaMock.attendanceRecord.findUnique.mockResolvedValue({
        id: "att_rej_1",
        organizationId: "org_att",
        branchId: null,
        shiftDate: "2026-12-25",
        checkInTime: new Date("2026-12-25T01:00:00.000Z"),
        checkOutTime: new Date("2026-12-25T05:00:00.000Z"),
        scheduledStartTime: new Date("2026-12-25T01:00:00.000Z"),
        scheduledEndTime: new Date("2026-12-25T10:00:00.000Z"),
        status: "EXCEPTION",
        lateMinutes: 0,
        dailySalarySnapshot: 150_000,
        lateDeduction: 0,
        netDailyEarnings: 0,
        isEarlyCheckOut: true,
        earlyCheckOutMinutes: 300,
        earlyCheckOutApproved: false,
        deductionPolicySnapshot: JSON.stringify({
          mode: "PER_MINUTE",
          rate: 500,
          gracePeriodMinutes: 10,
          maxDeductionPercent: 100,
        }),
        employee: { branchId: null },
        shift: { gracePeriodMinutes: 10, deductionPolicy: {} },
      });
      txMock.payrollPeriod.findFirst.mockResolvedValue(null);
      txMock.attendanceRecord.update.mockResolvedValue({
        id: "att_rej_1",
        status: "REJECTED",
        lateDeduction: 150_000,
        netDailyEarnings: 0,
      });

      const res = await patchAttendance(
        new NextRequest("http://localhost/api/owner/attendance", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            recordId: "att_rej_1",
            status: "REJECTED",
            correctionReason: "Unapproved early departure without valid reason",
          }),
        })
      );

      expect(res.status).toBe(200);
      expect(recordAuditLogMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "ATTENDANCE_MANUALLY_CORRECTED",
          newValues: expect.objectContaining({
            status: "REJECTED",
            lateDeduction: 150_000,
            netDailyEarnings: 0,
          }),
        })
      );
    });
  });
});
