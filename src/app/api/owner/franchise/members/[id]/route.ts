import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireTenantPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const updateMemberSchema = z.object({
  shareAggregateMetrics: z.boolean().optional(),
  status: z.enum(["ACTIVE", "REVOKED"]).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "FRANCHISE_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const { id } = await context.params;

  if (!access.isOwner) {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const membership = await prisma.franchiseMembership.findUnique({
    where: { id },
    include: { network: { select: { ownerOrgId: true } } },
  });
  if (!membership) {
    return NextResponse.json({ error: "Membership not found" }, { status: 404 });
  }

  const isMemberOwner = membership.organizationId === access.organizationId;
  const isNetworkOwner = membership.network.ownerOrgId === access.organizationId;
  if (!isMemberOwner && !isNetworkOwner) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  }

  // Only the member org itself may opt IN to sharing aggregate metrics
  if (parsed.data.shareAggregateMetrics === true && !isMemberOwner) {
    return NextResponse.json(
      { error: "Only the outlet owner can opt in to sharing metrics" },
      { status: 403 }
    );
  }

  const updated = await prisma.franchiseMembership.update({
    where: { id: membership.id },
    data: {
      ...(parsed.data.shareAggregateMetrics !== undefined
        ? { shareAggregateMetrics: parsed.data.shareAggregateMetrics }
        : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
    },
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "FRANCHISE_MEMBERSHIP_UPDATED",
    targetEntity: "FRANCHISE_MEMBERSHIP",
    targetId: updated.id,
    previousValues: {
      status: membership.status,
      shareAggregateMetrics: membership.shareAggregateMetrics,
    },
    newValues: {
      status: updated.status,
      shareAggregateMetrics: updated.shareAggregateMetrics,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ membership: updated });
}
