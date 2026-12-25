import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { requireTenantPermission } from "@/lib/rbac";

function hhmmToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

const shiftSchema = z
  .object({
    name: z.string().min(2).max(120),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format must be HH:mm"),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format must be HH:mm"),
    isOvernight: z.boolean().default(false),
    gracePeriodMinutes: z.number().int().min(0).max(240).default(10),
    earlyCheckInMinutes: z.number().int().min(0).max(240).default(60),
    applicableDays: z.string().default("1,2,3,4,5"),
    deductionPolicyId: z.string().min(1),
  })
  .transform((s) => {
    const start = hhmmToMinutes(s.startTime);
    const end = hhmmToMinutes(s.endTime);
    // Automatically treat shifts ending at 00:00 or earlier than startTime (e.g. 16:00-00:00, 22:00-06:00) as overnight
    const normalizedOvernight = s.isOvernight || end < start;
    return { ...s, isOvernight: normalizedOvernight };
  })
  .refine(
    (s) => {
      const start = hhmmToMinutes(s.startTime);
      const end = hhmmToMinutes(s.endTime);
      return s.isOvernight ? end <= start : end > start;
    },
    {
      message: "Jam selesai tidak boleh sama dengan jam mulai kecuali shift lintas hari (24 jam).",
      path: ["endTime"],
    }
  );

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireTenantPermission(req, "DASHBOARD_VIEW", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;

  const orgId = auth.access.organizationId;
  const shifts = await prisma.shift.findMany({
    where: { organizationId: orgId },
    include: {
      deductionPolicy: true,
      _count: {
        select: { employees: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return NextResponse.json({ shifts });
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
    const result = shiftSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    // Verify deductionPolicyId belongs to caller's organization (prevents cross-tenant FK binding)
    const policy = await prisma.deductionPolicy.findFirst({
      where: { id: result.data.deductionPolicyId, organizationId: orgId },
      select: { id: true },
    });
    if (!policy) {
      return NextResponse.json({ error: "Deduction policy not found in workspace" }, { status: 404 });
    }

    const newShift = await prisma.shift.create({
      data: {
        ...result.data,
        organizationId: orgId,
      },
      include: { deductionPolicy: true },
    });

    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "SHIFT_CREATED",
      targetEntity: "SHIFT",
      targetId: newShift.id,
      newValues: result.data,
      reason: "Owner configured new work shift schedule",
    });

    return NextResponse.json({ success: true, shift: newShift });
  } catch (error: any) {
    console.error("Create shift error:", error);
    return NextResponse.json({ error: "Failed to create shift" }, { status: 500 });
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
      return NextResponse.json({ error: "Shift ID is required" }, { status: 400 });
    }

    const { id, ...dataToValidate } = body;
    const result = shiftSchema.safeParse(dataToValidate);

    if (!result.success) {
      return NextResponse.json({ error: "Validation error", details: result.error.flatten() }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    const previous = await prisma.shift.findUnique({ where: { id } });
    if (!previous || previous.organizationId !== orgId) {
      return NextResponse.json({ error: "Shift not found" }, { status: 404 });
    }

    const policy = await prisma.deductionPolicy.findFirst({
      where: { id: result.data.deductionPolicyId, organizationId: orgId },
      select: { id: true },
    });
    if (!policy) {
      return NextResponse.json({ error: "Deduction policy not found in workspace" }, { status: 404 });
    }

    const updated = await prisma.shift.update({
      where: { id },
      data: result.data,
      include: { deductionPolicy: true },
    });

    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "SHIFT_UPDATED",
      targetEntity: "SHIFT",
      targetId: id,
      previousValues: previous,
      newValues: result.data,
      reason: "Owner updated work shift schedule",
    });

    return NextResponse.json({ success: true, shift: updated });
  } catch (error: any) {
    console.error("Update shift error:", error);
    return NextResponse.json({ error: "Failed to update shift" }, { status: 500 });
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
      return NextResponse.json({ error: "Shift ID is required" }, { status: 400 });
    }

    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    const shift = await prisma.shift.findUnique({
      where: { id },
      include: {
        _count: { select: { employees: true, attendanceRecords: true } },
      },
    });

    if (!shift || shift.organizationId !== orgId) {
      return NextResponse.json({ error: "Shift not found" }, { status: 404 });
    }

    if (shift._count.employees > 0) {
      return NextResponse.json(
        { error: `Tidak dapat menghapus shift yang masih memiliki ${shift._count.employees} karyawan aktif` },
        { status: 400 }
      );
    }

    if (shift._count.attendanceRecords > 0) {
      return NextResponse.json(
        { error: `Tidak dapat menghapus shift yang memiliki ${shift._count.attendanceRecords} riwayat presensi historis` },
        { status: 409 }
      );
    }

    await prisma.shift.delete({ where: { id } });

    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "SHIFT_DELETED",
      targetEntity: "SHIFT",
      targetId: id,
      previousValues: shift,
      reason: "Owner deleted work shift schedule",
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.code === "P2003") {
      return NextResponse.json(
        { error: "Tidak dapat menghapus shift karena masih terhubung dengan data presensi atau karyawan." },
        { status: 409 }
      );
    }
    console.error("Delete shift error:", error);
    return NextResponse.json({ error: "Failed to delete shift" }, { status: 500 });
  }
}
