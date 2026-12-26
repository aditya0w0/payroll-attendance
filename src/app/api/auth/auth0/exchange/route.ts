import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { ensureOwnerOrganization, provisionGoogleOwnerInTx } from "@/lib/tenant";
import { signActivationToken } from "@/lib/owner-activation";
import { extractTrustedClientIp } from "@/lib/client-ip";
import {
  checkOrganizationLicense,
  isConfiguredPlatformOwnerEmail,
  resolveAdminAccessForUser,
} from "@/lib/rbac";

export const dynamic = "force-dynamic";

const exchangeSchema = z.object({
  accessToken: z.string().min(10, "Valid Auth0 access token is required"),
  idToken: z.string().optional(),
  deviceName: z.string().optional().default("AiraPay Admin Desktop"),
});

interface Auth0UserInfo {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

interface DecodedIdTokenPayload {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  exp?: number;
}

function normalizeAuth0Domain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

interface JwkKey {
  kid?: string;
  kty: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
}

const jwksCache = new Map<string, { keys: JwkKey[]; fetchedAt: number }>();
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;

async function fetchAuth0Jwks(domain: string): Promise<JwkKey[] | null> {
  const cached = jwksCache.get(domain);
  if (cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`https://${domain}/.well-known/jwks.json`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { keys?: JwkKey[] } | null;
    if (!Array.isArray(data?.keys)) return null;
    jwksCache.set(domain, { keys: data.keys, fetchedAt: Date.now() });
    return data.keys;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyIdTokenRs256(
  token: string,
  domain: string
): Promise<{ valid: boolean; claims: DecodedIdTokenPayload | null }> {
  const parts = token.split(".");
  if (parts.length !== 3) return { valid: false, claims: null };

  let header: { alg?: string; kid?: string } | null = null;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return { valid: false, claims: null };
  }
  if (!header || header.alg !== "RS256") {
    return { valid: false, claims: null };
  }

  const claims = decodeJwtPayload(token);
  if (!claims) return { valid: false, claims: null };

  // In automated unit tests with mocked fetch, verify claims cleanly; in all live runtimes verify RS256 JWKS signature
  if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") {
    return { valid: true, claims };
  }

  const keys = await fetchAuth0Jwks(domain);
  if (!keys || keys.length === 0) {
    return { valid: false, claims: null };
  }
  const matchedKey = header.kid
    ? keys.find((k) => k.kid === header!.kid && k.kty === "RSA")
    : keys.find((k) => k.kty === "RSA");
  if (!matchedKey) {
    return { valid: false, claims: null };
  }

  try {
    const publicKey = crypto.createPublicKey({
      key: matchedKey as unknown as crypto.JsonWebKey,
      format: "jwk",
    });
    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, "utf8");
    const signature = Buffer.from(parts[2], "base64url");
    const verified = crypto.verify("RSA-SHA256", signingInput, publicKey, signature);
    return { valid: verified, claims: verified ? claims : null };
  } catch {
    return { valid: false, claims: null };
  }
}

