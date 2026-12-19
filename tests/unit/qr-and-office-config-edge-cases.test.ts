import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getCurrentUserMock,
  requireOwnerOrgIdMock,
  recordAuditLogMock,
  prismaMock,
} = vi.hoisted(() => {
  const txMock = {
    $executeRaw: vi.fn(),
    officeConfig: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
  return {
    getCurrentUserMock: vi.fn(),
    requireOwnerOrgIdMock: vi.fn(),
    recordAuditLogMock: vi.fn(),
    prismaMock: {
      qRChallenge: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        updateMany: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
      __tx: txMock,
    },
  };
});

vi.mock("@/lib/db", () => ({
  prisma: prismaMock,
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: getCurrentUserMock,
}));
vi.mock("@/lib/tenant", () => ({
  requireOwnerOrgId: requireOwnerOrgIdMock,
}));
vi.mock("@/lib/audit", () => ({
  recordAuditLog: recordAuditLogMock,
}));

import {
  getOrCreateActiveQRChallenge,
  validateAndConsumeQRToken,
  QR_ROTATION_SECONDS,
} from "@/lib/qr";
import {
  GET as getOfficeConfig,
  POST as postOfficeConfig,
} from "@/app/api/owner/office-config/route";
import {
  extractTrustedClientIp,
  isPrivateOrReservedIp,
} from "@/lib/client-ip";

describe("QR challenge queue, replay, expiry, cross-tenant & rotation edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reuses existing unexpired active QR challenge instead of churning DB rows", async () => {
    const expiresAt = new Date(Date.now() + 9_000);
    prismaMock.qRChallenge.findFirst.mockResolvedValue({
      id: "chal_active",
      token: "qr_existing_123",
      expiresAt,
    });

    const res = await getOrCreateActiveQRChallenge("org_1");
    expect(res.token).toBe("qr_existing_123");
    expect(res.secondsRemaining).toBeGreaterThanOrEqual(8);
    expect(res.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(prismaMock.qRChallenge.create).not.toHaveBeenCalled();

    const lean = await getOrCreateActiveQRChallenge("org_1", { includeDataUrl: false });
    expect(lean.token).toBe("qr_existing_123");
    expect(lean.qrDataUrl).toBeUndefined();
  });

  it("deactivates stale challenges and mints a fresh 15s token when none is active", async () => {
    prismaMock.qRChallenge.findFirst.mockResolvedValue(null);
    prismaMock.qRChallenge.create.mockImplementation(async ({ data }) => ({
      id: "chal_new",
      ...data,
    }));

    const res = await getOrCreateActiveQRChallenge("org_1");
    expect(res.token).toMatch(/^qr_[0-9a-f]{48}$/);
    expect(res.secondsRemaining).toBe(QR_ROTATION_SECONDS);
    expect(prismaMock.qRChallenge.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.qRChallenge.create).toHaveBeenCalledTimes(1);
  });

  it("flags unknown/forged QR token with 400 FORGED_QR + audit alert", async () => {
    prismaMock.qRChallenge.findUnique.mockResolvedValue(null);

    const res = await validateAndConsumeQRToken("qr_fake_xyz", "u1", "Budi", "1.2.3.4", "UA");
    expect(res.valid).toBe(false);
    expect(res.statusCode).toBe(400);
    expect(res.code).toBe("FORGED_QR");
    expect(res.cheatingDetected).toBe(true);
    expect(recordAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "CHEATING_ALERT_FORGED_QR" })
    );
  });

  it("rejects cross-tenant QR token (Org A employee scanning Org B Kiosk) with 403", async () => {
    prismaMock.qRChallenge.findUnique.mockResolvedValue({
      id: "chal_org_b",
      organizationId: "org_B",
      token: "qr_org_b",
      isActive: true,
      consumedAt: null,
      consumedByUserId: null,
      expiresAt: new Date(Date.now() + 10_000),
    });

    const res = await validateAndConsumeQRToken("qr_org_b", "u1", "Budi", "1.2.3.4", "UA", {
      organizationId: "org_A",
    });
    expect(res.valid).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.code).toBe("FORGED_QR");
    expect(res.cheatingDetected).toBe(true);
  });

  it("returns non-cheating 409 QR_QUEUE_ROTATING when next employee scans within 4s on-site", async () => {
    prismaMock.qRChallenge.findUnique.mockResolvedValue({
      id: "chal_q",
      organizationId: "org_1",
      token: "qr_queue",
      isActive: false,
      consumedAt: new Date(Date.now() - 2_000), // 2s ago
      consumedByUserId: "u_prev",
      expiresAt: new Date(Date.now() + 10_000),
    });

    const res = await validateAndConsumeQRToken("qr_queue", "u_next", "Siti", "36.68.53.55", "UA", {
      organizationId: "org_1",
      isWithinGeofenceAndWifi: true,
    });
    expect(res.valid).toBe(false);
    expect(res.statusCode).toBe(409);
    expect(res.code).toBe("QR_QUEUE_ROTATING");
    expect(res.cheatingDetected).toBe(false);
    expect(recordAuditLogMock).not.toHaveBeenCalled();
  });

  it("flags 409 QR_ALREADY_USED when consumed token is replayed after > 4s or from off-site", async () => {
    prismaMock.qRChallenge.findUnique.mockResolvedValue({
      id: "chal_replay",
      organizationId: "org_1",
      token: "qr_replayed",
      isActive: false,
      consumedAt: new Date(Date.now() - 8_000), // 8s ago
      consumedByUserId: "u_prev",
      expiresAt: new Date(Date.now() + 5_000),
    });
    prismaMock.user.findUnique.mockResolvedValue({
      username: "andi",
      employeeProfile: { fullName: "Andi Pratama" },
    });

    const res = await validateAndConsumeQRToken("qr_replayed", "u_cheat", "Budi", "198.51.100.1", "UA", {
      organizationId: "org_1",
      isWithinGeofenceAndWifi: false,
    });
    expect(res.valid).toBe(false);
    expect(res.statusCode).toBe(409);
    expect(res.code).toBe("QR_ALREADY_USED");
    expect(res.cheatingDetected).toBe(true);
    expect(recordAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "CHEATING_ALERT_QR_SHARING_REUSE" })
    );
  });

  it("flags expired QR past 15s TTL with 410 EXPIRED_QR", async () => {
    prismaMock.qRChallenge.findUnique.mockResolvedValue({
      id: "chal_exp",
      organizationId: "org_1",
      token: "qr_expired",
      isActive: true,
      consumedAt: null,
      consumedByUserId: null,
      expiresAt: new Date(Date.now() - 6_000),
    });

    const res = await validateAndConsumeQRToken("qr_expired", "u1", "Budi", "36.68.53.55", "UA", {
      organizationId: "org_1",
    });
    expect(res.valid).toBe(false);
    expect(res.statusCode).toBe(410);
    expect(res.code).toBe("EXPIRED_QR");
    expect(res.cheatingDetected).toBe(true);
  });

  it("handles atomic race condition (updateMany count === 0) gracefully for queue vs replay", async () => {
    const activeChallenge = {
      id: "chal_race",
      organizationId: "org_1",
      token: "qr_race",
      isActive: true,
      consumedAt: null,
      consumedByUserId: null,
      expiresAt: new Date(Date.now() + 10_000),
    };
    prismaMock.qRChallenge.findUnique
      .mockResolvedValueOnce(activeChallenge)
      .mockResolvedValueOnce({ consumedAt: new Date(Date.now() - 500) });
    prismaMock.qRChallenge.updateMany.mockResolvedValue({ count: 0 });

    const queueRes = await validateAndConsumeQRToken("qr_race", "u2", "Siti", "36.68.53.55", "UA", {
      organizationId: "org_1",
      isWithinGeofenceAndWifi: true,
    });
    expect(queueRes.code).toBe("QR_QUEUE_ROTATING");
    expect(queueRes.cheatingDetected).toBe(false);

    prismaMock.qRChallenge.findUnique
      .mockResolvedValueOnce(activeChallenge)
      .mockResolvedValueOnce({ consumedAt: new Date(Date.now() - 10_000) });
    const replayRes = await validateAndConsumeQRToken("qr_race", "u3", "Cheater", "198.51.100.5", "UA", {
      organizationId: "org_1",
      isWithinGeofenceAndWifi: false,
    });
    expect(replayRes.code).toBe("QR_ALREADY_USED");
    expect(replayRes.cheatingDetected).toBe(true);
  });

  it("parses quoted JSON QR payload and atomically burns valid token", async () => {
    prismaMock.qRChallenge.findUnique.mockResolvedValue({
      id: "chal_ok",
      organizationId: "org_1",
      token: "qr_clean_ok",
      isActive: true,
      consumedAt: null,
      consumedByUserId: null,
      expiresAt: new Date(Date.now() + 10_000),
    });
    prismaMock.qRChallenge.updateMany.mockResolvedValue({ count: 1 });

    const res = await validateAndConsumeQRToken(
      '\'{"t":"qr_clean_ok","exp":9999999999}\'',
      "u1",
      "Budi",
      "36.68.53.55",
      "UA",
      { organizationId: "org_1" }
    );
    expect(res.valid).toBe(true);
    expect(res.challengeId).toBe("chal_ok");
  });
});

