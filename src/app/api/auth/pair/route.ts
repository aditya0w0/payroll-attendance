import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { parseDeviceNameFromUserAgent } from "@/lib/device-helper";
import { normalizePairingCode } from "@/lib/pairing-code";

export const dynamic = "force-dynamic";

const pairSchema = z.object({
  code: z.string().min(4, "Kode login wajib diisi"),
  deviceFingerprint: z.string().min(6, "Device fingerprint is required"),
  deviceName: z.string().trim().max(120).optional(),
  platform: z.string().trim().max(40).optional(),
});

/**
 * POST /api/auth/pair
 * Passwordless Employee Login & Device Binding via single-use Admin Code or Pairing QR.
 * Handles both first-time onboarding AND phone replacement (revoking old device + passkey).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = pairSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Kode login atau identitas perangkat tidak valid." },
        { status: 400 }
      );
    }

    const normalizedCode = normalizePairingCode(parsed.data.code);
    if (normalizedCode.length < 6) {
      return NextResponse.json(
        { error: "Format kode login tidak valid. Masukkan 8 karakter kode dari Admin atau pindai QR." },
        { status: 400 }
      );
    }

    const cleanFp = parsed.data.deviceFingerprint.trim();
    const ip = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || "AiraPay Mobile";
    const uaInfo = parseDeviceNameFromUserAgent(userAgent);
    const resolvedDeviceName = parsed.data.deviceName?.trim() || uaInfo.deviceName || "AiraPay Mobile";
    const resolvedPlatform = parsed.data.platform?.trim() || uaInfo.platform || "Android";
    const now = new Date();

    const result = await prisma.$transaction(async (tx) => {
      const loginCode = await tx.employeeLoginCode.findUnique({
        where: { code: normalizedCode },
        include: {
          user: {
            include: {
              employeeProfile: true,
              deviceRegistration: true,
            },
          },
        },
      });

      if (!loginCode || loginCode.usedAt || loginCode.expiresAt <= now) {
        return { error: "CODE_INVALID_OR_EXPIRED" as const };
      }

      const user = loginCode.user;
      if (!user || user.role !== "EMPLOYEE" || !user.employeeProfile) {
        return { error: "USER_NOT_EMPLOYEE" as const };
      }
      if (user.status !== "ACTIVE") {
        return { error: "ACCOUNT_INACTIVE" as const };
      }

      // Block shared-phone hijacking: reject if this physical phone is actively bound to a DIFFERENT employee
      const otherBinding = await tx.deviceRegistration.findFirst({
        where: {
          deviceFingerprint: cleanFp,
          isActive: true,
          userId: { not: user.id },
        },
        select: { userId: true },
      });
      if (otherBinding) {
        return { error: "DEVICE_BOUND_TO_OTHER_EMPLOYEE" as const };
      }

      // Atomically consume single-use code (prevents race conditions)
      const consumed = await tx.employeeLoginCode.updateMany({
        where: {
          id: loginCode.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (consumed.count === 0) {
        return { error: "CODE_INVALID_OR_EXPIRED" as const };
      }

      const previousDeviceName = user.deviceRegistration?.deviceName || null;
      const isDeviceSwitch = loginCode.purpose === "DEVICE_SWITCH" || Boolean(user.deviceRegistration);

      // Revoke all previous sessions so old phone is immediately kicked out
      await tx.session.deleteMany({ where: { userId: user.id } });

      // Bind new device; clear any old phone's passkey credential on device switch so old phone can't re-login
      await tx.deviceRegistration.upsert({
        where: { userId: user.id },
        update: {
          deviceFingerprint: cleanFp,
          deviceName: resolvedDeviceName,
          platform: resolvedPlatform,
          isActive: true,
          status: "ACTIVE",
          lastSeenAt: now,
          lastAuthenticatedAt: now,
          ...(isDeviceSwitch
            ? {
                credentialId: null,
                credentialPublicKey: null,
                counter: 0,
                transports: null,
                credentialBackedUp: false,
                assuranceTier: "LEGACY_FINGERPRINT",
              }
            : {}),
        },
        create: {
          userId: user.id,
          deviceFingerprint: cleanFp,
          deviceName: resolvedDeviceName,
          platform: resolvedPlatform,
          isActive: true,
          status: "ACTIVE",
          lastSeenAt: now,
          lastAuthenticatedAt: now,
          assuranceTier: "LEGACY_FINGERPRINT",
        },
      });

      return {
        error: null,
        user,
        purpose: loginCode.purpose,
        previousDeviceName,
      };
    });

    if (result.error === "CODE_INVALID_OR_EXPIRED") {
      return NextResponse.json(
        {
          error: "Kode login tidak valid, sudah digunakan, atau kedaluwarsa. Minta kode baru ke Admin.",
          code: "PAIRING_CODE_INVALID",
        },
        { status: 401 }
      );
    }
    if (result.error === "ACCOUNT_INACTIVE" || result.error === "USER_NOT_EMPLOYEE") {
      return NextResponse.json(
        { error: "Akun karyawan tidak aktif. Hubungi Admin.", code: "ACCOUNT_INACTIVE" },
        { status: 403 }
      );
    }
    if (result.error === "DEVICE_BOUND_TO_OTHER_EMPLOYEE") {
      return NextResponse.json(
        {
          error: "HP ini sudah terdaftar untuk karyawan lain. Hubungi Admin untuk melepas ikatan perangkat lama.",
          code: "DEVICE_BOUND_TO_OTHER",
        },
        { status: 403 }
      );
    }

    const { user, purpose, previousDeviceName } = result;
    const sessionToken = await createSession(user.id, cleanFp);

    await recordAuditLog({
      organizationId: user.organizationId,
      actorId: user.id,
      actorRole: "EMPLOYEE",
      actorName: user.employeeProfile!.fullName,
      action: purpose === "DEVICE_SWITCH" ? "EMPLOYEE_DEVICE_SWITCHED" : "EMPLOYEE_DEVICE_PAIRED",
      targetEntity: "DEVICE_SECURITY",
      targetId: user.employeeProfile!.id,
      newValues: {
        deviceName: resolvedDeviceName,
        platform: resolvedPlatform,
        previousDeviceName,
        purpose,
      },
      ipAddress: ip,
      userAgent,
      reason:
        purpose === "DEVICE_SWITCH"
          ? `Employee switched to new phone (${resolvedDeviceName}) via Admin login code; previous device (${previousDeviceName || "unknown"}) revoked.`
          : `Employee paired device (${resolvedDeviceName}) via Admin onboarding code.`,
    });

    return NextResponse.json({
      success: true,
      message: `Selamat datang, ${user.employeeProfile!.fullName}! Perangkat berhasil ditautkan.`,
      token: sessionToken,
      role: "EMPLOYEE",
      promptPasskeySetup: true,
      user: {
        id: user.id,
        name: user.employeeProfile!.fullName,
        employeeId: user.employeeProfile!.employeeId,
        position: user.employeeProfile!.position,
        role: "EMPLOYEE",
      },
    });
  } catch (error: any) {
    console.error("Employee pair login error:", error);
    return NextResponse.json(
      { error: "Gagal memproses kode login. Silakan coba lagi." },
      { status: 500 }
    );
  }
}