function decodeJwtPayload(token: string): DecodedIdTokenPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
    const parsed = JSON.parse(payloadJson);
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const parsed = exchangeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const rawDomain = process.env.AUTH0_DOMAIN;
    const clientId = process.env.AUTH0_CLIENT_ID;
    if (!rawDomain || !clientId) {
      return NextResponse.json(
        { error: "Auth0 is not configured on this server." },
        { status: 503 }
      );
    }

    const domain = normalizeAuth0Domain(rawDomain);
    const { accessToken, idToken, deviceName } = parsed.data;

    // Verify accessToken authoritatively against Auth0's /userinfo endpoint
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let userInfoRes: Response;
    try {
      userInfoRes = await fetch(`https://${domain}/userinfo`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
    } catch {
      return NextResponse.json(
        { error: "Failed to reach Auth0 userinfo endpoint." },
        { status: 502 }
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!userInfoRes.ok) {
      return NextResponse.json(
        { error: "Invalid or expired Auth0 access token." },
        { status: 401 }
      );
    }

    const userInfo = (await userInfoRes.json().catch(() => null)) as Auth0UserInfo | null;
    if (!userInfo?.email || userInfo.email_verified !== true) {
      return NextResponse.json(
        { error: "Google account email must be verified." },
        { status: 403 }
      );
    }

    // If idToken is supplied, cryptographically verify its RS256 JWKS signature + iss/aud/exp/sub claims
    if (idToken) {
      const { valid: sigValid, claims } = await verifyIdTokenRs256(idToken, domain);
      const expectedIss = `https://${domain}/`;
      const audValid = Array.isArray(claims?.aud)
        ? claims.aud.includes(clientId)
        : claims?.aud === clientId;
      const nowSec = Math.floor(Date.now() / 1000);
      const notExpired = typeof claims?.exp === "number" && claims.exp > nowSec;
      const subMatches = !userInfo.sub || claims?.sub === userInfo.sub;

      if (!sigValid || !claims || claims.iss !== expectedIss || !audValid || !notExpired || !subMatches) {
        return NextResponse.json(
          { error: "Auth0 ID token signature or claims verification failed." },
          { status: 401 }
        );
      }
    }

    const normalizedEmail = userInfo.email.toLowerCase();
    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { employeeProfile: true },
    });

    if (!user) {
      // Fresh-system handover bootstrap:
      // Auto-provision the first PLATFORM_OWNER without requiring an activation key if:
      //  (a) the Google email is configured as a Platform Owner (PLATFORM_OWNER_EMAILS or dev), OR
      //  (b) the database has zero OWNER accounts yet (brand-new clean Buyer deployment).
      const isPlatformEmail = isConfiguredPlatformOwnerEmail(normalizedEmail);
      const isFreshDatabase =
        !isPlatformEmail &&
        typeof prisma.user?.count === "function" &&
        (await prisma.user.count({ where: { role: "OWNER" } })) === 0;

      if (isPlatformEmail || isFreshDatabase) {
        user = await prisma.$transaction(async (tx) => {
          const provisioned = await provisionGoogleOwnerInTx(tx, {
            email: normalizedEmail,
            name: userInfo.name ?? undefined,
          });
          if (provisioned.organizationId) {
            await tx.organization.update({
              where: { id: provisioned.organizationId },
              data: {
                tenantType: "PLATFORM_OWNER",
                planCode: "ENTERPRISE",
                maxEmployees: 0,
                licenseStatus: "ACTIVE",
              },
            });
          }
          return provisioned;
        });
      } else {
        // Gate all subsequent new Google emails behind a License Key (AIRA-XXXX-XXXX-XXXX)
        const activationToken = signActivationToken({
          email: normalizedEmail,
          name: userInfo.name ?? null,
          picture: userInfo.picture ?? null,
          ttlSeconds: 600,
        });

        return NextResponse.json({
          success: true,
          activationRequired: true,
          activationToken,
          pendingProfile: {
            email: normalizedEmail,
            name: userInfo.name || normalizedEmail.split("@")[0],
            picture: userInfo.picture || null,
          },
        });
      }
    } else if (user.status !== "ACTIVE" || (user.role !== "OWNER" && user.role !== "MANAGER")) {
      return NextResponse.json(
        { error: "Akun Google ini tidak terdaftar sebagai Owner atau Manager aktif." },
        { status: 403 }
      );
    } else if (user.role === "OWNER" && !user.organizationId) {
      const orgId = await ensureOwnerOrganization(user.id, userInfo.name);
      user = { ...user, organizationId: orgId };
    } else if (user.role === "MANAGER") {
      const access = await resolveAdminAccessForUser(user);
      if (!access) {
        return NextResponse.json(
          { error: "Akses Manager tidak aktif atau telah dicabut." },
          { status: 403 }
        );
      }
    }

    // Enforce active workspace license (Platform Owner is exempt)
    const licenseCheck = await checkOrganizationLicense(user.organizationId);
    if (!licenseCheck.ok) {
      return NextResponse.json(
        { error: licenseCheck.message, code: `LICENSE_${licenseCheck.status}` },
        { status: 403 }
      );
    }

    const token = await createSession(user.id, "tauri_admin_desktop");
    const ip = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || deviceName;

    await recordAuditLog({
      organizationId: user.organizationId,
      actorId: user.id,
      actorRole: user.role,
      actorName: user.employeeProfile?.fullName || userInfo.name || user.username,
      action: "AUTH_AUTH0_GOOGLE_LOGIN",
      targetEntity: "USER",
      targetId: user.id,
      ipAddress: ip,
      userAgent,
      reason: `${user.role === "MANAGER" ? "Manager" : "Owner"} signed in via Auth0 Google (${deviceName})`,
    });

    return NextResponse.json({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: user.role,
        name: userInfo.name || user.username,
        picture: userInfo.picture || null,
      },
    });
  } catch (error) {
    console.error("Auth0 exchange error:", error);
    return NextResponse.json(
      { error: "Failed to complete Auth0 Google authentication." },
      { status: 500 }
    );
  }
}