describe("OfficeConfig API validation & BSSID preservation (/api/owner/office-config)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentUserMock.mockResolvedValue({
      user: { id: "owner_1", username: "owner", role: "OWNER", organizationId: "org_1" },
    });
    requireOwnerOrgIdMock.mockResolvedValue("org_1");
  });

  it("blocks non-OWNER access with 403 on GET and POST", async () => {
    getCurrentUserMock.mockResolvedValue({ user: { id: "emp_1", role: "EMPLOYEE" } });

    const g = await getOfficeConfig(new Request("http://localhost:3001/api/owner/office-config"));
    const p = await postOfficeConfig(
      new Request("http://localhost:3001/api/owner/office-config", {
        method: "POST",
        body: JSON.stringify({}),
      })
    );
    expect(g.status).toBe(403);
    expect(p.status).toBe(403);
  });

  it("auto-provisions default OfficeConfig on GET when tenant has none", async () => {
    prismaMock.__tx.officeConfig.findFirst.mockResolvedValue(null);
    prismaMock.__tx.officeConfig.create.mockResolvedValue({
      id: "cfg_init",
      officeName: "Kantor Utama",
      radiusMeters: 50,
    });

    const res = await getOfficeConfig(new Request("http://localhost:3001/api/owner/office-config"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.config.id).toBe("cfg_init");
  });

  it.each([
    { label: "latitude > 90", payload: { officeName: "HQ", latitude: 95, longitude: 109.6 } },
    { label: "longitude < -180", payload: { officeName: "HQ", latitude: -6.9, longitude: -185 } },
    { label: "radius < 5m", payload: { officeName: "HQ", latitude: -6.9, longitude: 109.6, radiusMeters: 2 } },
    {
      label: "malformed BSSID string",
      payload: {
        officeName: "HQ",
        latitude: -6.9,
        longitude: 109.6,
        officeWifiBssids: "not-a-valid-mac",
      },
    },
  ])("rejects invalid config ($label) with 400", async ({ payload }) => {
    const res = await postOfficeConfig(
      new Request("http://localhost:3001/api/owner/office-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
    );
    expect(res.status).toBe(400);
    expect(prismaMock.__tx.officeConfig.update).not.toHaveBeenCalled();
  });

  it("preserves existing officeWifiBssids when omitted and normalizes multi-IP allowlists", async () => {
    prismaMock.__tx.officeConfig.findFirst.mockResolvedValue({
      id: "cfg_existing",
      officeName: "Kantor Lama",
      latitude: -6.93,
      longitude: 109.65,
      radiusMeters: 50,
      officePublicIp: "36.68.53.55",
      officeWifiBssids: "aa:bb:cc:11:22:33",
      allowBssidFallback: true,
      enforceWifiIp: true,
      enforceGeofence: true,
      maxGpsAccuracy: 80,
    });
    prismaMock.__tx.officeConfig.update.mockImplementation(async ({ data }) => ({
      id: "cfg_existing",
      ...data,
    }));

    const res = await postOfficeConfig(
      new Request("http://localhost:3001/api/owner/office-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          officeName: "Kantor Baru",
          latitude: -6.930549,
          longitude: 109.658312,
          radiusMeters: 75,
          officePublicIp: "::ffff:36.68.53.55, 2404:8000::1",
          enforceWifiIp: true,
          enforceGeofence: true,
          maxGpsAccuracy: 80,
        }),
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.config.officePublicIp).toBe("36.68.53.55, 2404:8000::1");
    expect(body.config.officeWifiBssids).toBe("aa:bb:cc:11:22:33");
    expect(recordAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "OFFICE_CONFIG_UPDATED" })
    );
  });
});

