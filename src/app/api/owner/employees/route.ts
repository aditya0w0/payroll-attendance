import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { issueEmployeePairingCode } from "@/lib/pairing-code";
import {
  checkEmployeeSeatQuota,
  requireBranchAccess,
  requireTenantPermission,
} from "@/lib/rbac";

import { computeShiftDurationMinutes } from "@/lib/timezone";
import { resolveShiftGrossSalary } from "@/lib/payroll";

const createEmployeeSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters"),
  employeeId: z.string().trim().min(2).optional(),
  username: z.string().trim().min(3).optional(),
  email: z.string().trim().email().optional(),
  initialPassword: z.string().min(6).optional(),
  salaryType: z.enum(["DAILY", "HOURLY"]).default("DAILY"),
  hourlyRate: z.number().int().positive().max(10_000_000).nullable().optional(),
  dailySalary: z
    .number()
    .int()
    .min(0, "Daily salary must be a non-negative integer in IDR")
    .max(50_000_000, "Daily salary exceeds maximum allowed limit")
    .default(100_000),
  shiftId: z.string().min(1, "Shift must be selected"),
  employmentStatus: z.enum(["PERMANENT", "CONTRACT", "PROBATION"]).default("PERMANENT"),
  position: z.string().trim().max(60).nullable().optional(),
  bankAccount: z.string().trim().max(80).nullable().optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
});

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireTenantPermission(req, "EMPLOYEES_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const orgId = access.organizationId;

  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId");
  if (requestedBranchId) {
    const bc = requireBranchAccess(access, requestedBranchId);
    if (!bc.ok) return bc.response;
  }

  const branchFilter = requestedBranchId
    ? { branchId: requestedBranchId }
    : access.branchIds !== null
      ? { branchId: { in: access.branchIds } }
      : {};

  const employees = await prisma.employeeProfile.findMany({
    where: { organizationId: orgId, ...branchFilter },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          status: true,
          createdAt: true,
          deviceRegistration: {
            select: {
              id: true,
              deviceName: true,
              platform: true,
              isActive: true,
              status: true,
              assuranceTier: true,
              lastSeenAt: true,
            },
          },
        },
      },
      shift: {
        include: {
          deductionPolicy: true,
        },
      },
      salaryHistory: {
        orderBy: { effectiveDate: "desc" },
        take: 5,
      },
    },
    orderBy: { fullName: "asc" },
  });

  return NextResponse.json({ employees });
}

