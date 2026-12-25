import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getCurrentUserMock,
  validateAndConsumeQRTokenMock,
  recordAuditLogMock,
  recordTransactionalAuditLogMock,
  triggerBackgroundFlushMock,
  prismaMock,
} = vi.hoisted(() => {
  const txMock = {
    attendanceRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    qRScanLog: { create: vi.fn() },
  };
  return {
    getCurrentUserMock: vi.fn(),
    validateAndConsumeQRTokenMock: vi.fn(),
    recordAuditLogMock: vi.fn(),
    recordTransactionalAuditLogMock: vi.fn(),
    triggerBackgroundFlushMock: vi.fn(),
    prismaMock: {
      organization: { findUnique: vi.fn() },
      officeConfig: { findFirst: vi.fn() },
      deviceRegistration: { findFirst: vi.fn() },
      attendanceRecord: { findUnique: vi.fn(), findFirst: vi.fn() },
      $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
      __tx: txMock,
    },
  };
});

vi.mock("@/lib/auth", () => ({
  getCurrentUser: getCurrentUserMock,
}));
vi.mock("@/lib/db", () => ({
  prisma: prismaMock,
}));
vi.mock("@/lib/qr", () => ({
  validateAndConsumeQRToken: validateAndConsumeQRTokenMock,
}));
vi.mock("@/lib/audit", () => ({
  recordAuditLog: recordAuditLogMock,
  recordTransactionalAuditLog: recordTransactionalAuditLogMock,
}));
vi.mock("@/lib/audit-outbox", () => ({
  triggerBackgroundFlush: triggerBackgroundFlushMock,
}));

import { handleAttendanceScan } from "@/lib/attendance-scan-handler";
import { GET as getEmployeeDashboard } from "@/app/api/employee/dashboard/route";

const OFFICE_LAT = -6.930549;
const OFFICE_LNG = 109.658312;

function buildEmployeeSession() {
  return {
    sessionToken: "tok_emp_live",
    user: {
      id: "emp_user_geo",
      username: "aditya",
      role: "EMPLOYEE",
      organizationId: "org_geo",
      deviceRegistration: {
        id: "dev_geo_1",
        deviceFingerprint: "fp_nubia_1",
        deviceName: "nubia NX729J",
        isActive: true,
        credentialId: "cred_geo_1",
      },
      employeeProfile: {
        id: "emp_prof_geo",
        organizationId: "org_geo",
        fullName: "Aditya Galang",
        employeeId: "EMP-007",
        dailySalary: 150_000,
        shiftId: "shift_pagi",
        shift: {
          id: "shift_pagi",
          name: "Shift Pagi",
          startTime: "08:00",
          endTime: "17:00",
          isOvernight: false,
          gracePeriodMinutes: 10,
          deductionPolicy: {
            mode: "PER_MINUTE",
            rate: 500,
            gracePeriodMinutes: 10,
            maxDeductionPercent: 100,
          },
        },
      },
    },
  };
}

function buildOfficeConfig(overrides: Record<string, unknown> = {}) {
  return {
    id: "cfg_1",
    organizationId: "org_geo",
    officeName: "Kantor Pekalongan",
    latitude: OFFICE_LAT,
    longitude: OFFICE_LNG,
    radiusMeters: 50,
    maxGpsAccuracy: 80,
    officePublicIp: "36.68.53.55",
    officeWifiBssids: "aa:bb:cc:11:22:33, aa:bb:cc:11:22:34",
    allowBssidFallback: true,
    enforceGeofence: true,
    enforceWifiIp: true,
    ...overrides,
  };
}

function buildScanRequest(body: Record<string, unknown>, clientIp = "36.68.53.55") {
  return new Request("http://localhost:3001/api/qr/scan", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": clientIp,
    },
    body: JSON.stringify({
      token: "qr_valid_live",
      deviceFingerprint: "fp_nubia_1",
      clientPlatform: "FLUTTER_NATIVE",
      ...body,
    }),
  });
}

