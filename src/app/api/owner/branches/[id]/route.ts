import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireBranchAccess, requireTenantPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const updateBranchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().max(200).nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "BRANCHES_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const { id } = await context.params;

  const branchCheck = requireBranchAccess(access, id);
  if (!branchCheck.ok) return branchCheck.response;

  const existing = await prisma.branch.findFirst({
    where: { id, organizationId: access.organizationId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Branch not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateBranchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (existing.isDefault && parsed.data.isActive === false) {
    return NextResponse.json(
      { error: "Default headquarters branch cannot be deactivated" },
      { status: 400 }
    );
  }

  const updated = await prisma.branch.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.address !== undefined ? { address: parsed.data.address } : {}),
      ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
    },
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "BRANCH_UPDATED",
    targetEntity: "BRANCH",
    targetId: updated.id,
    previousValues: { name: existing.name, address: existing.address, isActive: existing.isActive },
    newValues: { name: updated.name, address: updated.address, isActive: updated.isActive },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ branch: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "BRANCHES_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const { id } = await context.params;

  if (access.scopeType !== "ORGANIZATION") {
    return NextResponse.json(
      { error: "Organization-wide scope required to delete branches" },
      { status: 403 }
    );
  }

  const existing = await prisma.branch.findFirst({
    where: { id, organizationId: access.organizationId },
    include: { _count: { select: { employees: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "Branch not found" }, { status: 404 });
  }
  if (existing.isDefault) {
    return NextResponse.json(
      { error: "Default headquarters branch cannot be deleted" },
      { status: 400 }
    );
  }
  if (existing._count.employees > 0) {
    return NextResponse.json(
      { error: "Reassign employees before deleting this branch" },
      { status: 409 }
    );
  }

  await prisma.branch.delete({ where: { id: existing.id } });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "BRANCH_DELETED",
    targetEntity: "BRANCH",
    targetId: existing.id,
    previousValues: { name: existing.name, code: existing.code },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ success: true });
}
