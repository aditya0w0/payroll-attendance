import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { requireBranchAccess, requireTenantPermission } from "@/lib/rbac";
import { generateKioskDisplayToken } from "@/lib/kiosk-token";

export const dynamic = "force-dynamic";

const createTokenSchema = z.object({
  label: z.string().trim().min(2, "Nama perangkat display minimal 2 karakter").max(80),
  branchId: z.string().trim().min(1).nullable().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requireTenantPermission(req, "DASHBOARD_VIEW", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;

  const orgId = auth.access.organizationId;
  const branchFilter =
    auth.access.branchIds !== null
      ? { OR: [{ branchId: null }, { branchId: { in: auth.access.branchIds } }] }
      : {};

  const tokens = await prisma.kioskDisplayToken.findMany({
    where: {
      organizationId: orgId,
      ...branchFilter,
    },
    select: {
      id: true,
      label: true,
      codePrefix: true,
      branchId: true,
      isActive: true,
      lastSeenAt: true,
      createdAt: true,
      revokedAt: true,
      branch: {
        select: { id: true, name: true },
      },
    },
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
    take: 50,
  });

  return NextResponse.json({ tokens });
}

export async function POST(req: NextRequest) {
  const auth = await requireTenantPermission(req, "OFFICE_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => null);
    const parsed = createTokenSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Data perangkat display tidak valid.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const orgId = auth.access.organizationId;
    const requestedBranchId = parsed.data.branchId ?? null;
    if (requestedBranchId) {
      const bc = requireBranchAccess(auth.access, requestedBranchId);
      if (!bc.ok) return bc.response;
      const validBranch = await prisma.branch.findFirst({
        where: { id: requestedBranchId, organizationId: orgId },
        select: { id: true },
      });
      if (!validBranch) {
        return NextResponse.json({ error: "Cabang tidak ditemukan." }, { status: 404 });
      }
    } else if (auth.access.branchIds !== null) {
      return NextResponse.json(
        { error: "Pilih cabang yang berada dalam wewenang Anda." },
        { status: 403 }
      );
    }

    const { plainToken, tokenHash, codePrefix } = generateKioskDisplayToken();

    const created = await prisma.kioskDisplayToken.create({
      data: {
        organizationId: orgId,
        branchId: requestedBranchId,
        label: parsed.data.label,
        tokenHash,
        codePrefix,
        isActive: true,
        createdByUserId: auth.access.userId,
      },
      select: {
        id: true,
        label: true,
        codePrefix: true,
        branchId: true,
        isActive: true,
        createdAt: true,
        branch: { select: { id: true, name: true } },
      },
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: auth.access.userId,
      actorRole: auth.access.role,
      actorName: auth.access.username,
      action: "KIOSK_DISPLAY_TOKEN_CREATED",
      targetEntity: "KIOSK_DISPLAY",
      targetId: created.id,
      newValues: { label: created.label, codePrefix: created.codePrefix, branchId: created.branchId },
      reason: "Owner paired a dedicated read-only QR kiosk display",
    });

    const origin = new URL(req.url).origin;
    const kioskUrl = `${origin}/kiosk?token=${encodeURIComponent(plainToken)}`;
    const pairingPayload = JSON.stringify({
      type: "AIRAPAY_KIOSK_PAIR",
      serverUrl: origin,
      token: plainToken,
      label: created.label,
    });

    return NextResponse.json({
      success: true,
      display: created,
      token: plainToken,
      kioskUrl,
      pairingPayload,
    });
  } catch (error) {
    console.error("Create kiosk display token error:", error);
    return NextResponse.json({ error: "Gagal membuat token display QR." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireTenantPermission(req, "OFFICE_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;

  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Display token ID wajib diisi." }, { status: 400 });
  }

  const orgId = auth.access.organizationId;
  const existing = await prisma.kioskDisplayToken.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, label: true, codePrefix: true, branchId: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "Token display QR tidak ditemukan." }, { status: 404 });
  }
  if (existing.branchId) {
    const bc = requireBranchAccess(auth.access, existing.branchId);
    if (!bc.ok) return bc.response;
  } else if (auth.access.branchIds !== null) {
    return NextResponse.json(
      { error: "Anda tidak memiliki izin mencabut token display seluruh organisasi." },
      { status: 403 }
    );
  }

  await prisma.kioskDisplayToken.update({
    where: { id: existing.id },
    data: { isActive: false, revokedAt: new Date() },
  });

  await recordAuditLog({
    organizationId: orgId,
    actorId: auth.access.userId,
    actorRole: auth.access.role,
    actorName: auth.access.username,
    action: "KIOSK_DISPLAY_TOKEN_REVOKED",
    targetEntity: "KIOSK_DISPLAY",
    targetId: existing.id,
    previousValues: { label: existing.label, codePrefix: existing.codePrefix },
    reason: "Owner revoked QR kiosk display token",
  });

  return NextResponse.json({ success: true });
}
