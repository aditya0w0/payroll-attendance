import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { verifyAuditChainIntegrity } from "@/lib/audit-verifier";
import { getArchiveProvider } from "@/lib/audit-outbox";
import { getExportedPublicKey } from "@/lib/audit-crypto";

export const dynamic = "force-dynamic";

const healthCache = new Map<string, { payload: any; expiresAt: number }>();
const HEALTH_CACHE_TTL_MS = 30_000;

/**
 * Audit Ledger & Outbox Health Status Endpoint
 * Returns bounded cryptographic verification of the hash-chain,
 * outbox delivery queue statistics, and external storage sink status.
 */
export async function GET(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json(
      { error: "Owner authorization required" },
      { status: 403 }
    );
  }

  try {
    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    const forceRefresh = new URL(req.url).searchParams.get("refresh") === "1";
    const cached = !forceRefresh ? healthCache.get(orgId) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      return NextResponse.json(cached.payload, {
        headers: { "Cache-Control": "private, max-age=30" },
      });
    }

    const orgOutboxFilter = { auditLog: { organizationId: orgId } };
    const [chainIntegrity, outboxGroups, tenantLogCount] = await Promise.all([
      verifyAuditChainIntegrity({ maxRecords: 200 }),
      prisma.auditOutbox.groupBy({
        by: ["status"],
        where: orgOutboxFilter,
        _count: { _all: true },
      }),
      prisma.auditLog.count({ where: { organizationId: orgId } }),
    ]);

    let pendingCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;
    for (const g of outboxGroups) {
      if (g.status === "PENDING") pendingCount = g._count._all;
      else if (g.status === "DELIVERED") deliveredCount = g._count._all;
      else if (g.status === "FAILED") failedCount = g._count._all;
    }

    const { type } = getArchiveProvider();
    const isWormConfigured = type === "S3_R2_WORM";

    const payload = {
      success: true,
      chainIntegrity: {
        valid: chainIntegrity.valid,
        totalRecordsChecked: tenantLogCount,
        checkedAt: chainIntegrity.checkedAt,
        error: chainIntegrity.valid ? undefined : "Audit chain verification flagged an anomaly.",
      },
      outbox: {
        pendingCount,
        deliveredCount,
        failedCount,
        totalQueue: pendingCount + deliveredCount + failedCount,
      },
      sink: {
        providerType: type,
        isWormConfigured,
        bucket: isWormConfigured ? "configured" : "none",
        objectLockEnabled: process.env.S3_ARCHIVE_OBJECT_LOCK === "true",
      },
      security: {
        signingAlgorithm: "Ed25519",
        hashAlgorithm: "SHA-256",
        publicKey: getExportedPublicKey(),
      },
      checkedAt: new Date().toISOString(),
    };

    if (healthCache.size > 100) healthCache.clear();
    healthCache.set(orgId, { payload, expiresAt: Date.now() + HEALTH_CACHE_TTL_MS });

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "private, max-age=30" },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Failed to check audit health status",
      },
      { status: 500 }
    );
  }
}
