import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { ensureOwnerOrganization, provisionGoogleOwnerInTx } from "@/lib/tenant";
import { normalizeActivationCode, verifyActivationToken } from "@/lib/owner-activation";
import { extractTrustedClientIp } from "@/lib/client-ip";
import {
  hashLicenseCode,
  LicenseError,
  redeemTenantLicenseKeyAtomic,
} from "@/lib/licensing";

export const dynamic = "force-dynamic";

const activateSchema = z.object({
  activationToken: z.string().min(20, "Activation session expired. Please sign in with Google again."),
  activationCode: z.string().min(4, "Activation code is required"),
  deviceName: z.string().optional().default("AiraPay Admin Desktop"),
});

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = activateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Kode aktivasi tidak valid.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { activationToken, activationCode, deviceName } = parsed.data;
    const verified = verifyActivationToken(activationToken);
    if (!verified) {
      return NextResponse.json(
        {
          error:
            "Sesi aktivasi Google telah kedaluwarsa. Silakan klik Lanjutkan dengan Google lagi.",
        },
        { status: 401 }
      );
    }

    const cleanCode = normalizeActivationCode(activationCode);
    const normalizedEmail = verified.email.toLowerCase();
    const now = new Date();

    // Check if account already exists (e.g., race or already activated)
    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { employeeProfile: true },
    });

    if (existingUser) {
      return NextResponse.json(
        {
          error:
            "Akun Google ini sudah terdaftar. Silakan masuk langsung menggunakan tombol Lanjutkan dengan Google.",
        },
        { status: 409 }
      );
    }

    const ip = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || deviceName;

    // 1. Unified Key License check: accept AIRA-XXXX-XXXX-XXXX keys generated from Desktop "Key License" tab
    if (typeof prisma.tenantLicenseKey?.findUnique === "function") {
      const matchedKey = await prisma.tenantLicenseKey.findUnique({
        where: { keyHash: hashLicenseCode(cleanCode) },
        select: { id: true, label: true },
      });

      if (matchedKey) {
        const businessName =
          matchedKey.label?.trim() ||
          (verified.name?.trim()
            ? `${verified.name.trim()}'s Workspace`
            : `${normalizedEmail.split("@")[0]} Workspace`);

        const redeemed = await redeemTenantLicenseKeyAtomic({
          licenseKey: cleanCode,
          businessName,
          ownerEmail: normalizedEmail,
          ownerName: verified.name ?? undefined,
          mode: "DESKTOP_GOOGLE",
          ipAddress: ip,
          userAgent,
        });

        const token = await createSession(redeemed.owner.id, "tauri_admin_desktop");

        return NextResponse.json({
          success: true,
          token,
          user: {
            id: redeemed.owner.id,
            email: redeemed.owner.email,
            username: redeemed.owner.username,
            role: redeemed.owner.role,
            name: verified.name || redeemed.owner.username,
            picture: verified.picture || null,
          },
        });
      }
    }

    // 2. Fallback to legacy OwnerInviteCode table for backward compatibility
    const provisioned = await prisma.$transaction(async (tx) => {
      const invite = await tx.ownerInviteCode.findFirst({
        where: { code: { equals: cleanCode, mode: "insensitive" } },
      });

      if (!invite || !invite.isActive) {
        throw new Error("INVITE_INVALID");
      }
      if (invite.expiresAt && invite.expiresAt < now) {
        throw new Error("INVITE_EXPIRED");
      }
      if (invite.usedCount >= invite.maxUses) {
        throw new Error("INVITE_USED");
      }

      const claimed = await tx.ownerInviteCode.updateMany({
        where: {
          id: invite.id,
          isActive: true,
          usedCount: invite.usedCount,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        data: {
          usedCount: { increment: 1 },
          claimedByEmail: normalizedEmail,
          claimedAt: now,
        },
      });

      if (claimed.count === 0) {
        throw new Error("INVITE_RACE");
      }

      const createdUser = await provisionGoogleOwnerInTx(tx, {
        email: normalizedEmail,
        name: verified.name ?? undefined,
      });

      if (createdUser.organizationId) {
        await tx.ownerInviteCode.update({
          where: { id: invite.id },
          data: { organizationId: createdUser.organizationId },
        });
      }

      return { user: createdUser, invite };
    });

    const { user, invite } = provisioned;

    const token = await createSession(user.id, "tauri_admin_desktop");

    await recordAuditLog({
      organizationId: user.organizationId,
      actorId: user.id,
      actorRole: "OWNER",
      actorName: verified.name || user.username,
      action: "OWNER_LICENSE_ACTIVATED",
      targetEntity: "ORGANIZATION",
      targetId: user.organizationId ?? user.id,
      newValues: {
        email: user.email,
        inviteCode: invite.code,
        label: invite.label,
      },
      ipAddress: ip,
      userAgent,
      reason: `Workspace activated with license code ${invite.code}`,
    });

    return NextResponse.json({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: user.role,
        name: verified.name || user.username,
        picture: verified.picture || null,
      },
    });
  } catch (error: any) {
    if (error instanceof LicenseError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error?.message === "INVITE_INVALID") {
      return NextResponse.json(
        { error: "Kode aktivasi tidak ditemukan atau sudah dinonaktifkan." },
        { status: 403 }
      );
    }
    if (error?.message === "INVITE_EXPIRED") {
      return NextResponse.json(
        { error: "Kode aktivasi ini sudah kedaluwarsa. Hubungi tim AiraPay." },
        { status: 403 }
      );
    }
    if (error?.message === "INVITE_USED") {
      return NextResponse.json({ error: "Kode aktivasi ini sudah digunakan." }, { status: 403 });
    }
    if (error?.message === "INVITE_RACE" || error?.code === "P2002") {
      return NextResponse.json(
        { error: "Kode aktivasi baru saja diklaim atau email sudah terdaftar." },
        { status: 409 }
      );
    }
    console.error("Owner activation error:", error);
    return NextResponse.json(
      { error: "Gagal mengaktifkan workspace. Silakan coba lagi." },
      { status: 500 }
    );
  }
}
