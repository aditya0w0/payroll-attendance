import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { resolveAdminAccessForUser } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const setPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(8, "Password minimal 8 karakter.")
    .max(128, "Password maksimal 128 karakter."),
});

/**
 * Allows an authenticated Owner or delegated Manager (including Google-only Owners)
 * to set or rotate a local password for standalone Kiosk pairing & unpair verification.
 */
export async function POST(req: Request) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const access = await resolveAdminAccessForUser(current.user);
  if (!access) {
    return NextResponse.json({ error: "Admin authorization required" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = setPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Password tidak valid." },
      { status: 400 }
    );
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);

  await prisma.user.update({
    where: { id: access.userId },
    data: { passwordHash },
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "ADMIN_PASSWORD_UPDATED",
    targetEntity: "USER",
    targetId: access.userId,
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
    reason: "Owner/Admin configured local password for Kiosk & credential authentication",
  });

  return NextResponse.json({
    success: true,
    message: "Password berhasil diperbarui.",
  });
}
