import crypto from "crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { parseDeviceNameFromUserAgent } from "@/lib/device-helper";
import { normalizePairingCode } from "@/lib/pairing-code";
import { checkEmployeeSeatQuota, checkOrganizationLicense } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const pairSchema = z.object({
  code: z.string().min(3, "Kode login wajib diisi"),
  deviceFingerprint: z.string().min(6, "Device fingerprint is required"),
  deviceName: z.string().trim().max(120).optional(),
  platform: z.string().trim().max(40).optional(),
  fullName: z.string().trim().min(2).max(80).optional(),
  position: z.string().trim().max(60).optional(),
  shiftId: z.string().trim().optional(),
});

function isAttendanceKioskQr(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.includes('"t"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.t === "string" && !parsed.c) return true;
    } catch {}
  }
  // Signed dynamic attendance QR tokens look like `<hex>.<base64url>` (~50+ chars, not a URL)
  if (!/^https?:\/\//i.test(trimmed) && trimmed.includes(".") && trimmed.length >= 36) {
    return true;
  }
  return false;
}

function extractRawJoinCodeCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      const q = u.searchParams.get("code") || u.searchParams.get("joinCode");
      if (q) return q.trim().toUpperCase();
    } catch {}
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed?.joinCode === "string") return parsed.joinCode.trim().toUpperCase();
    } catch {}
  }
  return trimmed.toUpperCase();
}

