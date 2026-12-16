import crypto from "crypto";
import { cookies } from "next/headers";
import { prisma } from "./db";

export const SESSION_COOKIE_NAME = "payroll_auth_token";
export const SESSION_TTL_DAYS = 30;
const SESSION_COOKIE_REGEX = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`);

/**
 * Creates an authoritative server-side session and sets secure HTTP-only cookie.
 */
export async function createSession(userId: string, deviceFingerprint?: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");

  // Fetch user role to determine session policy
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });

  // Strict Enterprise Single-Device Security for Employees:
  // 1. Single Active Session Enforcement: Invalidate all other active sessions for this employee
  // 2. Strict Session Expiration: 24 hours for employee mobile terminals (7 days for Owner workstation)
  const isEmployee = user?.role === "EMPLOYEE";
  const ttlMs = isEmployee ? 24 * 60 * 60 * 1000 : SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);

  await prisma.$transaction(async (tx) => {
    if (isEmployee) {
      if (typeof tx.$executeRaw === "function") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`session:${userId}`}))`;
      }
      await tx.session.deleteMany({
        where: { userId },
      });
    }

    await tx.session.create({
      data: {
        sessionToken: token,
        userId,
        deviceFingerprint: deviceFingerprint || null,
        expiresAt,
      },
    });
  });

  try {
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production" && process.env.SECURE_COOKIES !== "false",
      sameSite: "lax",
      path: "/",
      expires: expiresAt,
    });
  } catch (cookieErr: any) {
    if (cookieErr?.digest === "DYNAMIC_SERVER_USAGE") {
      throw cookieErr;
    }
    // Outside request scope (e.g. standalone test execution)
  }

  return token;
}

/**
 * Retrieves currently authenticated user and active session from server-side cookies or request headers.
 */
export async function getCurrentUser(
  req?: Request,
  options?: { lean?: boolean }
) {
  try {
    let token: string | undefined;

    // 1. Try extracting token from Request headers if provided
    if (req) {
      const cookieHeader = req.headers.get("cookie");
      if (cookieHeader) {
        const match = cookieHeader.match(SESSION_COOKIE_REGEX);
        if (match) {
          token = decodeURIComponent(match[1]);
        }
      }
      if (!token) {
        const authHeader = req.headers.get("authorization");
        if (authHeader && authHeader.startsWith("Bearer ")) {
          token = authHeader.substring(7).trim();
        }
      }
    }

    // 2. Fall back to Next.js cookies() store
    if (!token) {
      try {
        const cookieStore = await cookies();
        token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
      } catch (cookieErr: any) {
        if (cookieErr?.digest === "DYNAMIC_SERVER_USAGE") {
          throw cookieErr;
        }
        // If outside request scope (e.g. testing), return null
        if (!req) return null;
      }
    }

    if (!token) return null;

    if (options?.lean) {
      const leanSession = await prisma.session.findUnique({
        relationLoadStrategy: "join",
        where: { sessionToken: token },
        select: {
          sessionToken: true,
          deviceFingerprint: true,
          expiresAt: true,
          user: {
            select: {
              id: true,
              organizationId: true,
              email: true,
              username: true,
              role: true,
              status: true,
            },
          },
        },
      });

      if (!leanSession || new Date() > leanSession.expiresAt || leanSession.user.status !== "ACTIVE") {
        return null;
      }

      // Lean fast-path is strictly for OWNER sessions; EMPLOYEE sessions fall through to full device-revocation checks
      if (leanSession.user.role === "OWNER") {
        return {
          sessionToken: leanSession.sessionToken,
          user: {
            ...leanSession.user,
            employeeProfile: null,
            deviceRegistration: null,
          },
          deviceFingerprint: leanSession.deviceFingerprint,
        };
      }
    }

    const session = await prisma.session.findUnique({
      relationLoadStrategy: "join",
      where: { sessionToken: token },
      select: {
        sessionToken: true,
        deviceFingerprint: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            organizationId: true,
            email: true,
            username: true,
            role: true,
            status: true,
            createdAt: true,
            updatedAt: true,
            employeeProfile: {
              include: {
                shift: {
                  include: {
                    deductionPolicy: true,
                  },
                },
              },
            },
            deviceRegistration: true,
          },
        },
      },
    });

    if (!session || new Date() > session.expiresAt) {
      return null;
    }

    if (session.user.status !== "ACTIVE") {
      return null;
    }

    // Strict Employee Single-Device & Anti-Multi-Login Enforcement:
    // 1. Employee must have an active device registration
    // 2. The session's bound device fingerprint must match the active device registration
    if (session.user.role === "EMPLOYEE") {
      if (!session.user.deviceRegistration || !session.user.deviceRegistration.isActive) {
        await prisma.session.deleteMany({ where: { sessionToken: token } });
        return null;
      }

      if (
        session.deviceFingerprint &&
        session.user.deviceRegistration.deviceFingerprint &&
        session.deviceFingerprint !== session.user.deviceRegistration.deviceFingerprint
      ) {
        // Multi-login detected from an old or revoked device terminal. Invalidate session immediately.
        await prisma.session.deleteMany({ where: { sessionToken: token } });
        return null;
      }
    }

    return {
      sessionToken: session.sessionToken,
      user: session.user,
      deviceFingerprint: session.deviceFingerprint,
    };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") {
      throw error;
    }
    console.error("Error verifying current user session:", error);
    return null;
  }
}

/**
 * Destroys current session and clears the HTTP-only cookie.
 */
