import { describe, expect, it, vi } from "vitest";
import { DomainError } from "@/core/errors";
import { isSessionExpiredError, type ITransport, type ProxyRequest } from "@/core/transport";
import { AuthService } from "@/services/authService";
import { DashboardService } from "@/services/dashboardService";
import { en } from "@/i18n/en";
import { id } from "@/i18n/id";

function createMockTransport(overrides: Partial<ITransport> = {}): ITransport {
  return {
    isNativeDesktop: true,
    getConfig: vi.fn().mockResolvedValue({
      apiBaseUrl: "http://localhost:3000",
      auth0Domain: "tenant.us.auth0.com",
      auth0ClientId: "client_123",
      auth0Audience: null,
      callbackPort: 17845,
    }),
    saveConfig: vi.fn().mockImplementation(async (cfg) => cfg),
    restoreSession: vi.fn().mockResolvedValue({
      authenticated: false,
      user: null,
      provider: null,
    }),
    loginWithGoogle: vi.fn().mockResolvedValue({
      authenticated: true,
      user: {
        id: "owner_1",
        email: "owner@company.com",
        username: "owner",
        role: "OWNER",
        name: "Owner",
        picture: null,
      },
      provider: "auth0_google",
    }),
    activateOwner: vi.fn().mockResolvedValue({
      authenticated: true,
      user: {
        id: "owner_2",
        email: "newowner@company.com",
        username: "newowner",
        role: "OWNER",
        name: "New Owner",
        picture: null,
      },
      provider: "auth0_google",
    }),
    loginWithCredentials: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    request: vi.fn().mockResolvedValue({}),
    detectPublicIp: vi.fn().mockResolvedValue("203.0.113.10"),
    detectLocalNetwork: vi.fn().mockResolvedValue({
      localLanIp: "192.168.1.25",
      connectionType: "wifi",
      interfaceName: "en0",
      wifiSsid: "Office-5G",
      wifiBssid: "aa:bb:cc:11:22:33",
      gatewayIp: "192.168.1.1",
      gatewayMac: "aa:bb:cc:11:22:30",
    }),
    detectLocation: vi.fn().mockResolvedValue({ latitude: -6.2, longitude: 106.8, label: "Jakarta" }),
    checkForUpdate: vi.fn().mockResolvedValue({ available: false, currentVersion: "1.0.0" }),
    downloadAndInstallUpdate: vi.fn().mockResolvedValue(false),
    relaunchApp: vi.fn().mockResolvedValue(undefined),
    onUpdateProgress: vi.fn().mockResolvedValue(() => {}),
    ...overrides,
  };
}

function collectKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe("Desktop Admin Abstraction & i18n", () => {
  it("delegates AuthService calls strictly through injected ITransport", async () => {
    const transport = createMockTransport();
    const service = new AuthService(transport);

    const session = await service.loginWithGoogle();
    expect(session.authenticated).toBe(true);
    expect(session.user?.role).toBe("OWNER");
    expect(transport.loginWithGoogle).toHaveBeenCalledTimes(1);
  });

  it("delegates DashboardService analytics query through ITransport", async () => {
    const requestMock = vi.fn(async (_req: ProxyRequest) => ({
      success: true,
      range: "30d",
      summary: {
        totalActiveEmployees: 12,
        presentToday: 10,
        onTimeToday: 9,
        lateToday: 1,
        absentToday: 2,
        averageAttendanceRate: 92,
        totalLateMinutesInRange: 15,
        totalDeductionsInRange: 7500,
      },
      dailySeries: [],
    }));
    const transport = createMockTransport({
      request: requestMock as unknown as ITransport["request"],
    });
    const service = new DashboardService(transport);

    const res = await service.getAnalytics("30d");
    expect(res.summary.totalActiveEmployees).toBe(12);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      path: "/api/owner/analytics/attendance?range=30d",
    });
  });

  it("normalizes backend dailyTrends using rawDate and handles present>0 when scheduled=0", async () => {
    const requestMock = vi.fn(async () => ({
      success: true,
      range: "7d",
      endDate: "2026-12-16",
      kpi: {
        attendanceRatePercentage: 100,
        totalLateMinutes: 0,
        totalLateDeductions: 0,
      },
      dailyTrends: [
        { date: "15 Des", rawDate: "2026-12-15", scheduled: 0, hadir: 0, terlambat: 0, alpa: 0 },
        { date: "16 Des", rawDate: "2026-12-16", scheduled: 0, hadir: 1, terlambat: 0, alpa: 0 },
      ],
      employeeRoster: [
        {
          id: "emp_1",
          name: "Aditya Galang",
          employeeCode: "EMP-001",
          shiftName: "Shift Pagi",
          records: [
            {
              shiftDate: "2026-12-16",
              status: "CHECKED_IN",
              checkInTime: "2026-12-16T01:10:00.000Z",
              checkOutTime: null,
              lateMinutes: 0,
            },
          ],
        },
      ],
    }));
    const transport = createMockTransport({
      request: requestMock as unknown as ITransport["request"],
    });
    const service = new DashboardService(transport);

    const res = await service.getAnalytics("7d");
    expect(res.summary.presentToday).toBe(1);
    expect(res.dailySeries[0].attendanceRate).toBe(0);
    expect(res.dailySeries[1].date).toBe("2026-12-16");
    expect(res.dailySeries[1].label).toBe("16 Des");
    expect(res.dailySeries[1].presentCount).toBe(1);
    expect(res.dailySeries[1].attendanceRate).toBe(100);
  });

  it("normalizes serialized Rust AppError objects into DomainError", () => {
    const err = DomainError.fromUnknown({
      code: "API_ERROR",
      message: "Unauthorized",
      retryable: false,
      status: 403,
    });
    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe("API_ERROR");
    expect(err.status).toBe(403);
    expect(err.retryable).toBe(false);
    expect(err.message).toBe("Unauthorized");
  });

  it("maintains full key parity between English and Indonesian dictionaries", () => {
    const enKeys = collectKeys(en as unknown as Record<string, unknown>);
    const idKeys = collectKeys(id as unknown as Record<string, unknown>);
    expect(idKeys).toEqual(enKeys);
  });

  it("does not log out valid MANAGER sessions on Owner-only or missing-permission 403 errors", () => {
    expect(
      isSessionExpiredError(new DomainError("Owner authorization required", "API_ERROR", false, 403))
    ).toBe(false);
    expect(
      isSessionExpiredError(
        new DomainError("Missing required permission: PAYROLL_MANAGE", "API_ERROR", false, 403)
      )
    ).toBe(false);
    expect(
      isSessionExpiredError(
        new DomainError("Access denied for the requested branch", "API_ERROR", false, 403)
      )
    ).toBe(false);

    expect(
      isSessionExpiredError(new DomainError("Invalid or expired token", "AUTH_ERROR", false, 401))
    ).toBe(true);
    expect(
      isSessionExpiredError(new DomainError("Authentication required", "API_ERROR", false, 403))
    ).toBe(true);
    expect(
      isSessionExpiredError(new DomainError("Admin authorization required", "API_ERROR", false, 403))
    ).toBe(true);
    expect(
      isSessionExpiredError(
        new DomainError(
          "Lisensi workspace ditangguhkan. Hubungi administrator lisensi Anda.",
          "API_ERROR",
          false,
          403
        )
      )
    ).toBe(true);
  });
});
