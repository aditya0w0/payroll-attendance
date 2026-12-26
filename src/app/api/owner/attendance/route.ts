import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { calculateEarlyCheckOutDeduction, calculateLateDeduction } from "@/lib/payroll";
import { requireBranchAccess, requireTenantPermission } from "@/lib/rbac";

const correctionSchema = z.object({
  recordId: z.string().min(1),
  checkInTime: z.string().optional(),
  checkOutTime: z.string().optional(),
  status: z.enum(["CHECKED_IN", "COMPLETED", "LATE_COMPLETED", "EXCEPTION", "REJECTED"]).optional(),
  earlyCheckOutApproved: z.boolean().optional(),
  waiveLateDeduction: z.boolean().optional(),
  lateReviewDismissed: z.boolean().optional(),
  correctionReason: z.string().min(5, "Mandatory correction reason of at least 5 characters is required"),
});

function parsePolicySnapshot(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireTenantPermission(req, "ATTENDANCE_VIEW", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;

  const { searchParams } = new URL(req.url);
  const employeeId = searchParams.get("employeeId");
  const shiftDate = searchParams.get("shiftDate");
  const fromDate = searchParams.get("fromDate");
  const status = searchParams.get("status");
  const branchId = searchParams.get("branchId");
  const rawLimit = searchParams.get("limit");

  if (branchId) {
    const bc = requireBranchAccess(access, branchId);
    if (!bc.ok) return bc.response;
  }

  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : NaN;
  const take = Number.isFinite(parsedLimit)
    ? Math.min(366, Math.max(1, parsedLimit))
    : employeeId
      ? 180
      : 100;

  const orgId = access.organizationId;
  const where: any = { organizationId: orgId };
  if (employeeId) where.employeeId = employeeId;
  if (shiftDate) {
    where.shiftDate = shiftDate;
  } else if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    where.shiftDate = { gte: fromDate };
  }
  if (status) where.status = status;
  if (branchId) {
    where.OR = [{ branchId }, { employee: { branchId } }];
  } else if (access.branchIds !== null) {
    where.OR = [
      { branchId: { in: access.branchIds } },
      { employee: { branchId: { in: access.branchIds } } },
    ];
  }

  const rawRecords = await prisma.attendanceRecord.findMany({
    relationLoadStrategy: "join",
    where,
    select: {
      id: true,
      employeeId: true,
      shiftId: true,
      shiftDate: true,
      checkInTime: true,
      checkOutTime: true,
      scheduledStartTime: true,
      scheduledEndTime: true,
      status: true,
      lateMinutes: true,
      dailySalarySnapshot: true,
      deductionPolicySnapshot: true,
      lateDeduction: true,
      netDailyEarnings: true,
      checkInLatitude: true,
      checkInLongitude: true,
      checkInDistanceMeters: true,
      checkInClientIp: true,
      checkOutLatitude: true,
      checkOutLongitude: true,
      checkOutDistanceMeters: true,
      checkOutClientIp: true,
      manualCorrectionNote: true,
      correctedByUserId: true,
      updatedAt: true,
      isEarlyCheckOut: true,
      earlyCheckOutMinutes: true,
      earlyCheckOutReason: true,
      earlyCheckOutApproved: true,
      employee: {
        select: {
          fullName: true,
          employeeId: true,
          position: true,
          dailySalary: true,
        },
      },
      shift: {
        select: {
          name: true,
          startTime: true,
          endTime: true,
          gracePeriodMinutes: true,
        },
      },
    },
    orderBy: { checkInTime: "desc" },
    take,
  });

  const records = rawRecords.map(({ deductionPolicySnapshot, ...rest }) => {
    const snap = parsePolicySnapshot(deductionPolicySnapshot);
    return {
      ...rest,
      lateDeductionWaived: Boolean(snap.lateDeductionWaived),
      lateReviewDismissed: Boolean(snap.lateReviewDismissed),
    };
  });

  return NextResponse.json({ records });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireTenantPermission(req, "ATTENDANCE_CORRECT", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = {
    user: { id: access.userId, username: access.username, organizationId: access.organizationId, role: access.role },
  };

  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const result = correctionSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const {
      recordId,
      checkInTime,
      checkOutTime,
      status,
      earlyCheckOutApproved,
      waiveLateDeduction,
      lateReviewDismissed,
      correctionReason,
    } = result.data;

    const orgId = access.organizationId;

    const existing = await prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      include: {
        employee: true,
        shift: { include: { deductionPolicy: true } },
      },
    });

    if (!existing || existing.organizationId !== orgId) {
      return NextResponse.json({ error: "Attendance record not found" }, { status: 404 });
    }

    const branchCheck = requireBranchAccess(access, existing.branchId ?? existing.employee.branchId);
    if (!branchCheck.ok) return branchCheck.response;

    const [shiftYearStr, shiftMonthStr] = existing.shiftDate.split("-");
    const shiftYear = parseInt(shiftYearStr, 10);
    const shiftMonth = parseInt(shiftMonthStr, 10);

    const newCheckIn = checkInTime ? new Date(checkInTime) : existing.checkInTime;
    const newCheckOut = checkOutTime ? new Date(checkOutTime) : existing.checkOutTime;

    if (isNaN(newCheckIn.getTime()) || (newCheckOut && isNaN(newCheckOut.getTime()))) {
      return NextResponse.json({ error: "Invalid checkInTime or checkOutTime date format" }, { status: 400 });
    }

    if (newCheckOut && newCheckOut.getTime() < newCheckIn.getTime()) {
      return NextResponse.json(
        { error: "checkOutTime tidak boleh lebih awal dari checkInTime." },
        { status: 400 }
      );
    }

    const resolvedStatus =
      status ||
      (newCheckOut
        ? undefined
        : existing.status);
    if (!newCheckOut && (resolvedStatus === "COMPLETED" || resolvedStatus === "LATE_COMPLETED")) {
      return NextResponse.json(
        { error: "Waktu Check-Out wajib diisi sebelum menandai shift sebagai selesai." },
        { status: 400 }
      );
    }

    const policyConfig = parsePolicySnapshot(existing.deductionPolicySnapshot);
    const rawLateCalc = calculateLateDeduction(
      newCheckIn,
      existing.scheduledStartTime,
      existing.dailySalarySnapshot,
      policyConfig as any,
      existing.shift.gracePeriodMinutes
    );

    const resolvedLateWaived =
      waiveLateDeduction !== undefined
        ? waiveLateDeduction
        : status === "COMPLETED" && rawLateCalc.isLate
          ? true
          : status === "LATE_COMPLETED"
            ? false
            : Boolean(policyConfig.lateDeductionWaived);
    const resolvedLateDismissed =
      lateReviewDismissed !== undefined
        ? lateReviewDismissed
        : resolvedLateWaived || status === "COMPLETED" || status === "LATE_COMPLETED"
          ? true
          : Boolean(policyConfig.lateReviewDismissed);

    const effectiveLateCalc = resolvedLateWaived
      ? {
          ...rawLateCalc,
          isLate: false,
          lateMinutes: 0,
          lateDeduction: 0,
          netDailyEarnings: existing.dailySalarySnapshot,
        }
      : rawLateCalc;

    const recalculatedEarly = newCheckOut
      ? newCheckOut.getTime() < existing.scheduledEndTime.getTime()
      : existing.isEarlyCheckOut;
    const recalculatedEarlyMinutes =
      newCheckOut && recalculatedEarly
        ? Math.max(1, Math.round((existing.scheduledEndTime.getTime() - newCheckOut.getTime()) / 60000))
        : newCheckOut
        ? 0
        : existing.earlyCheckOutMinutes;

    let finalStatus =
      resolvedStatus || (effectiveLateCalc.isLate ? "LATE_COMPLETED" : "COMPLETED");
    if (newCheckOut && (finalStatus === "COMPLETED" || finalStatus === "LATE_COMPLETED")) {
      finalStatus = effectiveLateCalc.isLate ? "LATE_COMPLETED" : "COMPLETED";
    }

    const previousValues = {
      checkInTime: existing.checkInTime,
      checkOutTime: existing.checkOutTime,
      status: existing.status,
      lateMinutes: existing.lateMinutes,
      lateDeduction: existing.lateDeduction,
      netDailyEarnings: existing.netDailyEarnings,
      earlyCheckOutApproved: existing.earlyCheckOutApproved,
      lateDeductionWaived: Boolean(policyConfig.lateDeductionWaived),
    };

    const resolvedEarlyApproved =
      earlyCheckOutApproved !== undefined ? earlyCheckOutApproved : existing.earlyCheckOutApproved;

    const earlyCalc =
      recalculatedEarly && !resolvedEarlyApproved && newCheckOut
        ? calculateEarlyCheckOutDeduction(
            recalculatedEarlyMinutes,
            existing.dailySalarySnapshot,
            effectiveLateCalc.lateDeduction,
            policyConfig as any
          )
        : {
            totalDeduction: effectiveLateCalc.lateDeduction,
            netDailyEarnings: effectiveLateCalc.netDailyEarnings,
          };

    const isRejected = finalStatus === "REJECTED";
    const isStillCheckedIn = finalStatus === "CHECKED_IN" && !newCheckOut;
    const resolvedDeduction = isRejected
      ? existing.dailySalarySnapshot
      : isStillCheckedIn
        ? 0
        : earlyCalc.totalDeduction;
    const resolvedNetEarnings = isRejected
      ? 0
      : isStillCheckedIn
        ? 0
        : earlyCalc.netDailyEarnings;

    const updatedPolicySnapshot = JSON.stringify({
      ...policyConfig,
      lateDeductionWaived: resolvedLateWaived,
      lateReviewDismissed: resolvedLateDismissed,
    });

    // Atomic transaction with per-period advisory lock prevents TOCTOU against concurrent payroll finalization
    const updated = await prisma.$transaction(async (tx) => {
      if (!isNaN(shiftYear) && !isNaN(shiftMonth)) {
        if (typeof tx.$executeRaw === "function") {
          const lockKey = `payroll:${orgId}:${shiftYear}:${shiftMonth}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
        }
        const finalizedPeriod = await tx.payrollPeriod.findFirst({
          where: {
            organizationId: orgId,
            year: shiftYear,
            month: shiftMonth,
          },
        });
        if (finalizedPeriod?.status === "FINALIZED") {
          throw new Error("PERIOD_FINALIZED");
        }
      }

      return tx.attendanceRecord.update({
        where: { id: recordId },
        data: {
          checkInTime: newCheckIn,
          checkOutTime: newCheckOut,
          status: finalStatus,
          lateMinutes: effectiveLateCalc.lateMinutes,
          lateDeduction: resolvedDeduction,
          netDailyEarnings: resolvedNetEarnings,
          deductionPolicySnapshot: updatedPolicySnapshot,
          isEarlyCheckOut: recalculatedEarly,
          earlyCheckOutMinutes: recalculatedEarlyMinutes,
          earlyCheckOutApproved: resolvedEarlyApproved,
          manualCorrectionNote: correctionReason,
          correctedByUserId: current.user.id,
        },
      });
    });

    // Zero-Trust Audit Log
    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: current.user.role,
      actorName: current.user.username,
      action: "ATTENDANCE_MANUALLY_CORRECTED",
      targetEntity: "ATTENDANCE",
      targetId: recordId,
      previousValues,
      newValues: {
        checkInTime: newCheckIn,
        checkOutTime: newCheckOut,
        status: updated.status,
        lateMinutes: effectiveLateCalc.lateMinutes,
        lateDeduction: resolvedDeduction,
        netDailyEarnings: resolvedNetEarnings,
        earlyCheckOutApproved: resolvedEarlyApproved,
        lateDeductionWaived: resolvedLateWaived,
        lateReviewDismissed: resolvedLateDismissed,
        reason: correctionReason,
      },
      reason: correctionReason,
    });

    return NextResponse.json({
      success: true,
      message: "Attendance corrected and audit log recorded.",
      record: {
        ...updated,
        lateDeductionWaived: resolvedLateWaived,
        lateReviewDismissed: resolvedLateDismissed,
      },
    });
  } catch (error: any) {
    if (error?.message === "PERIOD_FINALIZED") {
      return NextResponse.json(
        { error: "Tidak dapat mengoreksi presensi pada periode yang payroll-nya sudah difinalisasi." },
        { status: 409 }
      );
    }
    console.error("Correct attendance error:", error);
    return NextResponse.json({ error: "Failed to correct attendance" }, { status: 500 });
  }
}