/**
 * POST /api/auth/pair
 * Unified Passwordless Employee Auth for Native Mobile:
 * 1. Single-use Employee Pairing Code (Onboarding or Phone-Switch from Admin) -> binds & signs in immediately
 * 2. Store Join Code / Invite QR (Organization.joinCode) ->
 *    - Step 1 (no fullName): returns { requiresProfile: true, organization, shifts, joinCode }
 *    - Step 2 (with fullName): registers new employee passwordlessly, binds phone & signs in immediately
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

    if (isAttendanceKioskQr(parsed.data.code)) {
      return NextResponse.json(
        {
          error:
            "Ini adalah QR Presensi Kiosk. Untuk masuk/daftar pertama kali, pindai QR Invite Toko atau Kode Login dari menu Karyawan di Zulkan Admin.",
          code: "ATTENDANCE_QR_ON_LOGIN",
        },
        { status: 400 }
      );
    }

    const normalizedCode = normalizePairingCode(parsed.data.code);
    const rawJoinCandidate = extractRawJoinCodeCandidate(parsed.data.code);
    const cleanFp = parsed.data.deviceFingerprint.trim();
    const ip = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || "Zulkan Mobile";
    const uaInfo = parseDeviceNameFromUserAgent(userAgent);
    const resolvedDeviceName = parsed.data.deviceName?.trim() || uaInfo.deviceName || "Zulkan Mobile";
    const resolvedPlatform = parsed.data.platform?.trim() || uaInfo.platform || "Android";
    const now = new Date();

    // =========================================================================
    // PATH A: Check Single-Use Employee Pairing Code (Onboarding / Phone Switch)
    // =========================================================================
    const existingPairingRecord =
      normalizedCode.length >= 6
        ? await prisma.employeeLoginCode.findUnique({
            where: { code: normalizedCode },
            select: {
              id: true,
              usedAt: true,
              expiresAt: true,
              user: { select: { organizationId: true } },
            },
          })
        : null;

    if (existingPairingRecord) {
      const pairingLicenseCheck = await checkOrganizationLicense(
        existingPairingRecord.user?.organizationId
      );
      if (!pairingLicenseCheck.ok) {
        return NextResponse.json(
          { error: pairingLicenseCheck.message, code: `LICENSE_${pairingLicenseCheck.status}` },
          { status: 403 }
        );
      }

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

        // Block shared-phone hijacking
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

        await tx.session.deleteMany({ where: { userId: user.id } });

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
            error: "Kode login sudah digunakan atau kedaluwarsa. Minta kode baru ke Admin.",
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
          email: user.email,
          username: user.username,
          name: user.employeeProfile!.fullName,
          employeeId: user.employeeProfile!.employeeId,
          position: user.employeeProfile!.position,
          role: "EMPLOYEE",
        },
      });
    }

    // =========================================================================
    // PATH B: Store Invite QR / Join Code (Self-Register New Employee Passwordlessly!)
    // =========================================================================
    const upperRawJoin = rawJoinCandidate.toUpperCase();
    const upperNormalized = normalizedCode.toUpperCase();
    const joinCandidates =
      upperNormalized.length >= 4 && upperNormalized !== upperRawJoin
        ? [upperRawJoin, upperNormalized]
        : [upperRawJoin];

    const org = await prisma.organization.findFirst({
      where: {
        joinCode: { in: joinCandidates },
      },
      include: {
        shifts: {
          orderBy: { createdAt: "asc" },
          select: { id: true, name: true, startTime: true, endTime: true },
        },
      },
    });

    if (org) {
      // Enforce workspace license status + active employee seat quota for both Step 1 & Step 2
      const seatCheck = await checkEmployeeSeatQuota(org.id);
      if (!seatCheck.ok) return seatCheck.response;

      // Step 1: Valid Store Invite QR / Join Code — prompt employee for Name + Position only (zero password!)
      if (!parsed.data.fullName) {
        return NextResponse.json({
          success: true,
          requiresProfile: true,
          joinCode: org.joinCode,
          organization: {
            id: org.id,
            name: org.name,
            locationLabel: org.locationLabel,
          },
          shifts: org.shifts,
        });
      }

      // Step 2: Register new employee passwordlessly & bind this physical phone
      const otherBinding = await prisma.deviceRegistration.findFirst({
        where: {
          deviceFingerprint: cleanFp,
          isActive: true,
        },
        select: { userId: true },
      });
      if (otherBinding) {
        return NextResponse.json(
          {
            error: "HP ini sudah terikat ke akun karyawan lain. Gunakan Passkey atau minta Kode Ganti HP ke Admin.",
            code: "DEVICE_BOUND_TO_OTHER",
          },
          { status: 403 }
        );
      }

      const fullName = parsed.data.fullName.trim();
      const position = parsed.data.position?.trim() || null;
      const suffix = crypto.randomBytes(3).toString("hex");
      const slugBase =
        fullName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ".")
          .replace(/^\.+|\.+$/g, "")
          .slice(0, 20) || "staff";
      const username = `${slugBase}.${suffix}`;
      const email = `${username}@employee.airapay.internal`;
      const employeeCode = `EMP-${suffix.toUpperCase()}`;
      // Non-matching placeholder avoids ~100ms blocking bcrypt CPU on passwordless device-bound accounts
      const passwordHash = "$2a$10$passwordless.device.bound.placeholder.hash.disabled.x";

      const createdUser = await prisma.$transaction(async (tx) => {
        let targetShiftId =
          (parsed.data.shiftId && org.shifts.find((s) => s.id === parsed.data.shiftId)?.id) ||
          org.shifts[0]?.id;

        if (!targetShiftId) {
          const policy = await tx.deductionPolicy.create({
            data: {
              organizationId: org.id,
              name: "Standard Policy",
              mode: "PER_MINUTE",
              rate: 500,
              gracePeriodMinutes: 10,
              maxDeductionPercent: 100,
            },
          });
          const defaultShift = await tx.shift.create({
            data: {
              organizationId: org.id,
              name: "Shift Pagi",
              startTime: "08:00",
              endTime: "17:00",
              deductionPolicyId: policy.id,
            },
          });
          targetShiftId = defaultShift.id;
        }

        const defaultBranch =
          typeof tx.branch?.findFirst === "function"
            ? await tx.branch.findFirst({
                where: { organizationId: org.id, isActive: true },
                orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
                select: { id: true },
              })
            : null;

        const user = await tx.user.create({
          data: {
            organizationId: org.id,
            email,
            username,
            passwordHash,
            role: "EMPLOYEE",
            status: "ACTIVE",
            employeeProfile: {
              create: {
                organizationId: org.id,
                branchId: defaultBranch?.id ?? null,
                employeeId: employeeCode,
                fullName,
                position,
                dailySalary: 150000,
                shiftId: targetShiftId,
                employmentStatus: "PERMANENT",
              },
            },
            deviceRegistration: {
              create: {
                deviceFingerprint: cleanFp,
                deviceName: resolvedDeviceName,
                platform: resolvedPlatform,
                isActive: true,
                status: "ACTIVE",
                lastSeenAt: now,
                lastAuthenticatedAt: now,
                assuranceTier: "LEGACY_FINGERPRINT",
              },
            },
          },
          include: { employeeProfile: true },
        });

        if (user.employeeProfile) {
          await tx.employeeSalaryHistory.create({
            data: {
              employeeId: user.employeeProfile.id,
              previousSalary: 0,
              newSalary: 150000,
              reason: "Initial self-registration via Store Join QR",
              changedByUserId: user.id,
            },
          });
        }

        return user;
      });

      const sessionToken = await createSession(createdUser.id, cleanFp);

      await recordAuditLog({
        organizationId: org.id,
        actorId: createdUser.id,
        actorRole: "EMPLOYEE",
        actorName: fullName,
        action: "EMPLOYEE_SELF_REGISTERED",
        targetEntity: "EMPLOYEE",
        targetId: createdUser.employeeProfile!.id,
        newValues: {
          fullName,
          position,
          employeeId: employeeCode,
          deviceName: resolvedDeviceName,
          platform: resolvedPlatform,
          via: "NATIVE_STORE_JOIN_QR",
        },
        ipAddress: ip,
        userAgent,
        reason: `New employee (${fullName}) self-registered passwordlessly via Store Join Code (${org.joinCode}).`,
      });

      return NextResponse.json({
        success: true,
        message: `Berhasil bergabung ke ${org.name}! Selamat datang, ${fullName}.`,
        token: sessionToken,
        role: "EMPLOYEE",
        promptPasskeySetup: true,
        user: {
          id: createdUser.id,
          email: createdUser.email,
          username: createdUser.username,
          name: fullName,
          employeeId: employeeCode,
          position,
          role: "EMPLOYEE",
        },
      });
    }

    return NextResponse.json(
      {
        error: "Kode tidak ditemukan, sudah digunakan, atau kedaluwarsa. Pastikan Anda memindai QR Invite Toko atau Kode Login dari Admin.",
        code: "PAIRING_CODE_INVALID",
      },
      { status: 401 }
    );
  } catch (error: any) {
    console.error("Employee pair login error:", error);
    return NextResponse.json(
      { error: "Gagal memproses kode login. Silakan coba lagi." },
      { status: 500 }
    );
  }
}
