import { describe, expect, it } from "vitest";
import {
  calculateEarlyCheckOutDeduction,
  calculateLateDeduction,
  resolveShiftGrossSalary,
} from "@/lib/payroll";
import {
  computeShiftDurationMinutes,
  computeShiftTimestamps,
  determineActiveShiftDate,
} from "@/lib/timezone";
import {
  extractKioskTokenFromRequest,
  generateKioskDisplayToken,
  hashKioskToken,
} from "@/lib/kiosk-token";

describe("Hourly salary & proportional (hourlyRate / 60) deduction engine", () => {
  it("computes scheduled shift gross pay for HOURLY employees (e.g. Rp 100k/hr x 8h = Rp 800k)", () => {
    const mins = computeShiftDurationMinutes("08:00", "16:00", false);
    expect(mins).toBe(480);

    const res = resolveShiftGrossSalary({
      salaryType: "HOURLY",
      dailySalary: 0,
      hourlyRate: 100_000,
      shiftDurationMinutes: mins,
    });
    expect(res.grossDailySalary).toBe(800_000);
    expect(res.effectiveHourlyRate).toBe(100_000);
  });

  it("deducts exactly hourlyRate / 60 per late minute in PROPORTIONAL_HOURLY mode", () => {
    const scheduled = new Date("2026-12-25T01:00:00.000Z"); // 08:00 WIB
    // 25 minutes after start, 10m grace -> 15 billable late minutes
    const actualCheckIn = new Date("2026-12-25T01:25:00.000Z");

    const calc = calculateLateDeduction(
      actualCheckIn,
      scheduled,
      800_000,
      {
        mode: "PROPORTIONAL_HOURLY",
        rate: 0,
        gracePeriodMinutes: 10,
        maxDeductionPercent: 100,
        employeeHourlyRate: 100_000,
        shiftDurationMinutes: 480,
      },
      10
    );

    expect(calc.isLate).toBe(true);
    expect(calc.lateMinutes).toBe(15);
    // (100,000 / 60) * 15 = 25,000 exact
    expect(calc.lateDeduction).toBe(25_000);
    expect(calc.netDailyEarnings).toBe(775_000);
  });

  it("deducts 100,000 / 60 = Rp 1,667 for 1 billable late minute", () => {
    const scheduled = new Date("2026-12-25T01:00:00.000Z");
    const actualCheckIn = new Date("2026-12-25T01:01:00.000Z");

    const calc = calculateLateDeduction(
      actualCheckIn,
      scheduled,
      800_000,
      {
        mode: "PROPORTIONAL_HOURLY",
        rate: 0,
        gracePeriodMinutes: 0,
        employeeHourlyRate: 100_000,
      },
      0
    );

    expect(calc.lateMinutes).toBe(1);
    expect(calc.lateDeduction).toBe(1_667);
    expect(calc.netDailyEarnings).toBe(798_333);
  });

  it("supports PROPORTIONAL_HOURLY for early check-out deductions as well", () => {
    const early = calculateEarlyCheckOutDeduction(30, 800_000, 25_000, {
      mode: "PROPORTIONAL_HOURLY",
      rate: 0,
      enableEarlyCheckOutDeduction: true,
      employeeHourlyRate: 100_000,
    });
    // 30 min early = 50,000 + 25,000 existing late = 75,000 total
    expect(early.earlyDeduction).toBe(50_000);
    expect(early.totalDeduction).toBe(75_000);
    expect(early.netDailyEarnings).toBe(725_000);
  });
});

describe("Midnight 00:00 shift scheduling & overnight rollover", () => {
  it("treats 16:00 - 00:00 as an 8-hour shift crossing midnight even if isOvernight is false", () => {
    expect(computeShiftDurationMinutes("16:00", "00:00", false)).toBe(480);

    const { scheduledStart, scheduledEnd } = computeShiftTimestamps(
      "2026-12-25",
      "16:00",
      "00:00",
      false,
      "Asia/Jakarta"
    );
    expect(scheduledEnd.getTime() - scheduledStart.getTime()).toBe(8 * 60 * 60 * 1000);
  });

  it("resolves early check-in before midnight (23:30 WIB) for a 00:00 - 08:00 shift to the next calendar day", () => {
    // 2026-12-25 23:30 WIB = 2026-12-25T16:30:00Z
    const now = new Date("2026-12-25T16:30:00.000Z");
    const shiftDate = determineActiveShiftDate(now, "00:00", "08:00", false, "Asia/Jakarta", 60);
    expect(shiftDate).toBe("2026-12-26");
  });
});

describe("KioskDisplayToken generation & extraction", () => {
  it("generates unique ksk_ tokens with deterministic SHA-256 hashes", () => {
    const a = generateKioskDisplayToken();
    const b = generateKioskDisplayToken();
    expect(a.plainToken.startsWith("ksk_")).toBe(true);
    expect(a.codePrefix.startsWith("KSK-")).toBe(true);
    expect(a.plainToken).not.toBe(b.plainToken);
    expect(hashKioskToken(a.plainToken)).toBe(a.tokenHash);
  });

  it("extracts kiosk token from header, Authorization Kiosk, and query string", () => {
    const tok = "ksk_0123456789abcdef0123456789abcdef";
    const r1 = new Request("https://example.com/api/kiosk/qr", {
      headers: { "x-kiosk-token": tok },
    });
    expect(extractKioskTokenFromRequest(r1)).toBe(tok);

    const r2 = new Request("https://example.com/api/kiosk/qr", {
      headers: { authorization: `Kiosk ${tok}` },
    });
    expect(extractKioskTokenFromRequest(r2)).toBe(tok);

    const r3 = new Request(`https://example.com/api/kiosk/qr?token=${tok}`);
    expect(extractKioskTokenFromRequest(r3)).toBe(tok);
  });
});