describe("Attendance geofence, indoor Wi-Fi priority, BSSID fallback & dashboard contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T03:00:00.000Z")); // 10:00 WIB inside 08:00-17:00 shift
    getCurrentUserMock.mockResolvedValue(buildEmployeeSession());
    prismaMock.organization.findUnique.mockResolvedValue({
      timezone: "Asia/Jakarta",
      name: "AiraPay Workspace",
    });
    prismaMock.deviceRegistration.findFirst.mockResolvedValue(null);
    prismaMock.attendanceRecord.findUnique.mockResolvedValue(null);
    prismaMock.attendanceRecord.findFirst.mockResolvedValue(null);
    validateAndConsumeQRTokenMock.mockResolvedValue({ valid: true, challengeId: "chal_ok" });
    prismaMock.__tx.attendanceRecord.create.mockResolvedValue({
      id: "att_created_1",
      status: "CHECKED_IN",
      checkInTime: new Date("2026-12-23T03:00:00.000Z"),
      lateMinutes: 0,
      lateDeduction: 0,
      netDailyEarnings: 150_000,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("GPS accuracy thresholds & indoor Wi-Fi balancing", () => {
    it("rejects GPS accuracy > 80m when employee is NOT on office Wi-Fi", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(
        buildOfficeConfig({ enforceWifiIp: false })
      );

      const res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + 0.0001,
            longitude: OFFICE_LNG,
            accuracy: 85,
            isMockLocation: false,
          },
          "198.51.100.44" // mobile cellular IP, does not match office IP
        )
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("GPS_LOW_ACCURACY");
      expect(body.accuracy).toBe(85);
      expect(body.maxAllowedAccuracy).toBe(80);
      expect(body.error).toContain("±85m");
      expect(body.error).toContain("80m");
    });

    it("allows indoor GPS accuracy up to 150m whenever office Wi-Fi matches (even if enforceWifiIp is false)", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(
        buildOfficeConfig({ enforceWifiIp: false })
      );

      const res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + 0.0002, // ~22m north
            longitude: OFFICE_LNG,
            accuracy: 120,
            isMockLocation: false,
          },
          "36.68.53.55" // matches officePublicIp
        )
      );

      expect(res.status).toBe(200);
      expect(prismaMock.__tx.attendanceRecord.create).toHaveBeenCalledTimes(1);
    });

    it("rejects indoor GPS accuracy > 150m even when connected to office Wi-Fi", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 155,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("GPS_LOW_ACCURACY");
      expect(body.maxAllowedAccuracy).toBe(150);
    });
  });

  describe("Geofence radius boundaries & measurement uncertainty buffer", () => {
    it.each([
      {
        label: "outside 50m radius on cellular (~90m away, ±12m -> effective ~84m > 50m)",
        latOffset: 0.00081, // ~90m
        accuracy: 12,
        clientIp: "198.51.100.20",
        enforceWifiIp: false,
        expectedStatus: 403,
        expectedCode: "GEO_OUT_OF_BOUNDS",
      },
      {
        label: "indoor drift ~85m with ±90m accuracy rescued by 50m Wi-Fi buffer (effective 35m <= 50m)",
        latOffset: 0.00076, // ~84.5m
        accuracy: 90,
        clientIp: "36.68.53.55",
        enforceWifiIp: true,
        expectedStatus: 200,
        expectedCode: undefined,
      },
      {
        label: "far outside (~130m) rejected even with 50m Wi-Fi buffer (effective 80m > 50m)",
        latOffset: 0.00117, // ~130m
        accuracy: 100,
        clientIp: "36.68.53.55",
        enforceWifiIp: true,
        expectedStatus: 403,
        expectedCode: "GEO_OUT_OF_BOUNDS",
      },
    ])("$label", async ({ latOffset, accuracy, clientIp, enforceWifiIp, expectedStatus, expectedCode }) => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig({ enforceWifiIp }));

      const res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + latOffset,
            longitude: OFFICE_LNG,
            accuracy,
            isMockLocation: false,
          },
          clientIp
        )
      );
      const body = await res.json();

      expect(res.status).toBe(expectedStatus);
      if (expectedCode) {
        expect(body.code).toBe(expectedCode);
        expect(body.accuracy).toBe(accuracy);
        expect(body.maxRadius).toBe(50);
        expect(body.error).toContain(`±${accuracy}m`);
      }
    });
  });

  describe("Anti-spoofing exact pin-copy & hardware Wi-Fi BSSID fallback", () => {
    it("blocks remote exact pin-copy (< 1e-7) when NOT on office Wi-Fi", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(
        buildOfficeConfig({ enforceWifiIp: false })
      );

      const res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT,
            longitude: OFFICE_LNG,
            accuracy: 12,
            isMockLocation: false,
          },
          "198.51.100.88"
        )
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("GPS_SPOOFING_DETECTED");
      expect(recordAuditLogMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: "CHEATING_ALERT_GPS_SPOOFING" })
      );
    });

    it("does NOT false-positive exact pin coordinates when physically on verified office Wi-Fi", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );

      expect(res.status).toBe(200);
      expect(prismaMock.__tx.attendanceRecord.create).toHaveBeenCalledTimes(1);
    });

    it("still blocks OS-reported isMockLocation:true even when on office Wi-Fi", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: true,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("GPS_SPOOFING_DETECTED");
    });

    it("passes attendance via native Wi-Fi BSSID fallback when dynamic ISP WAN IP rotates", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + 0.00015,
            longitude: OFFICE_LNG,
            accuracy: 15,
            isMockLocation: false,
            wifiBssid: "AA-BB-CC-11-22-34", // matches normalized 5G AP BSSID
            wifiSsid: "Kantor-5G",
            localLanIp: "192.168.1.44",
          },
          "36.68.99.200" // rotated ISP WAN IP
        )
      );

      expect(res.status).toBe(200);
      expect(recordAuditLogMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "WIFI_BSSID_FALLBACK_USED",
          newValues: expect.objectContaining({ matchedBssid: "aa:bb:cc:11:22:34" }),
        })
      );
    });

    it("matches dual-stack IPv4-mapped IPv6 and multi-IP allowlists seamlessly", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(
        buildOfficeConfig({ officePublicIp: "36.68.53.55, 2404:8000::1" })
      );

      const ipv6Res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + 0.0001,
            longitude: OFFICE_LNG,
            accuracy: 15,
            isMockLocation: false,
          },
          "2404:8000::1"
        )
      );
      expect(ipv6Res.status).toBe(200);

      const mappedRes = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + 0.0001,
            longitude: OFFICE_LNG,
            accuracy: 15,
            isMockLocation: false,
          },
          "::ffff:36.68.53.55"
        )
      );
      expect(mappedRes.status).toBe(200);
    });

    it("returns 403 WIFI_NOT_CONFIGURED when enforceWifiIp is true but neither IP nor BSSID is set", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(
        buildOfficeConfig({
          officePublicIp: null,
          officeWifiBssids: null,
          enforceWifiIp: true,
        })
      );

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      const body = await res.json();
      expect(res.status).toBe(403);
      expect(body.code).toBe("WIFI_NOT_CONFIGURED");
    });

    it("rejects missing GPS coordinates (400 GPS_REQUIRED) and Null Island (403 GPS_SPOOFING_DETECTED)", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const missingRes = await handleAttendanceScan(buildScanRequest({}));
      expect(missingRes.status).toBe(400);
      expect((await missingRes.json()).code).toBe("GPS_REQUIRED");

      const nullIslandRes = await handleAttendanceScan(
        buildScanRequest({
          latitude: 0,
          longitude: 0,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      expect(nullIslandRes.status).toBe(403);
      expect((await nullIslandRes.json()).code).toBe("GPS_SPOOFING_DETECTED");
    });
  });

  describe("Field shift edge cases: past-midnight overtime, abandoned shifts, duplicate & early checkout", () => {
    it("closes yesterday's open overtime shift (<= 18h old) instead of creating duplicate check-in", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());
      const openYesterday = {
        id: "att_overtime_yest",
        status: "CHECKED_IN",
        checkInTime: new Date(Date.now() - 8 * 60 * 60 * 1000), // 8h ago
        scheduledStartTime: new Date(Date.now() - 8 * 60 * 60 * 1000),
        scheduledEndTime: new Date(Date.now() - 30 * 60 * 1000), // already past end time
        lateMinutes: 0,
        lateDeduction: 0,
        dailySalarySnapshot: 150_000,
        netDailyEarnings: 150_000,
        deductionPolicySnapshot: JSON.stringify({
          mode: "PER_MINUTE",
          rate: 500,
          gracePeriodMinutes: 10,
        }),
      };
      // First lookup (today) -> null; second lookup (yesterday) -> openYesterday
      prismaMock.attendanceRecord.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(openYesterday);
      prismaMock.__tx.attendanceRecord.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.__tx.attendanceRecord.findUnique.mockResolvedValue({
        ...openYesterday,
        status: "COMPLETED",
      });

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 12,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.action).toBe("CHECK_OUT");
      expect(prismaMock.__tx.attendanceRecord.create).not.toHaveBeenCalled();
      expect(prismaMock.__tx.attendanceRecord.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "att_overtime_yest", status: "CHECKED_IN" },
        })
      );
    });

    it("ignores abandoned yesterday shift (> 18h old) so employee is never locked out of today's check-in", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());
      prismaMock.attendanceRecord.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: "att_abandoned",
          status: "CHECKED_IN",
          checkInTime: new Date(Date.now() - 22 * 60 * 60 * 1000), // 22h ago (> 18h)
          scheduledEndTime: new Date(Date.now() - 14 * 60 * 60 * 1000),
        });

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 12,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.action).toBe("CHECK_IN");
      expect(prismaMock.__tx.attendanceRecord.create).toHaveBeenCalledTimes(1);
    });

    it("blocks duplicate scan when today's attendance is already COMPLETED", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());
      prismaMock.attendanceRecord.findUnique.mockResolvedValueOnce({
        id: "att_done",
        status: "COMPLETED",
        checkInTime: new Date(Date.now() - 9 * 60 * 60 * 1000),
        checkOutTime: new Date(Date.now() - 5 * 60 * 1000),
      });

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 12,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(409);
      expect(body.code).toBe("SHIFT_ALREADY_COMPLETED");
    });

    it("requires forceEarlyCheckout + non-empty reason when checking out before scheduled shift end", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());
      const openRecord = {
        id: "att_early_req",
        status: "CHECKED_IN",
        checkInTime: new Date(Date.now() - 120_000),
        scheduledStartTime: new Date(Date.now() - 120_000),
        scheduledEndTime: new Date(Date.now() + 3 * 60 * 60 * 1000), // 3h left
        lateMinutes: 0,
        lateDeduction: 0,
        dailySalarySnapshot: 150_000,
        netDailyEarnings: 150_000,
      };
      prismaMock.attendanceRecord.findUnique.mockResolvedValue(openRecord);

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT + 0.0001,
          longitude: OFFICE_LNG,
          accuracy: 12,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("EARLY_CHECKOUT_RESTRICTED");
      expect(validateAndConsumeQRTokenMock).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/employee/dashboard officeGeofence telemetry contract", () => {
    it("returns 401 when unauthenticated", async () => {
      getCurrentUserMock.mockResolvedValue(null);
      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      expect(res.status).toBe(401);
    });

    it("exposes officeGeofence coordinates & accuracy ceiling for Flutter live distance gauge", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store, max-age=0");
      expect(body.security).toEqual({
        enforceGeofence: true,
        enforceWifiIp: true,
        hasBssidFallback: true,
        hasPasskey: true,
        officeGeofence: {
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          radiusMeters: 50,
          maxGpsAccuracy: 80,
        },
      });
    });

    it("resolves branch-specific OfficeConfig when employee belongs to a branch and falls back to org config otherwise", async () => {
      const session = buildEmployeeSession();
      (session.user.employeeProfile as any).branchId = "branch_2";
      getCurrentUserMock.mockResolvedValue(session);

      const branchCfg = buildOfficeConfig({
        id: "cfg_branch_2",
        branchId: "branch_2",
        latitude: -6.99,
        longitude: 110.42,
        radiusMeters: 120,
        enforceGeofence: false,
      });
      prismaMock.officeConfig.findFirst.mockResolvedValueOnce(branchCfg);

      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.security.enforceGeofence).toBe(false);
      expect(body.security.officeGeofence).toEqual({
        latitude: -6.99,
        longitude: 110.42,
        radiusMeters: 120,
        maxGpsAccuracy: 80,
      });
      expect(prismaMock.officeConfig.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId: "org_geo", branchId: "branch_2" },
        })
      );
    });

    it("skips impossible-travel GPS rejection on checkout when enforceGeofence is disabled", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValue(
        buildOfficeConfig({ enforceGeofence: false, enforceWifiIp: false })
      );
      const openRecord = {
        id: "att_remote_out",
        status: "CHECKED_IN",
        checkInTime: new Date(Date.now() - 120_000),
        scheduledStartTime: new Date(Date.now() - 8 * 60 * 60 * 1000),
        scheduledEndTime: new Date(Date.now() - 60_000),
        checkInLatitude: OFFICE_LAT,
        checkInLongitude: OFFICE_LNG,
        lateMinutes: 0,
        lateDeduction: 0,
        dailySalarySnapshot: 150_000,
        netDailyEarnings: 150_000,
        deductionPolicySnapshot: JSON.stringify({
          mode: "PER_MINUTE",
          rate: 500,
          gracePeriodMinutes: 10,
        }),
      };
      prismaMock.attendanceRecord.findUnique.mockResolvedValueOnce(openRecord);
      prismaMock.__tx.attendanceRecord.updateMany.mockResolvedValue({ count: 1 });

      // Simulate ~15km jump in 2 minutes (~450 km/h) when geofence is intentionally disabled
      const res = await handleAttendanceScan(
        buildScanRequest(
          {
            latitude: OFFICE_LAT + 0.135,
            longitude: OFFICE_LNG,
            accuracy: 15,
            isMockLocation: false,
          },
          "198.51.100.99"
        )
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.action).toBe("CHECK_OUT");
    });

    it("fails closed with 403 OFFICE_LOCATION_NOT_CONFIGURED when Owner has no officeConfig or Null Island coordinates", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValueOnce(null);

      const missingCfgRes = await handleAttendanceScan(
        buildScanRequest({
          latitude: -6.2088,
          longitude: 106.8456,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      expect(missingCfgRes.status).toBe(403);
      expect((await missingCfgRes.json()).code).toBe("OFFICE_LOCATION_NOT_CONFIGURED");

      prismaMock.officeConfig.findFirst.mockResolvedValueOnce(
        buildOfficeConfig({ latitude: 0, longitude: 0, enforceGeofence: true })
      );

      const zeroPinRes = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      expect(zeroPinRes.status).toBe(403);
      expect((await zeroPinRes.json()).code).toBe("OFFICE_LOCATION_NOT_CONFIGURED");
    });

    it("exposes officeGeofence as null on GET /api/employee/dashboard when office pin is still unconfigured (0, 0)", async () => {
      prismaMock.officeConfig.findFirst.mockResolvedValueOnce(
        buildOfficeConfig({ latitude: 0, longitude: 0, enforceGeofence: true })
      );

      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.security.enforceGeofence).toBe(true);
      expect(body.security.officeGeofence).toBeNull();
    });

    it("prefers newer org-wide OfficeConfig over an older stale orphan branch OfficeConfig", async () => {
      const session = buildEmployeeSession();
      (session.user.employeeProfile as any).branchId = "branch_stale";
      getCurrentUserMock.mockResolvedValue(session);

      const staleBranchCfg = buildOfficeConfig({
        id: "cfg_branch_old",
        branchId: "branch_stale",
        latitude: 0,
        longitude: 0,
        enforceGeofence: true,
        updatedAt: new Date("2026-12-01T00:00:00.000Z"),
      });
      const freshOrgCfg = buildOfficeConfig({
        id: "cfg_org_fresh",
        branchId: null,
        latitude: OFFICE_LAT,
        longitude: OFFICE_LNG,
        radiusMeters: 75,
        enforceGeofence: true,
        updatedAt: new Date("2026-12-20T00:00:00.000Z"),
      });
      prismaMock.officeConfig.findFirst
        .mockResolvedValueOnce(staleBranchCfg)
        .mockResolvedValueOnce(freshOrgCfg);

      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.security.officeGeofence).toEqual({
        latitude: OFFICE_LAT,
        longitude: OFFICE_LNG,
        radiusMeters: 75,
        maxGpsAccuracy: 80,
      });
      expect(prismaMock.officeConfig.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId: "org_geo", branchId: null },
        })
      );
    });

    it("does not leak another branch's newer OfficeConfig onto an employee's assigned branch", async () => {
      const session = buildEmployeeSession();
      (session.user.employeeProfile as any).branchId = "branch_a";
      getCurrentUserMock.mockResolvedValue(session);

      const branchACfg = buildOfficeConfig({
        id: "cfg_branch_a",
        branchId: "branch_a",
        latitude: -6.91,
        longitude: 107.61,
        radiusMeters: 60,
        enforceGeofence: true,
        updatedAt: new Date("2026-12-10T00:00:00.000Z"),
      });
      // Query 1: branch_a config -> found; Query 2: org-wide (branchId: null) -> null (branch_b is excluded)
      prismaMock.officeConfig.findFirst
        .mockResolvedValueOnce(branchACfg)
        .mockResolvedValueOnce(null);

      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.security.officeGeofence).toEqual({
        latitude: -6.91,
        longitude: 107.61,
        radiusMeters: 60,
        maxGpsAccuracy: 80,
      });
      expect(prismaMock.officeConfig.findFirst).toHaveBeenCalledTimes(2);
      expect(prismaMock.officeConfig.findFirst).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { organizationId: "org_geo", branchId: null },
        })
      );
    });
  });

  describe("Shift early check-in window & post-shift guard", () => {
    function buildEveningShiftSession(earlyCheckInMinutes?: number) {
      const session = buildEmployeeSession();
      session.user.employeeProfile.shift = {
        ...session.user.employeeProfile.shift,
        name: "Regular Shift",
        startTime: "17:00",
        endTime: "21:01",
        isOvernight: false,
        ...(earlyCheckInMinutes !== undefined ? { earlyCheckInMinutes } : {}),
      } as any;
      return session;
    }

    it("rejects check-in at 13:52 WIB for a 17:00 shift (default 60m window) without consuming QR token", async () => {
      vi.setSystemTime(new Date("2026-12-23T06:52:00.000Z")); // 13:52 WIB
      getCurrentUserMock.mockResolvedValue(buildEveningShiftSession());
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("EARLY_CHECKIN_RESTRICTED");
      expect(body.scheduledStartTime).toBe("17:00");
      expect(body.earliestCheckInTime).toBe("16:00");
      expect(body.earlyCheckInMinutes).toBe(60);
      expect(validateAndConsumeQRTokenMock).not.toHaveBeenCalled();
    });

    it("respects per-shift configurable earlyCheckInMinutes (blocks 16:20, allows 16:30 for 30m window)", async () => {
      getCurrentUserMock.mockResolvedValue(buildEveningShiftSession(30));
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      vi.setSystemTime(new Date("2026-12-23T09:20:00.000Z")); // 16:20 WIB (40m before 17:00)
      const earlyRes = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      const earlyBody = await earlyRes.json();
      expect(earlyRes.status).toBe(403);
      expect(earlyBody.code).toBe("EARLY_CHECKIN_RESTRICTED");
      expect(earlyBody.earliestCheckInTime).toBe("16:30");
      expect(validateAndConsumeQRTokenMock).not.toHaveBeenCalled();

      vi.setSystemTime(new Date("2026-12-23T09:30:00.000Z")); // 16:30 WIB (exactly 30m before 17:00)
      const okRes = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      const okBody = await okRes.json();
      expect(okRes.status).toBe(200);
      expect(okBody.action).toBe("CHECK_IN");
      expect(validateAndConsumeQRTokenMock).toHaveBeenCalledTimes(1);
    });

    it("rejects check-in after shift has already ended (21:05 WIB for 17:00-21:01) without consuming QR token", async () => {
      vi.setSystemTime(new Date("2026-12-23T14:05:00.000Z")); // 21:05 WIB
      getCurrentUserMock.mockResolvedValue(buildEveningShiftSession(60));
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.code).toBe("SHIFT_WINDOW_CLOSED");
      expect(body.scheduledEndTime).toBe("21:01");
      expect(validateAndConsumeQRTokenMock).not.toHaveBeenCalled();
    });

    it("still allows overtime CHECK_OUT past scheduledEndTime when already CHECKED_IN", async () => {
      vi.setSystemTime(new Date("2026-12-23T14:30:00.000Z")); // 21:30 WIB (29m overtime)
      getCurrentUserMock.mockResolvedValue(buildEveningShiftSession(60));
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());
      prismaMock.attendanceRecord.findUnique.mockResolvedValueOnce({
        id: "att_open_1",
        status: "CHECKED_IN",
        checkInTime: new Date("2026-12-23T10:00:00.000Z"), // 17:00 WIB
        scheduledStartTime: new Date("2026-12-23T10:00:00.000Z"),
        scheduledEndTime: new Date("2026-12-23T14:01:00.000Z"), // 21:01 WIB
        dailySalarySnapshot: 150_000,
        lateMinutes: 0,
        deductionPolicySnapshot: JSON.stringify({
          mode: "PER_MINUTE",
          rate: 500,
          gracePeriodMinutes: 10,
          maxDeductionPercent: 100,
        }),
        checkInLatitude: OFFICE_LAT,
        checkInLongitude: OFFICE_LNG,
      });
      prismaMock.__tx.attendanceRecord.updateMany.mockResolvedValue({ count: 1 });

      const res = await handleAttendanceScan(
        buildScanRequest({
          latitude: OFFICE_LAT,
          longitude: OFFICE_LNG,
          accuracy: 10,
          isMockLocation: false,
        })
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.action).toBe("CHECK_OUT");
    });

    it("exposes earlyCheckInMinutes and checkInStatus in GET /api/employee/dashboard", async () => {
      vi.setSystemTime(new Date("2026-12-23T06:52:00.000Z")); // 13:52 WIB
      getCurrentUserMock.mockResolvedValue(buildEveningShiftSession(45));
      prismaMock.officeConfig.findFirst.mockResolvedValue(buildOfficeConfig());

      const res = await getEmployeeDashboard(new Request("http://localhost:3001/api/employee/dashboard"));
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.employee.shift.earlyCheckInMinutes).toBe(45);
      expect(body.today.earliestCheckInTime).toBe("16:15");
      expect(body.today.checkInOpen).toBe(false);
      expect(body.today.checkInStatus).toBe("TOO_EARLY");
    });
  });
});
