import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { flushAuditOutbox } from "@/lib/audit-outbox";

export const dynamic = "force-dynamic";

/**
 * Vercel Serverless Cron Handler
 * Securely triggered by Vercel Cron via CRON_SECRET bearer token.
 * Flushes pending outbox records to external tamper-evident WORM sink.
 */
export async function GET(req: NextRequest) {
  return handleFlush(req);
}

export async function POST(req: NextRequest) {
  return handleFlush(req);
}

async function handleFlush(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const cronSecret = process.env.CRON_SECRET;

  const expected = cronSecret ? `Bearer ${cronSecret}` : "";
  const aHash = crypto.createHash("sha256").update(authHeader).digest();
  const bHash = crypto.createHash("sha256").update(expected).digest();

  if (!cronSecret || !crypto.timingSafeEqual(aHash, bHash)) {
    return NextResponse.json(
      { error: "Unauthorized cron invocation" },
      { status: 401 }
    );
  }

  try {
    const now = new Date();
    const qrCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [result, prunedQr, prunedSessions, prunedChallenges] = await Promise.all([
      flushAuditOutbox(50),
      prisma.qRChallenge
        .deleteMany({ where: { expiresAt: { lt: qrCutoff } } })
        .catch(() => ({ count: 0 })),
      prisma.session
        .deleteMany({ where: { expiresAt: { lt: now } } })
        .catch(() => ({ count: 0 })),
      prisma.webAuthnChallenge
        .deleteMany({ where: { expiresAt: { lt: now } } })
        .catch(() => ({ count: 0 })),
    ]);

    return NextResponse.json({
      success: result.status !== "FAILED",
      ...result,
      pruned: {
        qrChallenges: prunedQr.count,
        sessions: prunedSessions.count,
        webAuthnChallenges: prunedChallenges.count,
      },
      timestamp: now.toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Failed to flush audit outbox",
      },
      { status: 500 }
    );
  }
}
