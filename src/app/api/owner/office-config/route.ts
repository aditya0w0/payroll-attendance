import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { formatBssidList, formatIpList } from "@/lib/wifi-bssid";
import { requireTenantPermission } from "@/lib/rbac";

const configSchema = z.object({
  officeName: z.string().min(1, "Office name is required"),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusMeters: z.number().min(5).max(5000).default(50),
  officePublicIp: z.string().nullable().optional(),
  officeWifiBssids: z.string().nullable().optional(),
  allowBssidFallback: z.boolean().optional(),
  autoSyncIp: z.boolean().default(true),
  enforceWifiIp: z.boolean().default(false),
  enforceGeofence: z.boolean().default(true),
  maxGpsAccuracy: z.number().min(5).max(1000).default(80),
});

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireTenantPermission(req, "DASHBOARD_VIEW", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;

  const orgId = auth.access.organizationId;
  // Fast-path read without opening a locked transaction (99.99% of requests)
  const existingFast =
    typeof prisma.officeConfig?.findFirst === "function"
      ? await prisma.officeConfig.findFirst({
          where: { organizationId: orgId },
          orderBy: { updatedAt: "desc" },
        })
      : null;
  if (existingFast) {
    return NextResponse.json({ config: existingFast });
  }

  const config = await prisma.$transaction(async (tx) => {
    if (typeof tx.$executeRaw === "function") {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`office_cfg:${orgId}`}))`;
    }
    const existing = await tx.officeConfig.findFirst({
      where: { organizationId: orgId },
      orderBy: { updatedAt: "desc" },
    });
    if (existing) return existing;

    return tx.officeConfig.create({
      data: {
        organizationId: orgId,
        officeName: "Kantor Utama",
        latitude: 0,
        longitude: 0,
        radiusMeters: 50,
        officePublicIp: null,
        enforceWifiIp: false,
        enforceGeofence: true,
        maxGpsAccuracy: 80,
      },
    });
  });

  return NextResponse.json({ config });
}

export async function POST(req: Request) {
  const auth = await requireTenantPermission(req, "OFFICE_MANAGE", {
    unauthenticatedStatus: 403,
  });
  if (!auth.ok) return auth.response;
  if (auth.access.branchIds !== null) {
    return NextResponse.json(
      { error: "Organization-wide scope required to update default headquarters office settings" },
      { status: 403 }
    );
  }
  const current = {
    user: { id: auth.access.userId, username: auth.access.username, organizationId: auth.access.organizationId, role: auth.access.role },
  };

  try {
    const body = await req.json().catch(() => ({}));
    const parsed = configSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      officeName,
      latitude,
      longitude,
      radiusMeters,
      officePublicIp,
      officeWifiBssids,
      allowBssidFallback,
      autoSyncIp,
      enforceWifiIp,
      enforceGeofence,
      maxGpsAccuracy,
    } = parsed.data;

    if (
      typeof officeWifiBssids === "string" &&
      officeWifiBssids.trim().length > 0 &&
      !formatBssidList(officeWifiBssids)
    ) {
      return NextResponse.json(
        {
          error:
            "Format BSSID Wi-Fi tidak valid. Gunakan format MAC address seperti AA:BB:CC:11:22:33 (pisahkan koma untuk multi-AP).",
        },
        { status: 400 }
      );
    }

    const orgId = current.user.organizationId;
    const trimmedName = officeName.trim();
    const { updatedConfig, previousConfig } = await prisma.$transaction(async (tx) => {
      if (typeof tx.$executeRaw === "function") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`office_cfg:${orgId}`}))`;
      }
      const prev = await tx.officeConfig.findFirst({
        where: { organizationId: orgId },
        orderBy: { updatedAt: "desc" },
      });

      const normalizedOfficeIp = formatIpList(officePublicIp);
      const normalizedOfficeBssids =
        officeWifiBssids === undefined
          ? (prev?.officeWifiBssids ?? null)
          : formatBssidList(officeWifiBssids);
      const resolvedAllowBssidFallback =
        allowBssidFallback === undefined
          ? (prev?.allowBssidFallback ?? true)
          : allowBssidFallback;

      const cfg = prev
        ? await tx.officeConfig.update({
            where: { id: prev.id },
            data: {
              officeName: trimmedName,
              latitude,
              longitude,
              radiusMeters,
              officePublicIp: normalizedOfficeIp,
              officeWifiBssids: normalizedOfficeBssids,
              allowBssidFallback: resolvedAllowBssidFallback,
              autoSyncIp,
              enforceWifiIp,
              enforceGeofence,
              maxGpsAccuracy,
            },
          })
        : await tx.officeConfig.create({
            data: {
              organizationId: orgId,
              officeName: trimmedName,
              latitude,
              longitude,
              radiusMeters,
              officePublicIp: normalizedOfficeIp,
              officeWifiBssids: normalizedOfficeBssids,
              allowBssidFallback: resolvedAllowBssidFallback,
              autoSyncIp,
              enforceWifiIp,
              enforceGeofence,
              maxGpsAccuracy,
            },
          });

      return { updatedConfig: cfg, previousConfig: prev };
    });

    const ip = extractTrustedClientIp(req);

    await recordAuditLog({
      organizationId: orgId,
      actorId: current.user.id,
      actorRole: current.user.role,
      actorName: current.user.username,
      action: "OFFICE_CONFIG_UPDATED",
      targetEntity: "OFFICE_SETTINGS",
      targetId: updatedConfig.id,
      previousValues: previousConfig
        ? {
            officeName: previousConfig.officeName,
            latitude: previousConfig.latitude,
            longitude: previousConfig.longitude,
            radiusMeters: previousConfig.radiusMeters,
            officePublicIp: previousConfig.officePublicIp,
            officeWifiBssids: previousConfig.officeWifiBssids,
            allowBssidFallback: previousConfig.allowBssidFallback,
            enforceWifiIp: previousConfig.enforceWifiIp,
            enforceGeofence: previousConfig.enforceGeofence,
            maxGpsAccuracy: previousConfig.maxGpsAccuracy,
          }
        : null,
      newValues: {
        officeName: updatedConfig.officeName,
        latitude: updatedConfig.latitude,
        longitude: updatedConfig.longitude,
        radiusMeters: updatedConfig.radiusMeters,
        officePublicIp: updatedConfig.officePublicIp,
        officeWifiBssids: updatedConfig.officeWifiBssids,
        allowBssidFallback: updatedConfig.allowBssidFallback,
        enforceWifiIp: updatedConfig.enforceWifiIp,
        enforceGeofence: updatedConfig.enforceGeofence,
        maxGpsAccuracy: updatedConfig.maxGpsAccuracy,
      },
      ipAddress: ip,
      reason: "Owner updated office physical coordinates and WiFi/BSSID verification policy",
    });

    return NextResponse.json({
      success: true,
      message: "Konfigurasi lokasi kantor dan WiFi berhasil disimpan.",
      config: updatedConfig,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to update office configuration" },
      { status: 500 }
    );
  }
}
