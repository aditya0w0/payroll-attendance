import crypto from "crypto";
import { prisma } from "@/lib/db";
import { checkOrganizationLicense } from "@/lib/rbac";

const KIOSK_TOKEN_PREFIX = "ksk_";

export function hashKioskToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function generateKioskDisplayToken(): {
  plainToken: string;
  tokenHash: string;
  codePrefix: string;
} {
  const randomHex = crypto.randomBytes(24).toString("hex");
  const plainToken = `${KIOSK_TOKEN_PREFIX}${randomHex}`;
  const tokenHash = hashKioskToken(plainToken);
  const codePrefix = `KSK-${randomHex.slice(0, 6).toUpperCase()}`;
  return { plainToken, tokenHash, codePrefix };
}

export function extractKioskTokenFromRequest(req: Request): string | null {
  const headerToken = req.headers.get("x-kiosk-token")?.trim();
  if (headerToken) return headerToken;

  const authHeader = req.headers.get("authorization")?.trim() || "";
  if (authHeader.toLowerCase().startsWith("kiosk ")) {
    const t = authHeader.slice(6).trim();
    if (t) return t;
  }
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const t = authHeader.slice(7).trim();
    if (t.startsWith(KIOSK_TOKEN_PREFIX)) return t;
  }

  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("token")?.trim();
    if (q) return q;
  } catch {
    // Ignore malformed URL
  }
  return null;
}

export interface VerifiedKioskDisplay {
  id: string;
  organizationId: string;
  branchId: string | null;
  label: string;
  workspaceLabel: string;
  timezone: string;
}

export async function verifyKioskDisplayToken(
  rawToken: string
): Promise<
  | { ok: true; kiosk: VerifiedKioskDisplay }
  | { ok: false; status: number; error: string; code: string }
> {
  const clean = rawToken.trim();
  if (!clean || !clean.startsWith(KIOSK_TOKEN_PREFIX) || clean.length < 20) {
    return {
      ok: false,
      status: 401,
      error: "Token Kiosk QR tidak valid.",
      code: "INVALID_KIOSK_TOKEN",
    };
  }

  const tokenHash = hashKioskToken(clean);
  const record = await prisma.kioskDisplayToken.findUnique({
    where: { tokenHash },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          locationLabel: true,
          timezone: true,
        },
      },
      branch: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!record || !record.isActive || record.revokedAt) {
    return {
      ok: false,
      status: 401,
      error: "Token Kiosk QR tidak aktif atau telah dicabut oleh Admin.",
      code: "KIOSK_TOKEN_REVOKED",
    };
  }

  const licenseCheck = await checkOrganizationLicense(record.organizationId);
  if (!licenseCheck.ok) {
    return {
      ok: false,
      status: 403,
      error: licenseCheck.message,
      code: `LICENSE_${licenseCheck.status}`,
    };
  }

  // Throttle lastSeenAt heartbeat writes to once per 60 seconds to keep polling ultra-lean
  const now = new Date();
  const lastSeenMs = record.lastSeenAt ? record.lastSeenAt.getTime() : 0;
  if (now.getTime() - lastSeenMs > 60_000) {
    prisma.kioskDisplayToken
      .update({
        where: { id: record.id },
        data: { lastSeenAt: now },
      })
      .catch(() => {});
  }

  const orgName = record.organization?.name || "AiraPay";
  const branchOrLoc = record.branch?.name || record.organization?.locationLabel || null;
  const workspaceLabel = branchOrLoc ? `${orgName} · ${branchOrLoc}` : orgName;

  return {
    ok: true,
    kiosk: {
      id: record.id,
      organizationId: record.organizationId,
      branchId: record.branchId,
      label: record.label,
      workspaceLabel,
      timezone: record.organization?.timezone || "Asia/Jakarta",
    },
  };
}
