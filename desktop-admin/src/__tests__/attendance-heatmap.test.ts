import { describe, expect, it } from "vitest";
import type { AttendanceRecordItem } from "@/domain/models";
import {
  buildEmployeeAttendanceProfile,
  classifyAttendanceRecord,
  getAttendanceNote,
  getAttendanceStatusPresentation,
} from "@/lib/attendanceHeatmap";

function makeRecord(overrides: Partial<AttendanceRecordItem> = {}): AttendanceRecordItem {
  return {
    id: overrides.id ?? "rec_1",
    employeeId: "emp_1",
    shiftId: "shift_1",
    shiftDate: overrides.shiftDate ?? "2026-12-25",
    checkInTime: "2026-12-25T10:00:00.000Z",
    checkOutTime: "2026-12-25T18:00:00.000Z",
    scheduledStartTime: "2026-12-25T10:00:00.000Z",
    scheduledEndTime: "2026-12-25T18:00:00.000Z",
    status: "COMPLETED",
    lateMinutes: 0,
    dailySalarySnapshot: 150000,
    lateDeduction: 0,
    netDailyEarnings: 150000,
    lateDeductionWaived: false,
    lateReviewDismissed: false,
    earlyCheckOutApproved: false,
    manualCorrectionNote: null,
    earlyCheckOutReason: null,
    correctedByUserId: null,
    employee: {
      fullName: "Aditya Pratama",
      employeeId: "EMP-001",
      position: "Barista",
      dailySalary: 150000,
    },
    shift: {
      name: "Shift Sore",
      startTime: "17:00",
      endTime: "22:00",
      gracePeriodMinutes: 10,
    },
    ...overrides,
  };
}

describe("attendanceHeatmap classification & status badges", () => {
  it("classifies untouched COMPLETED records as straight perfect attendance", () => {
    const rec = makeRecord({ shiftDate: "2026-12-25" });
    expect(classifyAttendanceRecord(rec, "2026-12-26")).toBe("perfect");

    const badgeId = getAttendanceStatusPresentation(rec, "2026-12-26", "id");
    expect(badgeId.tone).toBe("green");
    expect(badgeId.label).toBe("Tepat Waktu");

    const profile = buildEmployeeAttendanceProfile([rec], "2026-12-26", 16, "id");
    expect(profile.summary.standing).toBe("straight_perfect");
    expect(profile.summary.perfectDays).toBe(1);
    expect(profile.summary.excusedDays).toBe(0);
    expect(profile.summary.pureStreak).toBe(1);
    expect(profile.noteLogs).toHaveLength(0);
  });

  it("distinguishes waived deductions and manual abroad corrections from pure perfect attendance", () => {
    const pureDay = makeRecord({ id: "r1", shiftDate: "2026-12-24" });
    const abroadWaived = makeRecord({
      id: "r2",
      shiftDate: "2026-12-25",
      status: "COMPLETED",
      lateDeductionWaived: true,
      lateDeduction: 0,
      manualCorrectionNote: "due to abroad",
    });

    expect(classifyAttendanceRecord(abroadWaived, "2026-12-26")).toBe("excused");
    expect(getAttendanceNote(abroadWaived)).toBe("due to abroad");

    const badgeEn = getAttendanceStatusPresentation(abroadWaived, "2026-12-26", "en");
    expect(badgeEn.tone).toBe("blue");
    expect(badgeEn.label).toBe("Excused · Waived");

    const profile = buildEmployeeAttendanceProfile([abroadWaived, pureDay], "2026-12-26", 16, "en");
    expect(profile.summary.standing).toBe("clean_excused");
    expect(profile.summary.perfectDays).toBe(1);
    expect(profile.summary.excusedDays).toBe(1);
    expect(profile.summary.cleanStreak).toBe(2);
    expect(profile.summary.pureStreak).toBe(0);
    expect(profile.summary.onTimeRate).toBe(100);
    expect(profile.summary.purePerfectRate).toBe(50);
    expect(profile.noteLogs).toHaveLength(1);
    expect(profile.noteLogs[0].manualCorrectionNote).toBe("due to abroad");
  });

  it("marks manually corrected COMPLETED records without waive flag as Excused · Corrected", () => {
    const corrected = makeRecord({
      id: "r_corr",
      shiftDate: "2026-12-23",
      status: "COMPLETED",
      manualCorrectionNote: "Lupa scan pulang, dikonfirmasi owner",
      correctedByUserId: "usr_owner",
    });

    expect(classifyAttendanceRecord(corrected, "2026-12-26")).toBe("excused");
    const badgeId = getAttendanceStatusPresentation(corrected, "2026-12-26", "id");
    expect(badgeId.tone).toBe("purple");
    expect(badgeId.label).toBe("Dikoreksi · Izin");
  });

  it("classifies late, missing check-out, and rejected records accurately and builds 16-week grid", () => {
    const lateRec = makeRecord({
      id: "r_late",
      shiftDate: "2026-12-22",
      status: "LATE_COMPLETED",
      lateMinutes: 35,
      lateDeduction: 25000,
    });
    const missingOut = makeRecord({
      id: "r_miss",
      shiftDate: "2026-12-21",
      status: "CHECKED_IN",
      checkOutTime: null,
    });
    const pureToday = makeRecord({
      id: "r_today",
      shiftDate: "2026-12-26",
      status: "COMPLETED",
    });

    expect(classifyAttendanceRecord(lateRec, "2026-12-26")).toBe("late");
    expect(classifyAttendanceRecord(missingOut, "2026-12-26")).toBe("exception");

    const profile = buildEmployeeAttendanceProfile(
      [pureToday, lateRec, missingOut],
      "2026-12-26",
      16,
      "en"
    );

    expect(profile.weeks).toHaveLength(16);
    expect(profile.weeks.every((w) => w.length === 7)).toBe(true);
    // 2026-12-26 is Saturday (dayOfWeek = 5), so 2026-12-27 (Sunday) is future
    const lastWeek = profile.weeks[15];
    expect(lastWeek[5].date).toBe("2026-12-26");
    expect(lastWeek[5].state).toBe("perfect");
    expect(lastWeek[6].date).toBe("2026-12-27");
    expect(lastWeek[6].state).toBe("future");

    expect(profile.summary.standing).toBe("needs_attention");
    expect(profile.summary.lateDays).toBe(1);
    expect(profile.summary.exceptionDays).toBe(1);
    expect(profile.summary.totalDeductions).toBe(25000);
    expect(profile.summary.pureStreak).toBe(1);
    expect(profile.monthLabels.length).toBeGreaterThanOrEqual(3);
  });
});
