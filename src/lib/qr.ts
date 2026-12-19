import crypto from "crypto";
import { prisma } from "./db";

async function generateQrDataUrl(token: string, expiresAtMs: number): Promise<string> {
  const { default: QRCode } = await import("qrcode");
  return QRCode.toDataURL(
    JSON.stringify({ t: token, exp: expiresAtMs }),
    {
      margin: 2,
      width: 320,
      color: { dark: "#000000", light: "#ffffff" },
    }
  );
}

export const QR_ROTATION_SECONDS = 15;

/**
 * Gets or creates the current active dynamic QR challenge token.
 * Tokens expire strictly 15 seconds after issuance, or immediately upon being scanned once.
 */
export async function getOrCreateActiveQRChallenge(
  organizationId?: string | null,
  options?: { includeDataUrl?: boolean }
): Promise<{
  token: string;
  issuedAt: Date;
  expiresAt: Date;
  secondsRemaining: number;
  qrDataUrl?: string;
  consumed: boolean;
  serverTime: string;
}> {
  const now = new Date();
  const includeDataUrl = options?.includeDataUrl ?? true;
  const orgFilter = organizationId ? { organizationId } : {};

  // Find currently active, unexpired, and unconsumed challenge scoped to this tenant
  const activeChallenge = await prisma.qRChallenge.findFirst({
    where: {
      ...orgFilter,
      isActive: true,
      consumedAt: null,
      expiresAt: {
        gt: now,
      },
    },
    orderBy: {
      issuedAt: "desc",
    },
  });

  if (activeChallenge) {
    const secondsRemaining = Math.max(
      0,
      Math.ceil((activeChallenge.expiresAt.getTime() - now.getTime()) / 1000)
    );
    const qrDataUrl = includeDataUrl
      ? await generateQrDataUrl(activeChallenge.token, activeChallenge.expiresAt.getTime())
      : undefined;

    return {
      token: activeChallenge.token,
      issuedAt: activeChallenge.issuedAt,
      expiresAt: activeChallenge.expiresAt,
      secondsRemaining,
      ...(qrDataUrl ? { qrDataUrl } : {}),
      consumed: false,
      serverTime: now.toISOString(),
    };
  }

  // Deactivate old or consumed challenges for this tenant
  await prisma.qRChallenge.updateMany({
    where: {
      ...orgFilter,
      OR: [
        { expiresAt: { lte: now } },
        { consumedAt: { not: null } },
      ],
      isActive: true,
    },
    data: {
      isActive: false,
    },
  });

  // Issue new single-use, 15-second cryptographically random challenge bound to organizationId
  const token = `qr_${crypto.randomBytes(24).toString("hex")}`;
  const expiresAt = new Date(now.getTime() + QR_ROTATION_SECONDS * 1000);

  const newChallenge = await prisma.qRChallenge.create({
    data: {
      organizationId: organizationId ?? null,
      token,
      issuedAt: now,
      expiresAt,
      isActive: true,
      consumedAt: null,
      consumedByUserId: null,
    },
  });

  const qrDataUrl = includeDataUrl
    ? await generateQrDataUrl(newChallenge.token, newChallenge.expiresAt.getTime())
    : undefined;

  return {
    token: newChallenge.token,
    issuedAt: newChallenge.issuedAt,
    expiresAt: newChallenge.expiresAt,
    secondsRemaining: QR_ROTATION_SECONDS,
    ...(qrDataUrl ? { qrDataUrl } : {}),
    consumed: false,
    serverTime: now.toISOString(),
  };
}

export interface QRValidationResult {
  valid: boolean;
  challengeId?: string;
  error?: string;
  code?: string;
  statusCode?: number;
  cheatingDetected?: boolean;
  cheatingType?: "FORGED_QR" | "REUSED_QR" | "EXPIRED_QR";
}

/**
 * Validates and atomically consumes a QR challenge token for an employee.
 * Strictly single-use: Once scanned by employee A, the token is burned immediately.
 * Employee B cannot reuse it. Any replay, expiration, or forgery is flagged to the Owner.
 */
