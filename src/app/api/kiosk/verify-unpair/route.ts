import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { resolveAdminAccessForUser } from "@/lib/rbac";
import {
  extractKioskTokenFromRequest,
  hashKioskToken,
  verifyKioskDisplayToken,
} from "@/lib/kiosk-token";

export const dynamic = "force-dynamic";

const verifyUnpairSchema = z.object({
  password: z.string().min(1, "Password Owner/Admin wajib diisi."),
  identifier: z.string().trim().optional(),
  token: z.string().trim().optional(),
  revoke: z.boolean().optional().default(true),
});

const failedUnpairAttempts = new Map<string, { attempts: number; lockoutUntil: number }>();
const MAX_FAILURES = 10;
const LOCKOUT_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 3000;

function recordFailure(key: string, attempts: number, lockoutUntil: number) {
  if (failedUnpairAttempts.size >= MAX_ENTRIES) {
    const first = failedUnpairAttempts.keys().next().value;
    if (first) failedUnpairAttempts.delete(first);
  }
  failedUnpairAttempts.set(key, { attempts, lockoutUntil });
}

/**
 * Verifies Owner/Admin password before allowing a locked QR Kiosk tablet to unpair
 * or switch accounts, and optionally revokes the device's KioskDisplayToken.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = verifyUnpairSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Password Owner/Admin wajib diisi." },
        { status: 400 }
      );
    }

    const rawToken = extractKioskTokenFromRequest(req) || parsed.data.token?.trim() || "";
    if (!rawToken) {
      return NextResponse.json(
        { error: "Token Kiosk tidak ditemukan pada permintaan." },
        { status: 400 }
      );
    }

    const ip = extractTrustedClientIp(req);
    const rateKey = `${ip}:${hashKioskToken(rawToken).slice(0, 16)}`;
    const nowMs = Date.now();

    const failRec = failedUnpairAttempts.get(rateKey);
    if (failRec && failRec.lockoutUntil > nowMs) {
      const waitSec = Math.ceil((failRec.lockoutUntil - nowMs) / 1000);
      return NextResponse.json(
        { error: `Terlalu banyak percobaan salah. Coba lagi dalam ${waitSec} detik.` },
        { status: 429 }
      );
    }

    const verified = await verifyKioskDisplayToken(rawToken);
    if (!verified.ok) {
      if (verified.code === "KIOSK_TOKEN_REVOKED") {
        // Already revoked by admin — allow device to unlock cleanly.
        return NextResponse.json({ verified: true, alreadyRevoked: true });
      }
      return NextResponse.json({ error: verified.error }, { status: verified.status });
    }

    const { kiosk } = verified;
    const normalizedIdentifier = parsed.data.identifier?.trim().toLowerCase();

    const candidates = await prisma.user.findMany({
      where: {
        organizationId: kiosk.organizationId,
        status: "ACTIVE",
        role: { in: ["OWNER", "MANAGER"] },
        ...(normalizedIdentifier
          ? {
              OR: [{ email: normalizedIdentifier }, { username: normalizedIdentifier }],
            }
          : {}),
      },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        status: true,
        organizationId: true,
        passwordHash: true,
      },
      take: 25,
    });

    let matchedUser: (typeof candidates)[number] | null = null;
    for (const candidate of candidates) {
      const ok = await bcrypt.compare(parsed.data.password, candidate.passwordHash);
      if (!ok) continue;

      if (candidate.role === "MANAGER") {
        const access = await resolveAdminAccessForUser(candidate);
        if (!access || !access.permissions.includes("OFFICE_MANAGE")) continue;
        if (
          access.branchIds !== null &&
          (!kiosk.branchId || !access.branchIds.includes(kiosk.branchId))
        ) {
          continue;
        }
      }
      matchedUser = candidate;
      break;
    }

    if (!matchedUser) {
      const nextAttempts = (failRec?.attempts ?? 0) + 1;
      const lockoutUntil = nextAttempts >= MAX_FAILURES ? nowMs + LOCKOUT_MS : 0;
      recordFailure(rateKey, nextAttempts, lockoutUntil);
      return NextResponse.json(
        { error: "Password akun Owner/Admin tidak cocok." },
        { status: 401 }
      );
    }

    failedUnpairAttempts.delete(rateKey);

    if (parsed.data.revoke) {
      await prisma.kioskDisplayToken.update({
        where: { id: kiosk.id },
        data: { isActive: false, revokedAt: new Date() },
      });

      await recordAuditLog({
        organizationId: kiosk.organizationId,
        actorId: matchedUser.id,
        actorRole: matchedUser.role,
        actorName: matchedUser.username,
        action: "KIOSK_DISPLAY_TOKEN_REVOKED",
        targetEntity: "KIOSK_DISPLAY",
        targetId: kiosk.id,
        ipAddress: ip,
        previousValues: { label: kiosk.label, branchId: kiosk.branchId },
        reason: "Unpaired directly from QR Kiosk tablet with Owner/Admin password verification",
      });
    }

    return NextResponse.json({
      verified: true,
      actorName: matchedUser.username,
      revoked: parsed.data.revoke,
    });
  } catch (error) {
    console.error("Kiosk verify-unpair error:", error);
    return NextResponse.json(
      { error: "Gagal memverifikasi password unpair Kiosk." },
      { status: 500 }
    );
  }
}
