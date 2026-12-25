import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { ensureOwnerOrganization } from "@/lib/tenant";
import {
  checkOrganizationLicense,
  requireBranchAccess,
  resolveAdminAccessForUser,
} from "@/lib/rbac";
import { generateKioskDisplayToken } from "@/lib/kiosk-token";

export const dynamic = "force-dynamic";

const pairLoginSchema = z.object({
  identifier: z.string().trim().min(1, "Email atau username wajib diisi."),
  password: z.string().min(1, "Password wajib diisi."),
  label: z.string().trim().min(2).max(80).optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
});

const failedAttempts = new Map<string, { attempts: number; lockoutUntil: number }>();
const MAX_FAILURES = 10;
const LOCKOUT_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 3000;

function recordFailure(key: string, attempts: number, lockoutUntil: number) {
  if (failedAttempts.size >= MAX_ENTRIES) {
    const first = failedAttempts.keys().next().value;
    if (first) failedAttempts.delete(first);
  }
  failedAttempts.set(key, { attempts, lockoutUntil });
}

/**
 * Direct Owner/Admin login pairing for the standalone QR Kiosk tablet app.
 * Verifies Owner/Manager credentials, optionally returns branches when multiple
 * exist, and mints a revocable read-only KioskDisplayToken (never stores admin
 * sessions or passwords on the kiosk tablet).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = pairLoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Email/username dan password wajib diisi.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { identifier, password, branchId } = parsed.data;
    const ip = extractTrustedClientIp(req);
    const rateKey = `${ip}:${identifier.toLowerCase()}`;
    const nowMs = Date.now();

    const failRec = failedAttempts.get(rateKey);
    if (failRec && failRec.lockoutUntil > nowMs) {
      const waitSec = Math.ceil((failRec.lockoutUntil - nowMs) / 1000);
      return NextResponse.json(
        { error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${waitSec} detik.` },
        { status: 429 }
      );
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier.toLowerCase() }, { username: identifier.toLowerCase() }],
      },
      include: { employeeProfile: { select: { fullName: true } } },
    });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      const nextAttempts = (failRec?.attempts ?? 0) + 1;
      const lockoutUntil = nextAttempts >= MAX_FAILURES ? nowMs + LOCKOUT_MS : 0;
      recordFailure(rateKey, nextAttempts, lockoutUntil);
      return NextResponse.json(
        { error: "Email/username atau password salah." },
        { status: 401 }
      );
    }

    failedAttempts.delete(rateKey);

    if (user.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Akun tidak aktif. Hubungi administrator." },
        { status: 403 }
      );
    }

    if (user.role !== "OWNER" && user.role !== "MANAGER") {
      return NextResponse.json(
        { error: "Hanya akun Owner atau Admin/Manager yang dapat menghubungkan Kiosk QR." },
        { status: 403 }
      );
    }

    let resolvedOrgId = user.organizationId;
    if (user.role === "OWNER" && !resolvedOrgId) {
      resolvedOrgId = await ensureOwnerOrganization(user.id, user.username);
    }

    const access = await resolveAdminAccessForUser({
      ...user,
      organizationId: resolvedOrgId,
    });
    if (!access) {
      return NextResponse.json(
        { error: "Akses admin untuk akun ini tidak aktif atau telah dicabut." },
        { status: 403 }
      );
    }

    if (!access.permissions.includes("OFFICE_MANAGE")) {
      return NextResponse.json(
        { error: "Akun ini tidak memiliki izin OFFICE_MANAGE untuk menghubungkan Kiosk QR." },
        { status: 403 }
      );
    }

    const license = await checkOrganizationLicense(access.organizationId);
    if (!license.ok) {
      return NextResponse.json(
        { error: license.message, code: `LICENSE_${license.status}` },
        { status: 403 }
      );
    }

    const org = await prisma.organization.findUnique({
      where: { id: access.organizationId },
      select: { id: true, name: true, locationLabel: true },
    });

    const branchWhere: Record<string, unknown> = {
      organizationId: access.organizationId,
      isActive: true,
    };
    if (access.branchIds !== null) {
      branchWhere.id = { in: access.branchIds };
    }

    const branches = await prisma.branch.findMany({
      where: branchWhere,
      select: { id: true, name: true, address: true },
      orderBy: { name: "asc" },
    });

    // If multiple branches are available and caller has not selected one yet, ask tablet to pick.
    if (branchId === undefined && branches.length > 1) {
      return NextResponse.json({
        status: "SELECT_BRANCH",
        organizationName: org?.name || "AiraPay",
        userName: user.employeeProfile?.fullName || user.username,
        allowAllBranches: access.branchIds === null,
        branches,
      });
    }

    let finalBranchId: string | null = null;
    let finalBranchName: string | null = null;

    if (branchId && branchId !== "__ALL__") {
      const bc = requireBranchAccess(access, branchId);
      if (!bc.ok) return bc.response;
      const found = branches.find((b) => b.id === branchId);
      if (!found) {
        return NextResponse.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, { status: 404 });
      }
      finalBranchId = found.id;
      finalBranchName = found.name;
    } else if (branchId === "__ALL__" || branchId === null) {
      if (access.branchIds !== null) {
        return NextResponse.json(
          { error: "Akun ini wajib memilih salah satu cabang yang diizinkan." },
          { status: 403 }
        );
      }
      finalBranchId = null;
    } else if (branches.length === 1) {
      finalBranchId = branches[0].id;
      finalBranchName = branches[0].name;
    }

    const cleanLabel =
      parsed.data.label?.trim() ||
      (finalBranchName ? `Tablet Kiosk · ${finalBranchName}` : "Tablet Kiosk QR");

    const { plainToken, tokenHash, codePrefix } = generateKioskDisplayToken();

    const created = await prisma.kioskDisplayToken.create({
      data: {
        organizationId: access.organizationId,
        branchId: finalBranchId,
        label: cleanLabel.slice(0, 80),
        tokenHash,
        codePrefix,
        isActive: true,
        createdByUserId: access.userId,
      },
      select: {
        id: true,
        label: true,
        codePrefix: true,
        branchId: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      organizationId: access.organizationId,
      actorId: access.userId,
      actorRole: access.role,
      actorName: access.username,
      action: "KIOSK_DISPLAY_TOKEN_CREATED",
      targetEntity: "KIOSK_DISPLAY",
      targetId: created.id,
      ipAddress: ip,
      newValues: {
        label: created.label,
        codePrefix: created.codePrefix,
        branchId: created.branchId,
        via: "KIOSK_DIRECT_LOGIN",
      },
      reason: "Owner/Admin paired standalone QR Kiosk display via direct account login",
    });

    const orgLabel = org?.locationLabel || org?.name || "AiraPay";
    const workspaceLabel = finalBranchName ? `${orgLabel} · ${finalBranchName}` : orgLabel;

    return NextResponse.json({
      status: "PAIRED",
      token: plainToken,
      organizationName: org?.name || "AiraPay",
      workspaceLabel,
      display: {
        id: created.id,
        label: created.label,
        codePrefix: created.codePrefix,
        branchId: finalBranchId,
        branchName: finalBranchName,
      },
    });
  } catch (error) {
    console.error("Kiosk pair-login error:", error);
    return NextResponse.json(
      { error: "Gagal menghubungkan akun ke Kiosk QR." },
      { status: 500 }
    );
  }
}