export async function POST(req: NextRequest) {
  const auth = await requireTenantPermission(req, "EMPLOYEES_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = { user: { id: access.userId, username: access.username, organizationId: access.organizationId } };

  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const result = createEmployeeSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: "Validation error", details: result.error.flatten() },
        { status: 400 }
      );
    }

    const {
      fullName,
      salaryType,
      hourlyRate,
      dailySalary: rawDailySalary,
      shiftId,
      employmentStatus,
      position,
      bankAccount,
      branchId: requestedBranchId,
    } = result.data;

    if (salaryType === "HOURLY" && (!hourlyRate || hourlyRate <= 0)) {
      return NextResponse.json(
        { error: "Tarif per jam wajib diisi untuk karyawan dengan skema gaji per jam." },
        { status: 400 }
      );
    }

    const orgId = access.organizationId;

    // Enforce license status + maxEmployees seat quota
    const seatCheck = await checkEmployeeSeatQuota(orgId);
    if (!seatCheck.ok) return seatCheck.response;

    const resolvedBranchId =
      requestedBranchId ?? (access.branchIds && access.branchIds.length === 1 ? access.branchIds[0] : null);
    if (resolvedBranchId) {
      const bc = requireBranchAccess(access, resolvedBranchId);
      if (!bc.ok) return bc.response;
      if (typeof prisma.branch?.findFirst === "function") {
        const validBranch = await prisma.branch.findFirst({
          where: { id: resolvedBranchId, organizationId: orgId },
          select: { id: true },
        });
        if (!validBranch) {
          return NextResponse.json({ error: "Selected branch not found in workspace" }, { status: 404 });
        }
      }
    } else if (access.branchIds !== null) {
      return NextResponse.json({ error: "Branch selection is required for branch-scoped managers" }, { status: 400 });
    }

    const suffix = crypto.randomBytes(3).toString("hex");
    const slugBase =
      fullName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ".")
        .replace(/^\.+|\.+$/g, "")
        .slice(0, 20) || "staff";
    const employeeId = result.data.employeeId?.trim() || `EMP-${suffix.toUpperCase()}`;
    const username = result.data.username?.trim().toLowerCase() || `${slugBase}.${suffix}`;
    const email = result.data.email?.trim().toLowerCase() || `${username}@employee.airapay.internal`;
    const explicitPassword = result.data.initialPassword;

    // Parallelize shift ownership verification + uniqueness checks in 1 DB wave
    const [validShift, existingAccount, existingTenantCode] = await Promise.all([
      prisma.shift.findFirst({
        where: { id: shiftId, organizationId: orgId },
        select: { id: true, startTime: true, endTime: true, isOvernight: true },
      }),
      prisma.user.findFirst({
        where: {
          OR: [
            { email: email.toLowerCase() },
            { username: username.toLowerCase() },
          ],
        },
        select: { id: true },
      }),
      prisma.employeeProfile.findFirst({
        where: {
          organizationId: orgId,
          employeeId,
        },
        select: { id: true },
      }),
    ]);

    if (!validShift) {
      return NextResponse.json({ error: "Selected shift not found in workspace" }, { status: 404 });
    }

    if (existingAccount || existingTenantCode) {
      return NextResponse.json(
        { error: "An employee with this email, username, or Employee ID already exists." },
        { status: 400 }
      );
    }

    const shiftDurationMinutes =
      validShift.startTime && validShift.endTime
        ? computeShiftDurationMinutes(validShift.startTime, validShift.endTime, Boolean(validShift.isOvernight))
        : 480;
    const resolvedHourlyRate = salaryType === "HOURLY" ? Math.round(hourlyRate!) : null;
    const dailySalary =
      salaryType === "HOURLY"
        ? resolveShiftGrossSalary({
            salaryType: "HOURLY",
            dailySalary: rawDailySalary,
            hourlyRate: resolvedHourlyRate,
            shiftDurationMinutes,
          }).grossDailySalary
        : rawDailySalary;

    const passwordHash = explicitPassword
      ? await bcrypt.hash(explicitPassword, 10)
      : "$2a$10$passwordless.device.bound.placeholder.hash.disabled.x";

    const { newEmployee, pairingCode } = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          organizationId: orgId,
          email: email.toLowerCase(),
          username: username.toLowerCase(),
          passwordHash,
          role: "EMPLOYEE",
          status: "ACTIVE",
          employeeProfile: {
            create: {
              organizationId: orgId,
              branchId: resolvedBranchId,
              fullName,
              employeeId,
              position: position || null,
              bankAccount: bankAccount || null,
              salaryType,
              hourlyRate: resolvedHourlyRate,
              dailySalary,
              shiftId,
              employmentStatus,
            },
          },
        },
        include: { employeeProfile: true },
      });

      // Record baseline salary history
      if (user.employeeProfile) {
        await tx.employeeSalaryHistory.create({
          data: {
            employeeId: user.employeeProfile.id,
            previousSalary: 0,
            newSalary: dailySalary,
            reason:
              salaryType === "HOURLY"
                ? `Initial onboarding hourly salary (Rp ${resolvedHourlyRate?.toLocaleString("id-ID")}/jam)`
                : "Initial onboarding salary",
            changedByUserId: current.user.id,
          },
        });
      }

      const issuedCode = await issueEmployeePairingCode(tx, {
        organizationId: orgId,
        userId: user.id,
        issuedByUserId: current.user.id,
        purpose: "ONBOARDING",
      });

      return { newEmployee: user, pairingCode: issuedCode };
    });

    // Zero-Trust Audit Log
    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "EMPLOYEE_CREATED",
      targetEntity: "EMPLOYEE",
      targetId: newEmployee.employeeProfile?.id,
      newValues: {
        fullName,
        employeeId,
        position: position || null,
        salaryType,
        hourlyRate: resolvedHourlyRate,
        dailySalary,
        shiftId,
        employmentStatus,
        pairingPurpose: pairingCode.purpose,
      },
      reason: "Owner registered new employee profile and generated passwordless onboarding login code",
    });

    return NextResponse.json({
      success: true,
      message: `Employee ${fullName} created successfully!`,
      employee: newEmployee.employeeProfile,
      pairingCode,
    });
  } catch (error: any) {
    console.error("Create employee error:", error);
    return NextResponse.json({ error: "Failed to create employee" }, { status: 500 });
  }
}