export async function destroySession(req?: Request): Promise<boolean> {
  try {
    let token: string | undefined;

    if (req) {
      const authHeader = req.headers.get("authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        token = authHeader.substring(7).trim();
      }
      if (!token) {
        const cookieHeader = req.headers.get("cookie");
        if (cookieHeader) {
          const match = cookieHeader.match(SESSION_COOKIE_REGEX);
          if (match) token = decodeURIComponent(match[1]);
        }
      }
    }

    let cookieStore: Awaited<ReturnType<typeof cookies>> | null = null;
    try {
      cookieStore = await cookies();
      if (!token) {
        token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
      }
    } catch {
      // Outside Next.js cookie context
    }

    if (token) {
      await prisma.session.deleteMany({
        where: { sessionToken: token },
      });
    }

    if (cookieStore) {
      cookieStore.set(SESSION_COOKIE_NAME, "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" && process.env.SECURE_COOKIES !== "false",
        sameSite: "lax",
      });
    }
    return true;
  } catch (error) {
    return false;
  }
}

export interface DevicePolicyResult {
  allowed: boolean;
  mustBindDevice?: boolean;
  reason?: string;
  requestCode?: string;
  boundDeviceName?: string;
  attemptedDeviceName?: string;
  requiresWebAuthn?: boolean;
  assuranceTier?: string;
}

/**
 * Enforces Single-Device Policy for Employee accounts.
 * Primary: WebAuthn / FIDO2 Passkey Credential
 * Secondary: Device Fingerprint telemetry
 * Zero-Lockout Recovery: If browser storage is cleared, prompts WebAuthn rather than HTTP 423 lockout!
 */
export async function enforceSingleDevicePolicy(
  user: any,
  deviceFingerprint: string,
  deviceName: string,
  publicKey: string | null = null,
  ipAddress: string = "127.0.0.1",
  userAgent: string = "Unknown"
): Promise<DevicePolicyResult> {
  // Owners have administrative multi-device access
  if (user.role === "OWNER") {
    return { allowed: true };
  }

  const existingDevice = user.deviceRegistration;

  // Case 1: Unbound account -> Strict physical passkey device enrollment required (No auto-assignment)
  if (!existingDevice || !existingDevice.isActive) {
    return {
      allowed: false,
      mustBindDevice: true,
      reason: "FIRST_TIME_DEVICE_BINDING_REQUIRED",
    };
  }

  // Case 2: Account has registered WebAuthn Passkey
  if (existingDevice.credentialId && existingDevice.isActive) {
    // If deviceFingerprint matches secondary telemetry, allow direct session
    if (existingDevice.deviceFingerprint === deviceFingerprint) {
      await prisma.deviceRegistration.update({
        where: { id: existingDevice.id },
        data: { lastSeenAt: new Date() },
      });
      return { allowed: true };
    }

    // Zero-Lockout Recovery: Browser storage / IndexedDB was wiped, or fingerprint changed!
    // Trigger biometric WebAuthn verification instead of HTTP 423 quarantine!
    return {
      allowed: false,
      reason: "WEBAUTHN_REQUIRED",
      requiresWebAuthn: true,
      boundDeviceName: existingDevice.deviceName,
      assuranceTier: existingDevice.assuranceTier,
    };
  }

  // Case 3: Matching legacy registered device
  if (existingDevice.deviceFingerprint === deviceFingerprint && existingDevice.isActive) {
    await prisma.deviceRegistration.update({
      where: { id: existingDevice.id },
      data: { lastSeenAt: new Date() },
    });
    return { allowed: true };
  }

  // Case 3: Device mismatch -> BLOCK ACCESS & GENERATE UNLOCK CHALLENGE
  // Check for existing pending request or generate a new 5-minute code
  const now = new Date();
  const existingReq = await prisma.deviceUnlockRequest.findFirst({
    where: {
      userId: user.id,
      requestedFingerprint: deviceFingerprint,
      status: "PENDING",
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: "desc" },
  });

  let requestCode = existingReq?.requestCode;
  if (!requestCode) {
    requestCode = `REQ-${crypto.randomInt(10000, 100000)}`;
    const unlockCode = `${crypto.randomInt(100000, 1000000)}`; // CSPRNG 6-digit OTP
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000); // exactly 5 minutes

    await prisma.deviceUnlockRequest.create({
      data: {
        requestCode,
        unlockCode,
        userId: user.id,
        requestedFingerprint: deviceFingerprint,
        requestedDeviceName: deviceName,
        previousDeviceName: existingDevice.deviceName,
        status: "PENDING",
        ipAddress,
        userAgent,
        expiresAt,
      },
    });

    const { recordAuditLog } = await import("./audit");
    await recordAuditLog({
      actorId: user.id,
      actorRole: "EMPLOYEE",
      actorName: user.employeeProfile?.fullName || user.username,
      action: "DEVICE_LOGIN_BLOCKED",
      targetEntity: "DEVICE_SECURITY",
      targetId: requestCode,
      newValues: {
        requestCode,
        boundDevice: existingDevice.deviceName,
        attemptedDevice: deviceName,
        reason: "Single-device security policy violation: Unregistered device attempted login.",
      },
      ipAddress,
      userAgent,
      reason: "Single-device policy violation",
    });
  }

  return {
    allowed: false,
    reason: "DEVICE_NOT_AUTHORIZED",
    requestCode,
    boundDeviceName: existingDevice.deviceName,
    attemptedDeviceName: deviceName,
  };
}
