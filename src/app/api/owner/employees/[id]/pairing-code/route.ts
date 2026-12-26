import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireBranchAccess, requireTenantPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { issueEmployeePairingCode, type PairingPurpose } from "@/lib/pairing-code";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  purpose: z.enum(["ONBOARDING", "DEVICE_SWITCH"]).optional(),
});

/**
 * POST /api/owner/employees/[id]/pairing-code
 * Issues a single-use passwordless login code + QR for an employee:
 * - ONBOARDING (24h TTL): first-time setup after manual creation
 * - DEVICE_SWITCH (15m TTL): employee changed phones and asked Admin for a login code
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "EMPLOYEES_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  const { access } = auth;

  try {
    const { id } = await context.params;
    const orgId = access.organizationId;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(rawBody);

    const employee = await prisma.employeeProfile.findFirst({
      where: {
        organizationId: orgId,
        OR: [{ id }, { userId: id }],
      },
      include: {
        user: {
          include: { deviceRegistration: true },
        },
      },
    });

    if (!employee) {
      return NextResponse.json({ error: "Employee not found in workspace" }, { status: 404 });
    }

    const branchCheck = requireBranchAccess(access, employee.branchId);
    if (!branchCheck.ok) return branchCheck.response;

    if (employee.user.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Akun karyawan tidak aktif. Aktifkan akun terlebih dahulu sebelum membuat kode login." },
        { status: 403 }
      );
    }

    const hasBoundDevice = Boolean(employee.user.deviceRegistration?.isActive);
    const purpose: PairingPurpose =
      parsed.success && parsed.data.purpose
        ? parsed.data.purpose
        : hasBoundDevice
        ? "DEVICE_SWITCH"
        : "ONBOARDING";

    const pairingCode = await prisma.$transaction((tx) =>
      issueEmployeePairingCode(tx, {
        organizationId: orgId,
        userId: employee.userId,
        issuedByUserId: access.userId,
        purpose,
      })
    );

    const ip = extractTrustedClientIp(req);
    await recordAuditLog({
      organizationId: orgId,
      actorId: access.userId,
      actorRole: access.role,
      actorName: access.username,
      action: "EMPLOYEE_PAIRING_CODE_ISSUED",
      targetEntity: "DEVICE_SECURITY",
      targetId: employee.id,
      newValues: {
        employeeName: employee.fullName,
        employeeId: employee.employeeId,
        purpose: pairingCode.purpose,
        expiresAt: pairingCode.expiresAt,
      },
      ipAddress: ip,
      reason:
        purpose === "DEVICE_SWITCH"
          ? `Admin issued 15-minute phone-switch login code for ${employee.fullName}`
          : `Admin issued onboarding login code for ${employee.fullName}`,
    });

    return NextResponse.json({
      success: true,
      employee: {
        id: employee.id,
        fullName: employee.fullName,
        employeeId: employee.employeeId,
        position: employee.position,
      },
      pairingCode,
    });
  } catch (error: any) {
    console.error("Issue employee pairing code error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to generate employee login code" },
      { status: 500 }
    );
  }
}