describe("Trusted client IP extraction & private/reserved IP guards (src/lib/client-ip.ts)", () => {
  const originalCf = process.env.TRUST_CLOUDFLARE_HEADERS;

  afterEach(() => {
    if (originalCf === undefined) delete process.env.TRUST_CLOUDFLARE_HEADERS;
    else process.env.TRUST_CLOUDFLARE_HEADERS = originalCf;
  });

  it.each([
    { ip: "127.0.0.1", expected: true },
    { ip: "10.0.0.5", expected: true },
    { ip: "100.64.12.1", expected: true }, // CGNAT
    { ip: "169.254.169.254", expected: true }, // Cloud metadata
    { ip: "172.16.0.1", expected: true },
    { ip: "192.168.1.10", expected: true },
    { ip: "224.0.0.1", expected: true },
    { ip: "::1", expected: true },
    { ip: "fe80::1", expected: true },
    { ip: "fc00::1", expected: true },
    { ip: "not-an-ip", expected: true },
    { ip: "36.68.53.55", expected: false },
    { ip: "::ffff:36.68.53.55", expected: false },
    { ip: "2404:8000::1", expected: false },
  ])("isPrivateOrReservedIp($ip) -> $expected", ({ ip, expected }) => {
    expect(isPrivateOrReservedIp(ip)).toBe(expected);
  });

  it("ignores forged cf-connecting-ip unless TRUST_CLOUDFLARE_HEADERS=true and prefers x-vercel-forwarded-for", () => {
    delete process.env.TRUST_CLOUDFLARE_HEADERS;
    const req = new Request("http://localhost:3001/api/qr/scan", {
      headers: {
        "cf-connecting-ip": "36.68.53.55",
        "x-vercel-forwarded-for": "::ffff:198.51.100.7",
        "x-forwarded-for": "1.1.1.1, 2.2.2.2",
      },
    });
    expect(extractTrustedClientIp(req)).toBe("198.51.100.7");

    process.env.TRUST_CLOUDFLARE_HEADERS = "true";
    expect(extractTrustedClientIp(req)).toBe("36.68.53.55");
  });

  it("prioritizes x-real-ip over x-forwarded-for and falls back to 127.0.0.1 when headers absent", () => {
    delete process.env.TRUST_CLOUDFLARE_HEADERS;
    const realIpReq = new Request("http://localhost:3001/api/qr/scan", {
      headers: { "x-real-ip": "::ffff:36.68.53.55", "x-forwarded-for": "8.8.8.8" },
    });
    expect(extractTrustedClientIp(realIpReq)).toBe("36.68.53.55");

    const emptyReq = new Request("http://localhost:3001/api/qr/scan");
    expect(extractTrustedClientIp(emptyReq)).toBe("127.0.0.1");
  });
});
