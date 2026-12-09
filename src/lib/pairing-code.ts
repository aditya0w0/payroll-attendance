import crypto from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

// Unambiguous Crockford-style alphabet (no 0/O/1/I/L confusion when typing on mobile)
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type PairingPurpose = "ONBOARDING" | "DEVICE_SWITCH";

export function normalizePairingCode(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  // Accept scanned QR JSON payload {"p":"pair","c":"K7M49P2X"}
  if (trimmed.startsWith("{") && trimmed.includes('"c"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.c === "string") {
        return parsed.c.toUpperCase().replace(/[^A-Z0-9]/g, "");
      }
    } catch {
      // Fall through to raw normalization
    }
  }
  // Accept URL format https://.../pair?code=K7M4-9P2X
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const qCode = url.searchParams.get("code") || url.searchParams.get("pair");
      if (qCode) return qCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    } catch {
      // Fall through
    }
  }
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatPairingCode(normalized: string): string {
  const clean = normalized.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

export function generateRandomPairingCode(): string {
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export function buildPairingQrPayload(normalizedCode: string): string {
  return JSON.stringify({ p: "pair", c: normalizedCode });
}

type PrismaLike = PrismaClient | Prisma.TransactionClient;

/**
 * Invalidates any prior unused pairing codes for the employee and issues a fresh
 * single-use 8-character login code + QR payload.
 */
export async function issueEmployeePairingCode(
  db: PrismaLike,
  params: {
    organizationId: string;
    userId: string;
    issuedByUserId: string;
    purpose: PairingPurpose;
  }
) {
  const now = new Date();
  const ttlMs =
    params.purpose === "DEVICE_SWITCH"
      ? 15 * 60 * 1000 // 15 minutes for phone replacement
      : 24 * 60 * 60 * 1000; // 24 hours for new employee onboarding
  const expiresAt = new Date(now.getTime() + ttlMs);

  // Expire any previous unused codes for this employee so only the latest code is valid
  await db.employeeLoginCode.updateMany({
    where: {
      userId: params.userId,
      usedAt: null,
      expiresAt: { gt: now },
    },
    data: {
      expiresAt: now,
    },
  });

  let created = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRandomPairingCode();
    try {
      created = await db.employeeLoginCode.create({
        data: {
          organizationId: params.organizationId,
          userId: params.userId,
          code,
          purpose: params.purpose,
          issuedByUserId: params.issuedByUserId,
          expiresAt,
        },
      });
      break;
    } catch (err: any) {
      if (err?.code !== "P2002" || attempt === 4) throw err;
    }
  }

  if (!created) {
    throw new Error("Failed to allocate unique employee pairing code");
  }

  return {
    id: created.id,
    code: created.code,
    formattedCode: formatPairingCode(created.code),
    qrPayload: buildPairingQrPayload(created.code),
    purpose: created.purpose as PairingPurpose,
    expiresAt: created.expiresAt.toISOString(),
  };
}
