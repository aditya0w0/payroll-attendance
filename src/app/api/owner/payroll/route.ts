import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { triggerBackgroundFlush } from "@/lib/audit-outbox";
import { getJakartaDateString } from "@/lib/timezone";
import { requireOwnerOrgId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const [defaultYearStr, defaultMonthStr] = getJakartaDateString(new Date()).split("-");
  const year = parseInt(searchParams.get("year") || defaultYearStr, 10);
  const month = parseInt(searchParams.get("month") || defaultMonthStr, 10);

  if (isNaN(year) || year < 2000 || year > 2100 || isNaN(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "Invalid year or month parameter" }, { status: 400 });
  }

  const monthStr = `${year}-${String(month).padStart(2, "0")}`;

  const orgId = await requireOwnerOrgId(current.user);

  // Check if period exists (DRAFT with adjustments or FINALIZED snapshot)
  const existingPeriod = await prisma.payrollPeriod.findFirst({
    where: {
      organizationId: orgId,
      year,
      month,
    },
    include: {
      records: {
        include: {
          employee: {
            select: { fullName: true, employeeId: true, position: true, bankAccount: true },
          },
        },
      },
      adjustments: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  const adjustmentsByEmployee = new Map<
    string,
    Array<{ id: string; amount: number; reason: string; createdAt: string }>
  >();
  for (const adj of existingPeriod?.adjustments ?? []) {
    const list = adjustmentsByEmployee.get(adj.employeeId) ?? [];
    list.push({
      id: adj.id,
      amount: adj.amount,
      reason: adj.reason,
      createdAt: adj.createdAt.toISOString(),
    });
    adjustmentsByEmployee.set(adj.employeeId, list);
  }

  // If period is FINALIZED, return immutable snapshots immediately — skip expensive live attendance queries!
  if (existingPeriod?.status === "FINALIZED") {
    const summaries = existingPeriod.records.map((rec) => {
      const adjustments = adjustmentsByEmployee.get(rec.employeeId) ?? [];
      return {
        employeeId: rec.employeeId,
        code: rec.employee.employeeId,
        fullName: rec.employee.fullName,
        position: rec.employee.position,
        bankAccount: rec.employee.bankAccount,
        dailySalary: rec.dailySalary, // Frozen snapshot rate
        completedDays: rec.completedDays,
        totalLateMinutes: rec.totalLateMinutes,
        lateArrivalCount: rec.lateArrivalCount,
        totalLateDeductions: rec.totalLateDeductions,
        adjustmentsTotal: rec.adjustmentsTotal,
        adjustments,
        grossEarnings: rec.grossEarnings,
        netEarnings: rec.netEarnings,
        records: [],
      };
    });

    return NextResponse.json({
      year,
      month,
      monthStr,
      isFinalized: true,
      finalizedAt: existingPeriod.finalizedAt,
      summaries,
      finalizedRecords: existingPeriod.records,
    });
  }

  // Period is DRAFT / open: fetch live aggregation for the month in a single pass
  const employees = await prisma.employeeProfile.findMany({
    where: { organizationId: orgId },
    include: {
      attendanceRecords: {
        where: {
          shiftDate: { startsWith: monthStr },
          status: { in: ["COMPLETED", "LATE_COMPLETED"] },
        },
      },
    },
    orderBy: { fullName: "asc" },
  });

  const summaries = employees.map((emp) => {
    let totalLateMinutes = 0;
    let lateArrivalCount = 0;
    let totalLateDeductions = 0;
    let grossEarnings = 0;
    let baseNet = 0;

    for (const r of emp.attendanceRecords) {
      totalLateMinutes += r.lateMinutes;
      if (r.lateMinutes > 0) lateArrivalCount++;
      totalLateDeductions += r.lateDeduction;
      grossEarnings += r.dailySalarySnapshot;
      baseNet += r.netDailyEarnings;
    }

    const adjustments = adjustmentsByEmployee.get(emp.id) ?? [];
    let adjustmentsTotal = 0;
    for (const a of adjustments) adjustmentsTotal += a.amount;

    return {
      employeeId: emp.id,
      code: emp.employeeId,
      fullName: emp.fullName,
      position: emp.position,
      bankAccount: emp.bankAccount,
      dailySalary: emp.dailySalary,
      completedDays: emp.attendanceRecords.length,
      totalLateMinutes,
      lateArrivalCount,
      totalLateDeductions,
      adjustmentsTotal,
      adjustments,
      grossEarnings,
      netEarnings: Math.max(0, baseNet + adjustmentsTotal),
      records: emp.attendanceRecords,
    };
  });

  return NextResponse.json({
    year,
    month,
    monthStr,
    isFinalized: false,
    finalizedAt: existingPeriod?.finalizedAt,
    summaries,
    finalizedRecords: existingPeriod?.records,
  });
}

// Finalize Payroll Period
export async function POST(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || body.year === undefined || body.month === undefined) {
      return NextResponse.json({ error: "Year and month are required" }, { status: 400 });
    }
    const year = Number(body.year);
    const month = Number(body.month);

    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ error: "Invalid year or month value" }, { status: 400 });
    }

    const monthStr = `${year}-${String(month).padStart(2, "0")}`;
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59));
    const now = new Date();

    const orgId = await requireOwnerOrgId(current.user);

    // Immutability Guard: Prevent overwriting an already FINALIZED payroll period
    const existingPeriod = await prisma.payrollPeriod.findFirst({
      where: {
        organizationId: orgId,
        year,
        month,
      },
    });

    if (existingPeriod?.status === "FINALIZED") {
      return NextResponse.json(
        { error: `Payroll periode ${monthStr} sudah difinalisasi dan terkunci permanen.` },
        { status: 409 }
      );
    }

    const finalized = await prisma.$transaction(async (tx) => {
      // Serialize all finalizations, adjustments, and attendance edits for this period
      if (typeof tx.$executeRaw === "function") {
        const lockKey = `payroll:${orgId}:${year}:${month}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }

      // Concurrency Guard inside transaction: ensure period is not already FINALIZED
      const lockedCheck = await tx.payrollPeriod.findFirst({
        where: {
          organizationId: orgId,
          year,
          month,
        },
      });
      if (lockedCheck?.status === "FINALIZED") {
        throw new Error("PAYROLL_ALREADY_FINALIZED");
      }

      // Fetch authoritative employees + attendance INSIDE the locked transaction
      const employees = await tx.employeeProfile.findMany({
        where: { organizationId: orgId },
        include: {
          attendanceRecords: {
            where: {
              shiftDate: { startsWith: monthStr },
              status: { in: ["COMPLETED", "LATE_COMPLETED"] },
            },
          },
        },
      });

      let period;
      if (lockedCheck) {
        const transitioned = await tx.payrollPeriod.updateMany({
          where: { id: lockedCheck.id, status: "DRAFT" },
          data: {
            status: "FINALIZED",
            finalizedAt: now,
            finalizedByUserId: current.user.id,
          },
        });
        if (transitioned.count === 0) {
          throw new Error("PAYROLL_ALREADY_FINALIZED");
        }
        period = (await tx.payrollPeriod.findUnique({ where: { id: lockedCheck.id } }))!;
      } else {
        period = await tx.payrollPeriod.create({
          data: {
            organizationId: orgId ?? null,
            year,
            month,
            startDate,
            endDate,
            status: "FINALIZED",
            finalizedAt: now,
            finalizedByUserId: current.user.id,
          },
        });
      }

      const periodAdjustments = await tx.payrollAdjustment.findMany({
        where: { payrollPeriodId: period.id },
      });
      const adjSumByEmployee = new Map<string, number>();
      for (const adj of periodAdjustments) {
        adjSumByEmployee.set(adj.employeeId, (adjSumByEmployee.get(adj.employeeId) ?? 0) + adj.amount);
      }

      const clampInt4 = (v: number) => Math.max(-2_147_483_647, Math.min(2_147_483_647, Math.round(v)));

      // Insert or lock records snapshot
      for (const emp of employees) {
        const completedDays = emp.attendanceRecords.length;
        const totalLateMinutes = clampInt4(emp.attendanceRecords.reduce((sum, r) => sum + r.lateMinutes, 0));
        const lateArrivalCount = emp.attendanceRecords.filter((r) => r.lateMinutes > 0).length;
        const totalLateDeductions = clampInt4(emp.attendanceRecords.reduce((sum, r) => sum + r.lateDeduction, 0));
        const grossEarnings = clampInt4(emp.attendanceRecords.reduce((sum, r) => sum + r.dailySalarySnapshot, 0));
        const attendanceNet = emp.attendanceRecords.reduce((sum, r) => sum + r.netDailyEarnings, 0);
        const adjustmentsTotal = clampInt4(adjSumByEmployee.get(emp.id) ?? 0);
        const netEarnings = clampInt4(Math.max(0, attendanceNet + adjustmentsTotal));

        await tx.payrollRecord.upsert({
          where: {
            payrollPeriodId_employeeId: {
              payrollPeriodId: period.id,
              employeeId: emp.id,
            },
          },
          create: {
            payrollPeriodId: period.id,
            employeeId: emp.id,
            completedDays,
            dailySalary: emp.dailySalary,
            totalLateMinutes,
            lateArrivalCount,
            totalLateDeductions,
            adjustmentsTotal,
            grossEarnings,
            netEarnings,
            isFinalized: true,
          },
          update: {
            completedDays,
            dailySalary: emp.dailySalary,
            totalLateMinutes,
            lateArrivalCount,
            totalLateDeductions,
            adjustmentsTotal,
            grossEarnings,
            netEarnings,
            isFinalized: true,
          },
        });
      }

      return { period, totalEmployees: employees.length };
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "PAYROLL_PERIOD_FINALIZED",
      targetEntity: "PAYROLL",
      targetId: `${year}-${month}`,
      newValues: {
        year,
        month,
        totalEmployeesProcessed: finalized.totalEmployees,
        status: "FINALIZED",
      },
      reason: "Owner finalized payroll period. Snapshots permanently locked.",
    });

    // Event-driven non-blocking audit flush to ensure WORM archival
    triggerBackgroundFlush();

    return NextResponse.json({
      success: true,
      message: `Payroll for ${monthStr} successfully finalized and permanently locked!`,
      period: finalized.period,
    });
  } catch (error: any) {
    if (error?.message === "PAYROLL_ALREADY_FINALIZED" || error?.code === "P2002") {
      return NextResponse.json(
        { error: "Payroll periode ini sudah difinalisasi dan terkunci permanen." },
        { status: 409 }
      );
    }
    console.error("Finalize payroll error:", error);
    return NextResponse.json({ error: "Failed to finalize payroll" }, { status: 500 });
  }
}
