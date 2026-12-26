import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import {
  checkEmployeeSeatQuota,
  requireBranchAccess,
  requireTenantPermission,
} from "@/lib/rbac";

import { computeShiftDurationMinutes } from "@/lib/timezone";
import { resolveShiftGrossSalary } from "@/lib/payroll";

const updateSchema = z.object({
  fullName: z.string().optional(),
  position: z.string().trim().max(60).nullable().optional(),
  bankAccount: z.string().trim().max(80).nullable().optional(),
  salaryType: z.enum(["DAILY", "HOURLY"]).optional(),
  hourlyRate: z.number().int().positive().max(10_000_000).nullable().optional(),
  dailySalary: z.number().int().positive().max(50_000_000).optional(),
  shiftId: z.string().optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  employmentStatus: z.enum(["PERMANENT", "CONTRACT", "PROBATION"]).optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
  salaryChangeReason: z.string().optional(),
  reason: z.string().optional(),
});

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "EMPLOYEES_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = { user: { id: access.userId, username: access.username, organizationId: access.organizationId } };

  try {
    const { id: employeeProfileId } = await params;
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const result = updateSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    const currentProfile = await prisma.employeeProfile.findUnique({
      where: { id: employeeProfileId },
      include: { user: true, shift: true },
    });

    if (!currentProfile || currentProfile.organizationId !== orgId) {
      return NextResponse.json({ error: "Employee profile not found" }, { status: 404 });
    }

    const branchCheck = requireBranchAccess(access, currentProfile.branchId);
    if (!branchCheck.ok) return branchCheck.response;

    let targetShift = currentProfile.shift;
    if (result.data.shiftId) {
      const validShift = await prisma.shift.findFirst({
        where: { id: result.data.shiftId, organizationId: orgId },
        select: { id: true, startTime: true, endTime: true, isOvernight: true },
      });
      if (!validShift) {
        return NextResponse.json({ error: "Selected shift not found in workspace" }, { status: 404 });
      }
      targetShift = validShift as typeof currentProfile.shift;
    }

    const {
      fullName,
      position,
      bankAccount,
      salaryType: requestedSalaryType,
      hourlyRate: requestedHourlyRate,
      dailySalary: requestedDailySalary,
      shiftId,
      branchId,
      employmentStatus,
      status,
      salaryChangeReason,
      reason,
    } = result.data;

    const currentSalaryType =
      (currentProfile as { salaryType?: string | null }).salaryType === "HOURLY" ? "HOURLY" : "DAILY";
    const currentHourlyRate =
      (currentProfile as { hourlyRate?: number | null }).hourlyRate ?? null;
    const nextSalaryType = requestedSalaryType ?? currentSalaryType;
    const nextHourlyRate =
      nextSalaryType === "HOURLY"
        ? requestedHourlyRate !== undefined
          ? requestedHourlyRate
          : currentHourlyRate
        : null;

    if (nextSalaryType === "HOURLY" && (!nextHourlyRate || nextHourlyRate <= 0)) {
      return NextResponse.json(
        { error: "Tarif per jam wajib diisi (> Rp 0) untuk skema gaji per jam." },
        { status: 400 }
      );
    }

    const shiftDurationMinutes =
      targetShift?.startTime && targetShift?.endTime
        ? computeShiftDurationMinutes(
            targetShift.startTime,
            targetShift.endTime,
            Boolean(targetShift.isOvernight)
          )
        : 480;

    const computedDailySalary =
      nextSalaryType === "HOURLY"
        ? resolveShiftGrossSalary({
            salaryType: "HOURLY",
            dailySalary: requestedDailySalary ?? currentProfile.dailySalary,
            hourlyRate: nextHourlyRate,
            shiftDurationMinutes,
          }).grossDailySalary
        : requestedDailySalary;

    // Enforce seat quota when reactivating an inactive/suspended employee
    if (status === "ACTIVE" && currentProfile.user.status !== "ACTIVE") {
      const seatCheck = await checkEmployeeSeatQuota(orgId);
      if (!seatCheck.ok) return seatCheck.response;
    }

    if (branchId !== undefined) {
      if (branchId === null || branchId === "") {
        if (access.branchIds !== null) {
          return NextResponse.json(
            { error: "Access denied: branch-scoped managers cannot detach an employee from their branch" },
            { status: 403 }
          );
        }
      } else {
        const targetBranchCheck = requireBranchAccess(access, branchId);
        if (!targetBranchCheck.ok) return targetBranchCheck.response;
        if (typeof prisma.branch?.findFirst === "function") {
          const validBranch = await prisma.branch.findFirst({
            where: { id: branchId, organizationId: orgId },
            select: { id: true },
          });
          if (!validBranch) {
            return NextResponse.json({ error: "Selected branch not found in workspace" }, { status: 404 });
          }
        }
      }
    }
    const auditReason = salaryChangeReason || reason;
    const previousValues = {
      fullName: currentProfile.fullName,
      position: currentProfile.position,
      bankAccount: currentProfile.bankAccount,
      salaryType: currentSalaryType,
      hourlyRate: currentHourlyRate,
      dailySalary: currentProfile.dailySalary,
      shiftId: currentProfile.shiftId,
      employmentStatus: currentProfile.employmentStatus,
      status: currentProfile.user.status,
    };

    const resolvedNewDaily = computedDailySalary ?? currentProfile.dailySalary;
    const isSalaryChanged =
      resolvedNewDaily !== currentProfile.dailySalary ||
      nextSalaryType !== currentSalaryType ||
      nextHourlyRate !== currentHourlyRate;

    await prisma.$transaction(async (tx) => {
      // 1. Update Profile
      await tx.employeeProfile.update({
        where: { id: employeeProfileId },
        data: {
          fullName: fullName ?? undefined,
          position: position !== undefined ? position || null : undefined,
          bankAccount: bankAccount !== undefined ? bankAccount || null : undefined,
          ...(requestedSalaryType !== undefined ? { salaryType: nextSalaryType } : {}),
          ...(requestedSalaryType !== undefined || requestedHourlyRate !== undefined
            ? { hourlyRate: nextHourlyRate }
            : {}),
          dailySalary: computedDailySalary ?? undefined,
          shiftId: shiftId ?? undefined,
          ...(branchId !== undefined ? { branchId: branchId || null } : {}),
          employmentStatus: employmentStatus ?? undefined,
        },
      });

      // 2. Update user status if provided and revoke active sessions when deactivated
      if (status) {
        await tx.user.update({
          where: { id: currentProfile.userId },
          data: { status },
        });
        if (status === "INACTIVE" || status === "SUSPENDED") {
          await tx.session.deleteMany({
            where: { userId: currentProfile.userId },
          });
        }
      }

      // 3. If salary changed, record historical snapshot!
      if (isSalaryChanged) {
        await tx.employeeSalaryHistory.create({
          data: {
            employeeId: employeeProfileId,
            previousSalary: currentProfile.dailySalary,
            newSalary: resolvedNewDaily,
            effectiveDate: new Date(),
            reason:
              auditReason ||
              (nextSalaryType === "HOURLY" && nextHourlyRate
                ? `Updated hourly rate to Rp ${nextHourlyRate.toLocaleString("id-ID")}/jam`
                : "Owner compensation revision"),
            changedByUserId: current.user.id,
          },
        });
      }
    });

    // 4. Record Zero-Trust Audit Log
    const action = isSalaryChanged ? "EMPLOYEE_SALARY_CHANGED" : "EMPLOYEE_PROFILE_UPDATED";
    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: access.role,
      actorName: current.user.username,
      action,
      targetEntity: "EMPLOYEE",
      targetId: employeeProfileId,
      previousValues,
      newValues: {
        fullName: fullName ?? currentProfile.fullName,
        position: position !== undefined ? position : currentProfile.position,
        bankAccount: bankAccount !== undefined ? bankAccount : currentProfile.bankAccount,
        salaryType: nextSalaryType,
        hourlyRate: nextHourlyRate,
        dailySalary: resolvedNewDaily,
        shiftId: shiftId ?? currentProfile.shiftId,
        employmentStatus: employmentStatus ?? currentProfile.employmentStatus,
        status: status ?? currentProfile.user.status,
        reason: auditReason,
      },
      reason: auditReason || "Owner updated employee record",
    });

    return NextResponse.json({
      success: true,
      message: `Employee ${currentProfile.fullName} updated successfully.`,
    });
  } catch (error: any) {
    console.error("Update employee error:", error);
    return NextResponse.json({ error: error.message || "Failed to update employee" }, { status: 500 });
  }
}

