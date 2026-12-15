import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";

const updateSchema = z.object({
  fullName: z.string().optional(),
  position: z.string().trim().max(60).nullable().optional(),
  bankAccount: z.string().trim().max(80).nullable().optional(),
  dailySalary: z.number().int().positive().max(50_000_000).optional(),
  shiftId: z.string().optional(),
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
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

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

    if (result.data.shiftId) {
      const validShift = await prisma.shift.findFirst({
        where: { id: result.data.shiftId, organizationId: orgId },
        select: { id: true },
      });
      if (!validShift) {
        return NextResponse.json({ error: "Selected shift not found in workspace" }, { status: 404 });
      }
    }

    const {
      fullName,
      position,
      bankAccount,
      dailySalary,
      shiftId,
      employmentStatus,
      status,
      salaryChangeReason,
      reason,
    } = result.data;
    const auditReason = salaryChangeReason || reason;
    const previousValues = {
      fullName: currentProfile.fullName,
      position: currentProfile.position,
      bankAccount: currentProfile.bankAccount,
      dailySalary: currentProfile.dailySalary,
      shiftId: currentProfile.shiftId,
      employmentStatus: currentProfile.employmentStatus,
      status: currentProfile.user.status,
    };

    const isSalaryChanged = dailySalary !== undefined && dailySalary !== currentProfile.dailySalary;

    await prisma.$transaction(async (tx) => {
      // 1. Update Profile
      await tx.employeeProfile.update({
        where: { id: employeeProfileId },
        data: {
          fullName: fullName ?? undefined,
          position: position !== undefined ? position || null : undefined,
          bankAccount: bankAccount !== undefined ? bankAccount || null : undefined,
          dailySalary: dailySalary ?? undefined,
          shiftId: shiftId ?? undefined,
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
            newSalary: dailySalary!,
            effectiveDate: new Date(),
            reason: auditReason || "Owner compensation revision",
            changedByUserId: current.user.id,
          },
        });
      }
    });

    // 4. Record Zero-Trust Audit Log
    const action = isSalaryChanged ? "EMPLOYEE_SALARY_CHANGED" : "EMPLOYEE_PROFILE_UPDATED";
    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action,
      targetEntity: "EMPLOYEE",
      targetId: employeeProfileId,
      previousValues,
      newValues: {
        fullName: fullName ?? currentProfile.fullName,
        position: position !== undefined ? position : currentProfile.position,
        bankAccount: bankAccount !== undefined ? bankAccount : currentProfile.bankAccount,
        dailySalary: dailySalary ?? currentProfile.dailySalary,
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
