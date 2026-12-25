import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { requireTenantPermission } from "@/lib/rbac";

const policySchema = z
  .object({
    name: z.string().min(2).max(120),
    mode: z.enum(["PER_MINUTE", "PER_HOUR", "PROPORTIONAL_HOURLY"]),
    rate: z.number().int().min(0).max(10_000_000).default(0),
    hourlyRounding: z.enum(["EXACT", "ROUND_UP", "ROUND_DOWN", "ROUND_NEAREST"]).default("EXACT"),
    gracePeriodMinutes: z.number().int().min(0).max(240).default(10),
    maxDeductionPercent: z.number().int().min(1).max(100).default(100),
    enableEarlyCheckOutDeduction: z.boolean().default(true),
  })
  .refine(
    (p) => p.mode === "PROPORTIONAL_HOURLY" || p.rate > 0,
    {
      message: "Tarif potongan harus lebih dari Rp 0 untuk mode Per Menit / Per Jam",
      path: ["rate"],
    }
  );

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireTenantPermission(req, "DASHBOARD_VIEW", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;

  const orgId = auth.access.organizationId;
  const policies = await prisma.deductionPolicy.findMany({
    where: { organizationId: orgId },
    include: {
      _count: {
        select: { shifts: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return NextResponse.json({ policies });
}

export async function POST(req: NextRequest) {
  const auth = await requireTenantPermission(req, "SHIFTS_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const current = {
    user: { id: auth.access.userId, username: auth.access.username, organizationId: auth.access.organizationId, role: auth.access.role },
  };

  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const result = policySchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    const newPolicy = await prisma.deductionPolicy.create({
      data: {
        ...result.data,
        organizationId: orgId,
      },
    });

    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "DEDUCTION_POLICY_CREATED",
      targetEntity: "DEDUCTION_POLICY",
      targetId: newPolicy.id,
      newValues: result.data,
      reason: "Owner configured new attendance deduction policy",
    });

    return NextResponse.json({ success: true, policy: newPolicy });
  } catch (error: any) {
    console.error("Create policy error:", error);
    return NextResponse.json({ error: "Failed to create policy" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireTenantPermission(req, "SHIFTS_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const current = {
    user: { id: auth.access.userId, username: auth.access.username, organizationId: auth.access.organizationId, role: auth.access.role },
  };

  try {
    const body = await req.json().catch(() => null);
    if (!body || !body.id) {
      return NextResponse.json({ error: "Policy ID is required" }, { status: 400 });
    }

    const { id, ...dataToValidate } = body;
    const result = policySchema.safeParse(dataToValidate);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    const previous = await prisma.deductionPolicy.findUnique({ where: { id } });
    if (!previous || previous.organizationId !== orgId) {
      return NextResponse.json({ error: "Policy not found" }, { status: 404 });
    }

    const updated = await prisma.deductionPolicy.update({
      where: { id },
      data: result.data,
    });

    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "DEDUCTION_POLICY_UPDATED",
      targetEntity: "DEDUCTION_POLICY",
      targetId: id,
      previousValues: previous,
      newValues: result.data,
      reason: "Owner updated attendance deduction policy",
    });

    return NextResponse.json({ success: true, policy: updated });
  } catch (error: any) {
    console.error("Update policy error:", error);
    return NextResponse.json({ error: "Failed to update policy" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireTenantPermission(req, "SHIFTS_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const current = {
    user: { id: auth.access.userId, username: auth.access.username, organizationId: auth.access.organizationId, role: auth.access.role },
  };

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Policy ID is required" }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    const policy = await prisma.deductionPolicy.findUnique({
      where: { id },
      include: {
        _count: { select: { shifts: true } },
      },
    });

    if (!policy || policy.organizationId !== orgId) {
      return NextResponse.json({ error: "Policy not found" }, { status: 404 });
    }

    if (policy._count.shifts > 0) {
      return NextResponse.json(
        { error: `Tidak dapat menghapus kebijakan yang masih digunakan oleh ${policy._count.shifts} shift aktif` },
        { status: 400 }
      );
    }

    await prisma.deductionPolicy.delete({ where: { id } });

    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "DEDUCTION_POLICY_DELETED",
      targetEntity: "DEDUCTION_POLICY",
      targetId: id,
      previousValues: policy,
      reason: "Owner deleted attendance deduction policy",
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.code === "P2003") {
      return NextResponse.json(
        { error: "Tidak dapat menghapus kebijakan karena masih digunakan oleh shift aktif." },
        { status: 409 }
      );
    }
    console.error("Delete policy error:", error);
    return NextResponse.json({ error: "Failed to delete policy" }, { status: 500 });
  }
}
