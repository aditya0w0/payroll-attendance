import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import {
  BUSINESS_TIMEZONE,
  determineActiveShiftDate,
  computeShiftTimestamps,
  formatJakartaDateTime,
  formatJakartaTime,
  subtractCalendarDay,
} from "@/lib/timezone";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const current = await getCurrentUser(req);
  if (!current || current.user.role !== "EMPLOYEE" || !current.user.employeeProfile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const employee = current.user.employeeProfile;
  const shift = employee.shift;
  const now = new Date();
  const orgId = employee.organizationId ?? current.user.organizationId ?? null;

  const rawEarlyWindow = (shift as { earlyCheckInMinutes?: number | null }).earlyCheckInMinutes;
  const earlyCheckInMinutes =
    typeof rawEarlyWindow === "number" && Number.isFinite(rawEarlyWindow)
      ? Math.max(0, Math.min(240, Math.round(rawEarlyWindow)))
      : 60;

  // Speculative WIB fast-path: run org, officeCfg, today, yesterday, and latest in 1 parallel DB wave
  const defaultShiftDate = determineActiveShiftDate(
    now,
    shift.startTime,
    shift.endTime,
    shift.isOvernight,
    BUSINESS_TIMEZONE,
    earlyCheckInMinutes
  );
  const defaultYesterdayShiftDate = subtractCalendarDay(defaultShiftDate);

  const activeRecordSelect = {
    id: true,
    shiftDate: true,
    checkInTime: true,
    checkOutTime: true,
    status: true,
    lateMinutes: true,
    lateDeduction: true,
    netDailyEarnings: true,
    dailySalarySnapshot: true,
  } as const;

  const employeeBranchId =
    (employee as { branchId?: string | null }).branchId ?? null;

  const officeCfgSelect = {
    latitude: true,
    longitude: true,
    radiusMeters: true,
    maxGpsAccuracy: true,
    enforceGeofence: true,
    enforceWifiIp: true,
    allowBssidFallback: true,
    officeWifiBssids: true,
    updatedAt: true,
  } as const;

  const [org, officeCfg, initialToday, initialYesterday, latestCompleted] = await Promise.all([
    orgId
      ? prisma.organization.findUnique({
          where: { id: orgId },
          select: { timezone: true, name: true },
        })
      : Promise.resolve(null),
    orgId
      ? (async () => {
          if (employeeBranchId) {
            const [branchCfg, orgWideCfg] = await Promise.all([
              prisma.officeConfig.findFirst({
                where: { organizationId: orgId, branchId: employeeBranchId },
                orderBy: { updatedAt: "desc" },
                select: officeCfgSelect,
              }),
              prisma.officeConfig.findFirst({
                where: { organizationId: orgId, branchId: null },
                orderBy: { updatedAt: "desc" },
                select: officeCfgSelect,
              }),
            ]);
            if (branchCfg && orgWideCfg) {
              const branchTs = branchCfg.updatedAt ? new Date(branchCfg.updatedAt).getTime() : 0;
              const orgTs = orgWideCfg.updatedAt ? new Date(orgWideCfg.updatedAt).getTime() : 0;
              return orgTs > branchTs ? orgWideCfg : branchCfg;
            }
            if (branchCfg ?? orgWideCfg) {
              return branchCfg ?? orgWideCfg;
            }
            return prisma.officeConfig.findFirst({
              where: { organizationId: orgId },
              orderBy: { updatedAt: "desc" },
              select: officeCfgSelect,
            });
          }
          return prisma.officeConfig.findFirst({
            where: { organizationId: orgId },
            orderBy: { updatedAt: "desc" },
            select: officeCfgSelect,
          });
        })()
      : Promise.resolve(null),
    prisma.attendanceRecord.findUnique({
      where: {
        employeeId_shiftDate: {
          employeeId: employee.id,
          shiftDate: defaultShiftDate,
        },
      },
      select: activeRecordSelect,
    }),
    prisma.attendanceRecord.findUnique({
      where: {
        employeeId_shiftDate: {
          employeeId: employee.id,
          shiftDate: defaultYesterdayShiftDate,
        },
      },
      select: activeRecordSelect,
    }),
    prisma.attendanceRecord.findFirst({
      where: {
        employeeId: employee.id,
        status: { in: ["COMPLETED", "LATE_COMPLETED"] },
      },
      select: {
        shiftDate: true,
        dailySalarySnapshot: true,
        scheduledStartTime: true,
        checkInTime: true,
        scheduledEndTime: true,
        checkOutTime: true,
        lateMinutes: true,
        lateDeduction: true,
        netDailyEarnings: true,
        status: true,
        shift: { select: { name: true } },
      },
      orderBy: { checkOutTime: "desc" },
    }),
  ]);

  const orgTimeZone = org?.timezone || BUSINESS_TIMEZONE;
  let shiftDate =
    orgTimeZone === BUSINESS_TIMEZONE
      ? defaultShiftDate
      : determineActiveShiftDate(
          now,
          shift.startTime,
          shift.endTime,
          shift.isOvernight,
          orgTimeZone,
          earlyCheckInMinutes
        );
  const yesterdayShiftDate =
    shiftDate === defaultShiftDate
      ? defaultYesterdayShiftDate
      : subtractCalendarDay(shiftDate);

  let todayRecord = initialToday;
  let openYesterday = initialYesterday;
  if (shiftDate !== defaultShiftDate) {
    [todayRecord, openYesterday] = await Promise.all([
      prisma.attendanceRecord.findUnique({
        where: {
          employeeId_shiftDate: {
            employeeId: employee.id,
            shiftDate,
          },
        },
        select: activeRecordSelect,
      }),
      prisma.attendanceRecord.findUnique({
        where: {
          employeeId_shiftDate: {
            employeeId: employee.id,
            shiftDate: yesterdayShiftDate,
          },
        },
        select: activeRecordSelect,
      }),
    ]);
  }

  let activeRecord = todayRecord;
  // Past-midnight overtime guard: match scan handler so open shifts from yesterday show CHECKED_IN
  if (
    !activeRecord &&
    openYesterday &&
    openYesterday.status === "CHECKED_IN" &&
    now.getTime() - new Date(openYesterday.checkInTime).getTime() <= 18 * 60 * 60 * 1000
  ) {
    activeRecord = openYesterday;
    shiftDate = yesterdayShiftDate;
  }

  const { scheduledStart, scheduledEnd } = computeShiftTimestamps(
    shiftDate,
    shift.startTime,
    shift.endTime,
    shift.isOvernight,
    orgTimeZone
  );

  let attendanceState: "NOT_CHECKED_IN" | "CHECKED_IN" | "COMPLETED" | "EXCEPTION" = "NOT_CHECKED_IN";
  if (activeRecord) {
    if (activeRecord.status === "COMPLETED" || activeRecord.status === "LATE_COMPLETED") {
      attendanceState = "COMPLETED";
    } else if (activeRecord.status === "EXCEPTION") {
      attendanceState = "EXCEPTION";
    } else {
      attendanceState = "CHECKED_IN";
    }
  }

  const hasConfiguredOfficePin = Boolean(
    officeCfg &&
      typeof officeCfg.latitude === "number" &&
      typeof officeCfg.longitude === "number" &&
      Number.isFinite(officeCfg.latitude) &&
      Number.isFinite(officeCfg.longitude) &&
      Math.abs(officeCfg.latitude) <= 90 &&
      Math.abs(officeCfg.longitude) <= 180 &&
      !(Math.abs(officeCfg.latitude) < 0.0001 && Math.abs(officeCfg.longitude) < 0.0001)
  );

  const earliestCheckIn = new Date(scheduledStart.getTime() - earlyCheckInMinutes * 60_000);
  const checkInStatus: "TOO_EARLY" | "OPEN" | "SHIFT_ENDED" =
    now.getTime() < earliestCheckIn.getTime()
      ? "TOO_EARLY"
      : now.getTime() >= scheduledEnd.getTime()
      ? "SHIFT_ENDED"
      : "OPEN";

  const isCompletedToday = attendanceState === "COMPLETED";

  return NextResponse.json({
    security: {
      enforceGeofence: officeCfg?.enforceGeofence ?? true,
      enforceWifiIp: officeCfg?.enforceWifiIp ?? false,
      hasBssidFallback: Boolean(
        officeCfg?.allowBssidFallback && officeCfg?.officeWifiBssids?.trim()
      ),
      hasPasskey: Boolean(
        current.user.deviceRegistration?.credentialId &&
          current.user.deviceRegistration?.isActive
      ),
      officeGeofence: hasConfiguredOfficePin && officeCfg
        ? {
            latitude: officeCfg.latitude,
            longitude: officeCfg.longitude,
            radiusMeters: officeCfg.radiusMeters,
            maxGpsAccuracy: officeCfg.maxGpsAccuracy,
          }
        : null,
    },
    employee: {
      id: employee.id,
      fullName: employee.fullName,
      employeeId: employee.employeeId,
      shift: {
        id: shift.id,
        name: shift.name,
        startTime: shift.startTime,
        endTime: shift.endTime,
        isOvernight: shift.isOvernight,
        gracePeriodMinutes: shift.gracePeriodMinutes,
        earlyCheckInMinutes,
        policy: shift.deductionPolicy,
      },
      device: current.user.deviceRegistration,
    },
    today: {
      shiftDate,
      timezone: orgTimeZone,
      scheduledStart: formatJakartaDateTime(scheduledStart, orgTimeZone),
      earliestCheckIn: formatJakartaDateTime(earliestCheckIn, orgTimeZone),
      earliestCheckInTime: formatJakartaTime(earliestCheckIn, false, orgTimeZone),
      earliestCheckInIso: earliestCheckIn.toISOString(),
      scheduledStartIso: scheduledStart.toISOString(),
      scheduledEndIso: scheduledEnd.toISOString(),
      checkInOpen: checkInStatus === "OPEN",
      checkInStatus,
      scheduledEnd: formatJakartaDateTime(scheduledEnd, orgTimeZone),
      state: attendanceState,
      activeRecord: activeRecord
        ? {
            id: activeRecord.id,
            checkInTime: formatJakartaDateTime(activeRecord.checkInTime, orgTimeZone),
            checkOutTime: formatJakartaDateTime(activeRecord.checkOutTime, orgTimeZone),
            checkInAtIso: activeRecord.checkInTime.toISOString(),
            checkOutAtIso: activeRecord.checkOutTime
              ? activeRecord.checkOutTime.toISOString()
              : null,
            status: activeRecord.status,
            lateMinutes: activeRecord.lateMinutes,
            // Final salary & deductions are ONLY revealed after Absen Pulang (COMPLETED)
            lateDeduction: isCompletedToday ? activeRecord.lateDeduction : null,
            netDailyEarnings: isCompletedToday ? activeRecord.netDailyEarnings : null,
            dailySalarySnapshot: isCompletedToday ? activeRecord.dailySalarySnapshot : null,
          }
        : null,
    },
    latestCompletedPayslip: latestCompleted
      ? {
          shiftDate: latestCompleted.shiftDate,
          shiftName: latestCompleted.shift.name,
          dailySalary: latestCompleted.dailySalarySnapshot,
          scheduledCheckIn: formatJakartaDateTime(latestCompleted.scheduledStartTime, orgTimeZone),
          actualCheckIn: formatJakartaDateTime(latestCompleted.checkInTime, orgTimeZone),
          scheduledCheckOut: formatJakartaDateTime(latestCompleted.scheduledEndTime, orgTimeZone),
          actualCheckOut: formatJakartaDateTime(latestCompleted.checkOutTime, orgTimeZone),
          lateDurationMinutes: latestCompleted.lateMinutes,
          lateDeduction: latestCompleted.lateDeduction,
          netDailyEarnings: latestCompleted.netDailyEarnings,
          status: latestCompleted.status,
        }
      : null,
  },
  {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