export async function validateAndConsumeQRToken(
  token: string,
  userId: string,
  employeeName: string,
  ipAddress: string = "127.0.0.1",
  userAgent: string = "Unknown",
  options?: { isWithinGeofenceAndWifi?: boolean; organizationId?: string | null }
): Promise<QRValidationResult> {
  const now = new Date();

  // Parse token if it's encoded as JSON { t: "qr_...", exp: ... }
  let cleanToken = (token || "").trim();
  if (
    (cleanToken.startsWith('"') && cleanToken.endsWith('"')) ||
    (cleanToken.startsWith("'") && cleanToken.endsWith("'"))
  ) {
    cleanToken = cleanToken.slice(1, -1).trim();
  }
  if (cleanToken.startsWith("{") && (cleanToken.includes('"t"') || cleanToken.includes("'t'"))) {
    try {
      const parsed = JSON.parse(cleanToken);
      if (parsed && typeof parsed.t === "string" && parsed.t.trim().length > 0) {
        cleanToken = parsed.t.trim();
      }
    } catch {}
  }

  // 1. Locate the challenge token in database
  const challenge = await prisma.qRChallenge.findUnique({
    where: { token: cleanToken },
  });

  // Check A: Token does not exist -> FORGERY ATTEMPT
  if (!challenge) {
    const { recordAuditLog } = await import("./audit");
    await recordAuditLog({
      actorId: userId,
      actorRole: "EMPLOYEE",
      actorName: employeeName,
      action: "CHEATING_ALERT_FORGED_QR",
      targetEntity: "ATTENDANCE_SECURITY",
      targetId: token.substring(0, 16),
      newValues: {
        attemptedToken: token,
        ipAddress,
        userAgent,
        incident: "Unrecognized / forged QR challenge string submitted",
      },
      ipAddress,
      userAgent,
      reason: "Security Alert: Employee attempted attendance punch using an invalid or forged QR token.",
    });

    return {
      valid: false,
      statusCode: 400,
      code: "FORGED_QR",
      cheatingDetected: true,
      cheatingType: "FORGED_QR",
      error: "Kode QR tidak valid atau tidak dikenali. Pindai langsung QR aktif di layar Kiosk Admin.",
    };
  }

  // Check A2: Strict cross-tenant QR token rejection (never allow cross-org or null-org mismatch)
  if (
    options?.organizationId &&
    challenge.organizationId !== options.organizationId
  ) {
    const { recordAuditLog } = await import("./audit");
    await recordAuditLog({
      organizationId: options.organizationId,
      actorId: userId,
      actorRole: "EMPLOYEE",
      actorName: employeeName,
      action: "CHEATING_ALERT_FORGED_QR",
      targetEntity: "ATTENDANCE_SECURITY",
      targetId: challenge.id,
      newValues: {
        incident: "Employee attempted to scan a QR token belonging to another tenant workspace.",
      },
      ipAddress,
      userAgent,
      reason: "Security Alert: Cross-tenant QR scan rejected.",
    });

    return {
      valid: false,
      statusCode: 403,
      code: "FORGED_QR",
      cheatingDetected: true,
      cheatingType: "FORGED_QR",
      error: "Kode QR ini bukan milik lokasi toko Anda.",
    };
  }

  // Check B: Token was ALREADY CONSUMED by another or same employee -> REPLAY / SHARING ATTEMPT
  if (challenge.consumedAt || challenge.consumedByUserId || !challenge.isActive) {
    const msSinceConsumed = challenge.consumedAt
      ? now.getTime() - new Date(challenge.consumedAt).getTime()
      : Infinity;

    // Grace queue differentiation: scanned within 4 seconds of being consumed with valid office location/wifi
    if (msSinceConsumed <= 4000 && (options?.isWithinGeofenceAndWifi ?? true)) {
      return {
        valid: false,
        statusCode: 409,
        code: "QR_QUEUE_ROTATING",
        error: "QR baru saja digunakan oleh karyawan di depan Anda. Silakan scan ulang QR baru di layar.",
        cheatingDetected: false,
      };
    }

    const consumedByUser = challenge.consumedByUserId
      ? await prisma.user.findUnique({
          where: { id: challenge.consumedByUserId },
          include: { employeeProfile: true },
        })
      : null;

    const consumedByName = consumedByUser?.employeeProfile?.fullName || consumedByUser?.username || "Another Employee";

    const { recordAuditLog } = await import("./audit");
    await recordAuditLog({
      actorId: userId,
      actorRole: "EMPLOYEE",
      actorName: employeeName,
      action: "CHEATING_ALERT_QR_SHARING_REUSE",
      targetEntity: "ATTENDANCE_SECURITY",
      targetId: challenge.id,
      newValues: {
        token: challenge.token,
        consumedBy: consumedByName,
        consumedAt: challenge.consumedAt?.toISOString(),
        attemptedBy: employeeName,
        incident: "Attempted to scan a consumed single-use QR code (suspected photo sharing or proxy attendance).",
      },
      ipAddress,
      userAgent,
      reason: `Security Alert: Employee attempted to scan a QR code already consumed by ${consumedByName}. Suspected photo sharing / proxy punch.`,
    });

    return {
      valid: false,
      statusCode: 409,
      code: "QR_ALREADY_USED",
      cheatingDetected: true,
      cheatingType: "REUSED_QR",
      error: "Kode QR ini sudah digunakan. Setiap QR hanya berlaku sekali pakai, silakan pindai QR terbaru di layar.",
    };
  }

  // Check C: Token is past its 15-second TTL -> EXPIRED SCAN ATTEMPT
  if (now > challenge.expiresAt) {
    const delaySeconds = Math.round((now.getTime() - challenge.expiresAt.getTime()) / 1000);

    const { recordAuditLog } = await import("./audit");
    await recordAuditLog({
      actorId: userId,
      actorRole: "EMPLOYEE",
      actorName: employeeName,
      action: "CHEATING_ALERT_EXPIRED_QR",
      targetEntity: "ATTENDANCE_SECURITY",
      targetId: challenge.id,
      newValues: {
        token: challenge.token,
        expiredDelaySeconds: delaySeconds,
        incident: "QR scan submitted after strict 15-second expiration window (suspected screenshot transmission).",
      },
      ipAddress,
      userAgent,
      reason: `Security Alert: QR token scanned ${delaySeconds}s past 15-second TTL window. Suspected photo transmission delay.`,
    });

    return {
      valid: false,
      statusCode: 410,
      code: "EXPIRED_QR",
      cheatingDetected: true,
      cheatingType: "EXPIRED_QR",
      error: `Kode QR kedaluwarsa ${delaySeconds} detik lalu. Pindai langsung QR aktif di layar Kiosk Admin.`,
    };
  }

  // 2. Token is completely valid -> ATOMICALLY CONSUME & BURN IT VIA CONDITIONAL UPDATE
  const burnResult = await prisma.qRChallenge.updateMany({
    where: {
      id: challenge.id,
      isActive: true,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: {
      consumedAt: now,
      consumedByUserId: userId,
      isActive: false, // Immediately burned
    },
  });

  if (burnResult.count === 0) {
    // Re-check consumedAt to honor 4-second physical queue grace window for simultaneous on-site scans
    const freshChallenge = await prisma.qRChallenge.findUnique({
      where: { id: challenge.id },
      select: { consumedAt: true },
    });
    const msSinceBurn = freshChallenge?.consumedAt
      ? now.getTime() - new Date(freshChallenge.consumedAt).getTime()
      : Infinity;

    if (msSinceBurn <= 4000 && (options?.isWithinGeofenceAndWifi ?? true)) {
      return {
        valid: false,
        statusCode: 409,
        code: "QR_QUEUE_ROTATING",
        error: "QR baru saja digunakan oleh karyawan di depan Anda. Silakan scan ulang QR baru di layar.",
        cheatingDetected: false,
      };
    }

    // Concurrency / Race Condition Defense: Another worker or scan consumed this token
    const { recordAuditLog } = await import("./audit");
    await recordAuditLog({
      organizationId: options?.organizationId ?? null,
      actorId: userId,
      actorRole: "EMPLOYEE",
      actorName: employeeName,
      action: "CHEATING_ALERT_QR_SHARING_REUSE",
      targetEntity: "ATTENDANCE_SECURITY",
      targetId: challenge.id,
      newValues: {
        token: challenge.token,
        attemptedBy: employeeName,
        incident: "Concurrent token consumption race condition blocked (attempted simultaneous reuse).",
      },
      ipAddress,
      userAgent,
      reason: "Security Alert: Concurrent token reuse race condition blocked.",
    });

    return {
      valid: false,
      statusCode: 409,
      code: "QR_ALREADY_USED",
      cheatingDetected: true,
      cheatingType: "REUSED_QR",
      error: "Kode QR ini sudah digunakan. Silakan pindai QR terbaru di layar Kiosk Admin.",
    };
  }

  return {
    valid: true,
    challengeId: challenge.id,
  };
}
