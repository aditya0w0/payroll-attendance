import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { calculateEarlyCheckOutDeduction, calculateLateDeduction } from "@/lib/payroll";
import { requireOwnerOrgId } from "@/lib/tenant";

const correctionSchema = z.object({
  recordId: z.string().min(1),
  checkInTime: z.string().optional(),
  checkOutTime: z.string().optional(),
  status: z.enum(["CHECKED_IN", "COMPLETED", "LATE_COMPLETED", "EXCEPTION"]).optional(),
  earlyCheckOutApproved: z.boolean().optional(),
  correctionReason: z.string().min(5, "Mandatory correction reason of at least 5 characters is required"),
});

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const employeeId = searchParams.get("employeeId");
  const shiftDate = searchParams.get("shiftDate");
  const status = searchParams.get("status");

  const orgId = await requireOwnerOrgId(current.user);
  const where: any = { organizationId: orgId };
  if (employeeId) where.employeeId = employeeId;
  if (shiftDate) where.shiftDate = shiftDate;
  if (status) where.status = status;

  const records = await prisma.attendanceRecord.findMany({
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
      isEarlyCheckOut: true,
      earlyCheckOutMinutes: true,
      earlyCheckOutReason: true,
      earlyCheckOutApproved: true,
      employee: {
        select: {
          fullName: true,
          employeeId: true,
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
    take: 100,
  });

  return NextResponse.json({ records });
}

export async function PATCH(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const result = correctionSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const { recordId, checkInTime, checkOutTime, status, earlyCheckOutApproved, correctionReason } = result.data;

    const orgId = await requireOwnerOrgId(current.user);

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

    const policyConfig = JSON.parse(existing.deductionPolicySnapshot);
    const lateCalc = calculateLateDeduction(
      newCheckIn,
      existing.scheduledStartTime,
      existing.dailySalarySnapshot,
      policyConfig,
      existing.shift.gracePeriodMinutes
    );

    const recalculatedEarly = newCheckOut
      ? newCheckOut.getTime() < existing.scheduledEndTime.getTime()
      : existing.isEarlyCheckOut;
    const recalculatedEarlyMinutes =
      newCheckOut && recalculatedEarly
        ? Math.max(1, Math.round((existing.scheduledEndTime.getTime() - newCheckOut.getTime()) / 60000))
        : newCheckOut
        ? 0
        : existing.earlyCheckOutMinutes;

    const finalStatus =
      resolvedStatus || (lateCalc.isLate ? "LATE_COMPLETED" : "COMPLETED");

    const previousValues = {
      checkInTime: existing.checkInTime,
      checkOutTime: existing.checkOutTime,
      status: existing.status,
      lateMinutes: existing.lateMinutes,
      lateDeduction: existing.lateDeduction,
      netDailyEarnings: existing.netDailyEarnings,
      earlyCheckOutApproved: existing.earlyCheckOutApproved,
    };

    const resolvedEarlyApproved =
      earlyCheckOutApproved !== undefined ? earlyCheckOutApproved : existing.earlyCheckOutApproved;

    const earlyCalc =
      recalculatedEarly && !resolvedEarlyApproved && newCheckOut
        ? calculateEarlyCheckOutDeduction(
            recalculatedEarlyMinutes,
            existing.dailySalarySnapshot,
            lateCalc.lateDeduction,
            policyConfig
          )
        : {
            totalDeduction: lateCalc.lateDeduction,
            netDailyEarnings: lateCalc.netDailyEarnings,
          };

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
          lateMinutes: lateCalc.lateMinutes,
          lateDeduction: earlyCalc.totalDeduction,
          netDailyEarnings: earlyCalc.netDailyEarnings,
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
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "ATTENDANCE_MANUALLY_CORRECTED",
      targetEntity: "ATTENDANCE",
      targetId: recordId,
      previousValues,
      newValues: {
        checkInTime: newCheckIn,
        checkOutTime: newCheckOut,
        status: updated.status,
        lateMinutes: lateCalc.lateMinutes,
        lateDeduction: earlyCalc.totalDeduction,
        netDailyEarnings: earlyCalc.netDailyEarnings,
        earlyCheckOutApproved: resolvedEarlyApproved,
        reason: correctionReason,
      },
      reason: correctionReason,
    });

    return NextResponse.json({
      success: true,
      message: "Attendance corrected and audit log recorded.",
      record: updated,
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
