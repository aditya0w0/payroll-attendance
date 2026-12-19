import { describe, expect, it } from "vitest";
import { isAttendancePendingApproval, isAttendanceRejected } from "@/domain/models";

describe("Attendance approval & rejection state resolution", () => {
  const today = "2026-12-19";

  it("clears newly REJECTED records from Needs Approval immediately", () => {
    const rec = {
      status: "REJECTED" as const,
      checkOutTime: null,
      shiftDate: "2026-12-16",
      isEarlyCheckOut: false,
      earlyCheckOutApproved: false,
      manualCorrectionNote: "Owner rejected attendance exception from desktop console",
    };
    expect(isAttendanceRejected(rec)).toBe(true);
    expect(isAttendancePendingApproval(rec, today)).toBe(false);
  });

  it("clears historical EXCEPTION records that were already rejected before the fix", () => {
    const legacyRejected = {
      status: "EXCEPTION" as const,
      checkOutTime: null,
      shiftDate: "2026-12-16",
      isEarlyCheckOut: false,
      earlyCheckOutApproved: false,
      manualCorrectionNote: "Owner rejected attendance exception from desktop console",
    };
    expect(isAttendanceRejected(legacyRejected)).toBe(true);
    expect(isAttendancePendingApproval(legacyRejected, today)).toBe(false);

    const legacyRejectedId = {
      ...legacyRejected,
      manualCorrectionNote: "Ditolak oleh Owner dari konsol desktop",
    };
    expect(isAttendanceRejected(legacyRejectedId)).toBe(true);
    expect(isAttendancePendingApproval(legacyRejectedId, today)).toBe(false);
  });

  it("keeps genuinely unresolved exceptions, overdue missing check-outs, and unapproved early check-outs pending", () => {
    expect(
      isAttendancePendingApproval(
        {
          status: "EXCEPTION",
          checkOutTime: null,
          shiftDate: "2026-12-16",
          isEarlyCheckOut: false,
          earlyCheckOutApproved: false,
          manualCorrectionNote: null,
        },
        today
      )
    ).toBe(true);

    expect(
      isAttendancePendingApproval(
        {
          status: "CHECKED_IN",
          checkOutTime: null,
          shiftDate: "2026-12-18",
          isEarlyCheckOut: false,
          earlyCheckOutApproved: false,
          manualCorrectionNote: null,
        },
        today
      )
    ).toBe(true);

    expect(
      isAttendancePendingApproval(
        {
          status: "COMPLETED",
          checkOutTime: "2026-12-19T08:00:00Z",
          shiftDate: today,
          isEarlyCheckOut: true,
          earlyCheckOutApproved: false,
          manualCorrectionNote: null,
        },
        today
      )
    ).toBe(true);
  });
});
