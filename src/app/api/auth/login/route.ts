import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession, enforceSingleDevicePolicy } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { ensureOwnerOrganization } from "@/lib/tenant";
import { checkOrganizationLicense, resolveAdminAccessForUser } from "@/lib/rbac";

const loginSchema = z.object({
  identifier: z.string().min(1, "Email or username is required"),
  password: z.string().min(1, "Password is required"),
  deviceFingerprint: z.string().optional().default("browser_terminal_default"),
  deviceName: z.string().optional().default("Web Browser"),
  publicKey: z.string().optional().nullable(),
});

// In-memory rate limiting map for login attempts (IP + identifier), bounded to prevent OOM
const failedLoginAttempts = new Map<string, { attempts: number; lockoutUntil: number }>();
const MAX_LOGIN_FAILURES = 10;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes lockout
const MAX_RATE_LIMIT_ENTRIES = 5000;

function recordFailedAttempt(key: string, attempts: number, lockoutUntil: number) {
  if (failedLoginAttempts.size >= MAX_RATE_LIMIT_ENTRIES) {
    const firstKey = failedLoginAttempts.keys().next().value;
    if (firstKey) failedLoginAttempts.delete(firstKey);
  }
  failedLoginAttempts.set(key, { attempts, lockoutUntil });
}

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }
    const result = loginSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: "Validation failed", details: result.error.flatten() },
        { status: 400 }
      );
    }

    const { identifier, password, deviceFingerprint, deviceName, publicKey } = result.data;
    const ip = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || "Unknown Device";
    const rateLimitKey = `${ip}:${identifier.toLowerCase()}`;
    const nowMs = Date.now();

    // Check rate limit status
    const failureRecord = failedLoginAttempts.get(rateLimitKey);
    if (failureRecord && failureRecord.lockoutUntil > nowMs) {
      const waitSeconds = Math.ceil((failureRecord.lockoutUntil - nowMs) / 1000);
      return NextResponse.json(
        {
          error: `Too many failed login attempts. Account temporarily throttled for security. Please retry in ${waitSeconds}s.`,
        },
        { status: 429 }
      );
    }

    // 1. Find user by email or username
    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier.toLowerCase() }, { username: identifier.toLowerCase() }],
      },
      include: {
        employeeProfile: true,
        deviceRegistration: true,
      },
    });

    if (!user) {
      const currentFailures = (failureRecord?.attempts || 0) + 1;
      const lockoutUntil = currentFailures >= MAX_LOGIN_FAILURES ? nowMs + LOCKOUT_DURATION_MS : 0;
      recordFailedAttempt(rateLimitKey, currentFailures, lockoutUntil);

      return NextResponse.json(
        { error: "Invalid credentials. Please check your username/email and password." },
        { status: 401 }
      );
    }

    // 2. Validate password
    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      const currentFailures = (failureRecord?.attempts || 0) + 1;
      const lockoutUntil = currentFailures >= MAX_LOGIN_FAILURES ? nowMs + LOCKOUT_DURATION_MS : 0;
      recordFailedAttempt(rateLimitKey, currentFailures, lockoutUntil);

      await recordAuditLog({
        organizationId: user.organizationId,
        actorId: user.id,
        actorRole: user.role,
        actorName: user.employeeProfile?.fullName || user.username,
        action: "AUTH_LOGIN_FAILED_PASSWORD",
        targetEntity: "USER",
        targetId: user.id,
        ipAddress: ip,
        userAgent,
        reason: `Incorrect password attempt (${currentFailures}/${MAX_LOGIN_FAILURES})`,
      });

      return NextResponse.json(
        { error: "Invalid credentials. Please check your username/email and password." },
        { status: 401 }
      );
    }

    // Reset login failures on success
    failedLoginAttempts.delete(rateLimitKey);

    if (user.status !== "ACTIVE") {
      return NextResponse.json(
        { error: `Account is ${user.status.toLowerCase()}. Please contact the system administrator.` },
        { status: 403 }
      );
    }

    // 2.5 Ensure OWNER accounts are always bound to an isolated tenant organization
    let resolvedOrgId = user.organizationId;
    if (user.role === "OWNER" && !resolvedOrgId) {
      resolvedOrgId = await ensureOwnerOrganization(user.id, user.username);
    }

    // 2.6 Verify MANAGER assignment and enforce workspace license status
    if (user.role === "MANAGER") {
      const access = await resolveAdminAccessForUser(user);
      if (!access) {
        return NextResponse.json(
          { error: "Akses Manager tidak aktif atau telah dicabut." },
          { status: 403 }
        );
      }
    }

    const licenseCheck = await checkOrganizationLicense(resolvedOrgId);
    if (!licenseCheck.ok) {
      return NextResponse.json(
        { error: licenseCheck.message, code: `LICENSE_${licenseCheck.status}` },
        { status: 403 }
      );
    }

    // 3. Enforce Single-Device Policy for Employee accounts
    if (user.role === "EMPLOYEE") {
      const existingDevice = user.deviceRegistration;

      // Block password auto-rebinding when Owner explicitly REVOKED the employee's device
      if (existingDevice && existingDevice.status === "REVOKED" && !existingDevice.isActive) {
        const approvedUnlock = await prisma.deviceUnlockRequest.findFirst({
          where: {
            userId: user.id,
            status: "APPROVED",
            expiresAt: { gt: new Date() },
          },
          orderBy: { resolvedAt: "desc" },
        });
        if (!approvedUnlock) {
          return NextResponse.json(
            {
              error: "DEVICE_ACCESS_REVOKED",
              message:
                "Akses perangkat Anda telah dicabut oleh Owner. Hubungi Owner untuk persetujuan aktivasi ulang perangkat.",
            },
            { status: 403 }
          );
        }
      }

      // Strict Single-Device Auto-Binding ONLY on genuine First Login or Owner-Approved Replacement
      if (!existingDevice || (!existingDevice.isActive && existingDevice.status !== "REVOKED")) {
        const platform = userAgent.includes("iPhone") ? "iOS" : userAgent.includes("Android") ? "Android" : "Web";
        const cleanDeviceName =
          deviceName && deviceName !== "Web Browser"
            ? deviceName
            : userAgent.includes("iPhone")
            ? "Apple iPhone"
            : userAgent.includes("Android")
            ? "Android Mobile"
            : "Workstation Browser";
        const boundFp =
          deviceFingerprint && deviceFingerprint !== "browser_terminal_default"
            ? deviceFingerprint
            : `fp_${user.id.substring(0, 8)}_${Date.now()}`;

        // Atomically bind first device inside a transaction (prevents dual first-login overwrite race)
        let boundAtomically = false;
        await prisma.$transaction(async (tx) => {
          if (typeof tx.$executeRaw === "function") {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dev_bind:${user.id}`}))`;
          }
          const liveDev = await tx.deviceRegistration.findUnique({ where: { userId: user.id } });
          if (liveDev && liveDev.isActive) {
            return; // Another concurrent login already bound a device
          }
          if (liveDev && liveDev.status === "REVOKED") {
            return;
          }
          await tx.deviceRegistration.upsert({
            where: { userId: user.id },
            create: {
              userId: user.id,
              deviceFingerprint: boundFp,
              deviceName: cleanDeviceName,
              platform,
              isActive: true,
              status: "ACTIVE",
              lastSeenAt: new Date(),
            },
            update: {
              deviceFingerprint: boundFp,
              deviceName: cleanDeviceName,
              platform,
              isActive: true,
              status: "ACTIVE",
              lastSeenAt: new Date(),
            },
          });
          boundAtomically = true;
        });

        if (boundAtomically) {
          const sessionToken = await createSession(user.id, boundFp);
          const wantsBearer =
            req.headers.get("x-client-auth")?.toLowerCase() === "bearer" ||
            /^AiraPay(AdminDesktop|EmployeeFlutter)\//i.test(userAgent);

          await recordAuditLog({
            organizationId: user.organizationId,
            actorId: user.id,
            actorRole: user.role,
            actorName: user.employeeProfile?.fullName || user.username,
            action: "DEVICE_BOUND_ON_FIRST_LOGIN",
            targetEntity: "DEVICE_SECURITY",
            targetId: user.id,
            newValues: { deviceFingerprint: boundFp, deviceName: cleanDeviceName, platform },
            ipAddress: ip,
            userAgent,
            reason: "Employee single device registration bound upon login. Multi-login strictly locked to this physical terminal.",
          });

          return NextResponse.json({
            success: true,
            ...(wantsBearer ? { token: sessionToken } : {}),
            role: user.role,
            redirectUrl: "/employee",
            message: "Login berhasil. Perangkat ini telah terdaftar sebagai satu-satunya perangkat resmi akun Anda.",
            user: {
              id: user.id,
              email: user.email,
              username: user.username,
              role: user.role,
              name: user.employeeProfile?.fullName || user.username,
            },
          });
        }
      }

      const deviceCheck = await enforceSingleDevicePolicy(
        user,
        deviceFingerprint,
        deviceName,
        publicKey,
        ip,
        userAgent
      );

      if (!deviceCheck.allowed) {
        if (deviceCheck.requiresWebAuthn) {
          return NextResponse.json(
            {
              requiresWebAuthn: true,
              message: "Biometric Passkey required to verify registered device and re-hydrate session.",
              userId: user.id,
              boundDeviceName: deviceCheck.boundDeviceName,
              assuranceTier: deviceCheck.assuranceTier,
            },
            { status: 200 }
          );
        }

        return NextResponse.json(
          {
            error: "DEVICE_NOT_AUTHORIZED",
            message: `Akses ditolak: Percobaan multi-login terdeteksi. Akun ini telah terikat pada perangkat resmi lain (${deviceCheck.boundDeviceName || "Perangkat Resmi"}). Multi-login dilarang dan wajib di-reset via Admin.`,
            requestCode: deviceCheck.requestCode,
            boundDeviceName: deviceCheck.boundDeviceName,
            attemptedDeviceName: deviceCheck.attemptedDeviceName,
          },
          { status: 423 } // 423 Locked
        );
      }
    }

    // 4. Create authoritative server session
    const sessionToken = await createSession(user.id, deviceFingerprint);
    const wantsBearer =
      req.headers.get("x-client-auth")?.toLowerCase() === "bearer" ||
      /^AiraPay(AdminDesktop|EmployeeFlutter)\//i.test(userAgent);

    await recordAuditLog({
      organizationId: resolvedOrgId,
      actorId: user.id,
      actorRole: user.role,
      actorName: user.employeeProfile?.fullName || user.username,
      action: "AUTH_LOGIN_SUCCESS",
      targetEntity: "SESSION",
      targetId: user.id,
      newValues: { deviceFingerprint, deviceName },
      ipAddress: ip,
      userAgent,
      reason: "Successful login session established",
    });

    return NextResponse.json({
      success: true,
      ...(wantsBearer ? { token: sessionToken } : {}),
      role: user.role,
      redirectUrl: user.role === "OWNER" || user.role === "MANAGER" ? "/owner" : "/employee",
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: user.role,
        name: user.employeeProfile?.fullName || user.username,
      },
    });
  } catch (error: any) {
    console.error("Login API error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
