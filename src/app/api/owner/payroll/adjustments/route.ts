import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { requireBranchAccess, requireTenantPermission } from "@/lib/rbac";

const createAdjSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  employeeId: z.string().min(1),
  amount: z
    .number()
    .int()
    .min(-100_000_000, "Deduction exceeds allowed limit")
    .max(100_000_000, "Bonus exceeds allowed limit")
    .refine((v) => v !== 0, "Amount cannot be zero"),
  reason: z.string().trim().min(1, "Description is required").max(160),
});

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireTenantPermission(req, "PAYROLL_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = {
    user: { id: access.userId, username: access.username, organizationId: access.organizationId, role: access.role },
  };

  try {
    const body = await req.json().catch(() => null);
    const parsed = createAdjSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation error", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { year, month, employeeId, amount, reason } = parsed.data;
    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    const employee = await prisma.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId: orgId,
      },
    });
    if (!employee) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }
    const branchCheck = requireBranchAccess(access, employee.branchId);
    if (!branchCheck.ok) return branchCheck.response;

    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    const adjustment = await prisma.$transaction(async (tx) => {
      const lockKey = `payroll:${orgId}:${year}:${month}`;
      if (typeof tx.$executeRaw === "function") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }

      let period = await tx.payrollPeriod.findFirst({
        where: { organizationId: orgId, year, month },
      });

      if (period?.status === "FINALIZED") {
        throw new Error("PERIOD_FINALIZED");
      }

      if (!period) {
        period = await tx.payrollPeriod.create({
          data: {
            organizationId: orgId,
            year,
            month,
            startDate,
            endDate,
            status: "DRAFT",
          },
        });
      }

      return tx.payrollAdjustment.create({
        data: {
          payrollPeriodId: period.id,
          employeeId: employee.id,
          amount,
          reason,
        },
      });
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: current.user.role,
      actorName: current.user.username,
      action: "PAYROLL_ADJUSTMENT_ADDED",
      targetEntity: "PAYROLL",
      targetId: adjustment.id,
      newValues: { employeeId: employee.id, fullName: employee.fullName, amount, reason, year, month },
      reason: `${amount >= 0 ? "Bonus" : "Deduction"} (${reason}) added for ${employee.fullName}`,
    });

    return NextResponse.json({ success: true, adjustment });
  } catch (err: any) {
    if (err?.message === "PERIOD_FINALIZED") {
      return NextResponse.json(
        { error: "Payroll period is finalized and cannot be modified." },
        { status: 409 }
      );
    }
    console.error("Create payroll adjustment error:", err);
    return NextResponse.json({ error: "Failed to save adjustment" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireTenantPermission(req, "PAYROLL_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const current = {
    user: { id: access.userId, username: access.username, organizationId: access.organizationId, role: access.role },
  };

  const { searchParams } = new URL(req.url);
  const id = (searchParams.get("id") || "").trim();
  if (!id) {
    return NextResponse.json({ error: "Adjustment id is required" }, { status: 400 });
  }

  const orgId = current.user.organizationId;
  if (!orgId) {
    return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
  }

  try {
    const existing = await prisma.$transaction(async (tx) => {
      const row = await tx.payrollAdjustment.findUnique({
        where: { id },
        include: { period: true },
      });
      if (!row || row.period.organizationId !== orgId) {
        throw new Error("NOT_FOUND");
      }
      if (access.branchIds !== null) {
        const emp = await tx.employeeProfile.findUnique({
          where: { id: row.employeeId },
          select: { branchId: true },
        });
        if (!requireBranchAccess(access, emp?.branchId).ok) {
          throw new Error("BRANCH_FORBIDDEN");
        }
      }

      const lockKey = `payroll:${orgId}:${row.period.year}:${row.period.month}`;
      if (typeof tx.$executeRaw === "function") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }

      const freshPeriod = await tx.payrollPeriod.findUnique({ where: { id: row.payrollPeriodId } });
      if (freshPeriod?.status === "FINALIZED") {
        throw new Error("PERIOD_FINALIZED");
      }

      await tx.payrollAdjustment.delete({ where: { id } });
      return row;
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: current.user.role,
      actorName: current.user.username,
      action: "PAYROLL_ADJUSTMENT_REMOVED",
      targetEntity: "PAYROLL",
      targetId: id,
      previousValues: { amount: existing.amount, reason: existing.reason },
      reason: `Payroll adjustment (${existing.reason}) removed by Owner`,
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (err?.message === "NOT_FOUND" || err?.code === "P2025") {
      return NextResponse.json({ error: "Adjustment not found" }, { status: 404 });
    }
    if (err?.message === "BRANCH_FORBIDDEN") {
      return NextResponse.json({ error: "Access denied for the requested branch" }, { status: 403 });
    }
    if (err?.message === "PERIOD_FINALIZED") {
      return NextResponse.json(
        { error: "Cannot delete adjustments from a finalized payroll period." },
        { status: 409 }
      );
    }
    console.error("Delete payroll adjustment error:", err);
    return NextResponse.json({ error: "Failed to delete adjustment" }, { status: 500 });
  }
}
