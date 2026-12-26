import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { getJakartaDateString } from "@/lib/timezone";
import { requireTenantPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireTenantPermission(req, "PAYROLL_VIEW", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = {
    user: { id: access.userId, username: access.username, organizationId: access.organizationId, role: access.role },
  };

  const orgId = access.organizationId;
  const { searchParams } = new URL(req.url);
  const rawYear = searchParams.get("year");
  const rawMonth = searchParams.get("month");
  let defaultYearStr = "";
  let defaultMonthStr = "";
  if (!rawYear || !rawMonth) {
    const orgTz =
      typeof prisma.organization?.findUnique === "function"
        ? (
            await prisma.organization.findUnique({
              where: { id: orgId },
              select: { timezone: true },
            })
          )?.timezone || "Asia/Jakarta"
        : "Asia/Jakarta";
    [defaultYearStr, defaultMonthStr] = getJakartaDateString(new Date(), orgTz).split("-");
  }
  const year = parseInt(rawYear || defaultYearStr, 10);
  const month = parseInt(rawMonth || defaultMonthStr, 10);

  if (isNaN(year) || year < 2000 || year > 2100 || isNaN(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "Invalid year or month parameter" }, { status: 400 });
  }

  const monthStr = `${year}-${String(month).padStart(2, "0")}`;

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
            select: {
              fullName: true,
              employeeId: true,
              position: true,
              bankAccount: true,
              branchId: true,
              salaryType: true,
              hourlyRate: true,
              shift: { select: { startTime: true, endTime: true, isOvernight: true } },
            },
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
    const visibleRecords =
      access.branchIds !== null
        ? existingPeriod.records.filter(
            (rec) => Boolean(rec.employee.branchId && access.branchIds!.includes(rec.employee.branchId))
          )
        : existingPeriod.records;

    const summaries = visibleRecords.map((rec) => {
      const adjustments = adjustmentsByEmployee.get(rec.employeeId) ?? [];
      return {
        employeeId: rec.employeeId,
        code: rec.employee.employeeId,
        fullName: rec.employee.fullName,
        position: rec.employee.position,
        bankAccount: rec.employee.bankAccount,
        salaryType: rec.employee.salaryType ?? "DAILY",
        hourlyRate: rec.employee.hourlyRate ?? null,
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

    return NextResponse.json(
      {
        year,
        month,
        monthStr,
        isFinalized: true,
        finalizedAt: existingPeriod.finalizedAt,
        summaries,
      },
      {
        headers: {
          "Cache-Control": "private, max-age=3600",
        },
      }
    );
  }

  // Period is DRAFT / open: fetch live aggregation using B-tree range + lean select
  const monthStart = `${monthStr}-01`;
  const monthEnd = `${monthStr}-31`;
  const branchFilter = access.branchIds !== null ? { branchId: { in: access.branchIds } } : {};
  const employees = await prisma.employeeProfile.findMany({
    where: { organizationId: orgId, ...branchFilter },
    select: {
      id: true,
      employeeId: true,
      fullName: true,
      position: true,
      bankAccount: true,
      salaryType: true,
      hourlyRate: true,
      dailySalary: true,
      shift: {
        select: {
          startTime: true,
          endTime: true,
          isOvernight: true,
        },
      },
      attendanceRecords: {
        where: {
          shiftDate: { gte: monthStart, lte: monthEnd },
          status: { in: ["COMPLETED", "LATE_COMPLETED"] },
        },
        select: {
          id: true,
          shiftDate: true,
          lateMinutes: true,
          lateDeduction: true,
          dailySalarySnapshot: true,
          netDailyEarnings: true,
          status: true,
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
      salaryType: emp.salaryType ?? "DAILY",
      hourlyRate: emp.hourlyRate ?? null,
      dailySalary: emp.dailySalary,
      shift: emp.shift ?? null,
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
  const auth = await requireTenantPermission(req, "PAYROLL_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  if (access.branchIds !== null) {
    return NextResponse.json(
      { error: "Organization-wide scope required to finalize payroll periods" },
      { status: 403 }
    );
  }
  const current = {
    user: { id: access.userId, username: access.username, organizationId: access.organizationId, role: access.role },
  };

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

    const orgId = access.organizationId;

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

      // Fetch authoritative employees + attendance INSIDE the locked transaction (B-tree range + lean select)
      const monthStart = `${monthStr}-01`;
      const monthEnd = `${monthStr}-31`;
      const employees = await tx.employeeProfile.findMany({
        where: { organizationId: orgId },
        select: {
          id: true,
          dailySalary: true,
          attendanceRecords: {
            where: {
              shiftDate: { gte: monthStart, lte: monthEnd },
              status: { in: ["COMPLETED", "LATE_COMPLETED"] },
            },
            select: {
              lateMinutes: true,
              lateDeduction: true,
              dailySalarySnapshot: true,
              netDailyEarnings: true,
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

      // Batch payroll record upserts in concurrent chunks of 10 to avoid sequential RTT timeouts
      const upsertPayloads = employees.map((emp) => {
        const completedDays = emp.attendanceRecords.length;
        let rawLateMins = 0;
        let lateArrivalCount = 0;
        let rawLateDed = 0;
        let rawGross = 0;
        let attendanceNet = 0;
        for (const r of emp.attendanceRecords) {
          rawLateMins += r.lateMinutes;
          if (r.lateMinutes > 0) lateArrivalCount++;
          rawLateDed += r.lateDeduction;
          rawGross += r.dailySalarySnapshot;
          attendanceNet += r.netDailyEarnings;
        }
        const totalLateMinutes = clampInt4(rawLateMins);
        const totalLateDeductions = clampInt4(rawLateDed);
        const grossEarnings = clampInt4(rawGross);
        const adjustmentsTotal = clampInt4(adjSumByEmployee.get(emp.id) ?? 0);
        const netEarnings = clampInt4(Math.max(0, attendanceNet + adjustmentsTotal));

        const fields = {
          completedDays,
          dailySalary: emp.dailySalary,
          totalLateMinutes,
          lateArrivalCount,
          totalLateDeductions,
          adjustmentsTotal,
          grossEarnings,
          netEarnings,
          isFinalized: true,
        };
        return { empId: emp.id, fields };
      });

      const CHUNK_SIZE = 10;
      for (let i = 0; i < upsertPayloads.length; i += CHUNK_SIZE) {
        const chunk = upsertPayloads.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map(({ empId, fields }) =>
            tx.payrollRecord.upsert({
              where: {
                payrollPeriodId_employeeId: {
                  payrollPeriodId: period.id,
                  employeeId: empId,
                },
              },
              create: {
                payrollPeriodId: period.id,
                employeeId: empId,
                ...fields,
              },
              update: fields,
            })
          )
        );
      }

      return { period, totalEmployees: employees.length };
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: current.user.role,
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