export const PUT = PATCH;

const deleteSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .optional();

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "EMPLOYEES_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = { user: { id: access.userId, username: access.username, organizationId: access.organizationId } };

  try {
    const { id: employeeProfileId } = await params;
    const rawBody = await req.json().catch(() => undefined);
    const parsed = deleteSchema.safeParse(rawBody);
    const reason = parsed.success ? parsed.data?.reason : undefined;

    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    const currentProfile = await prisma.employeeProfile.findUnique({
      where: { id: employeeProfileId },
      include: { user: true },
    });

    if (!currentProfile || currentProfile.organizationId !== orgId) {
      return NextResponse.json({ error: "Employee profile not found" }, { status: 404 });
    }

    const branchCheck = requireBranchAccess(access, currentProfile.branchId);
    if (!branchCheck.ok) return branchCheck.response;

    if (currentProfile.user.role !== "EMPLOYEE") {
      return NextResponse.json({ error: "Cannot delete an owner account." }, { status: 400 });
    }

    const previousValues = {
      employeeId: currentProfile.employeeId,
      fullName: currentProfile.fullName,
      position: currentProfile.position,
      dailySalary: currentProfile.dailySalary,
      email: currentProfile.user.email,
      username: currentProfile.user.username,
    };

    const userId = currentProfile.userId;

    await prisma.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { userId } });
      await tx.deviceRegistration.deleteMany({ where: { userId } });
      await tx.deviceUnlockRequest.deleteMany({ where: { userId } });
      await tx.employeeLoginCode.deleteMany({ where: { userId } });
      if (tx.webAuthnChallenge && typeof tx.webAuthnChallenge.deleteMany === "function") {
        await tx.webAuthnChallenge.deleteMany({ where: { userId } });
      }
      if (tx.payrollAdjustment && typeof tx.payrollAdjustment.deleteMany === "function") {
        await tx.payrollAdjustment.deleteMany({ where: { employeeId: employeeProfileId } });
      }

      // Cascades AttendanceRecord, PayrollRecord, EmployeeSalaryHistory cleanly
      await tx.employeeProfile.delete({ where: { id: employeeProfileId } });

      // Preserve WORM AuditLog immutability trigger:
      // PostgreSQL forbids UPDATE on AuditLog (which User ON DELETE SET NULL would trigger).
      // Hard-delete User only when zero AuditLog rows reference this actor; otherwise detach & anonymize.
      const auditRefCount = await tx.auditLog.count({ where: { actorId: userId } });
      if (auditRefCount === 0) {
        await tx.user.delete({ where: { id: userId } });
      } else {
        const tombstone = `deleted_${userId}`;
        await tx.user.update({
          where: { id: userId },
          data: {
            organizationId: null,
            status: "INACTIVE",
            email: `${tombstone}@deleted.local`,
            username: tombstone,
          },
        });
      }
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: access.role,
      actorName: current.user.username,
      action: "EMPLOYEE_DELETED",
      targetEntity: "EMPLOYEE",
      targetId: employeeProfileId,
      previousValues,
      reason: reason || "Admin permanently removed employee from workspace",
    });

    return NextResponse.json({
      success: true,
      message: `Karyawan ${currentProfile.fullName} berhasil dihapus.`,
    });
  } catch (error: any) {
    console.error("Delete employee error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to delete employee" },
      { status: 500 }
    );
  }
}
