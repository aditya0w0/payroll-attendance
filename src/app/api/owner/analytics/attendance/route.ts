import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { requireOwnerOrgId } from "@/lib/tenant";
import {
  getDateRangeList,
  computeAttendanceAnalytics,
} from "@/lib/attendance-analytics";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const current = await getCurrentUser(req, { lean: true });
    if (!current || current.user.role !== "OWNER") {
      return NextResponse.json(
        { error: "Unauthorized. Owner administrative privileges required." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const range = searchParams.get("range") || "7d";
    const employeeId = searchParams.get("employeeId") || undefined;

    const targetDates = getDateRangeList(range);

    const orgId = await requireOwnerOrgId(current.user);
    const [employees, attendanceRecords] = await Promise.all([
      prisma.employeeProfile.findMany({
        where: {
          organizationId: orgId,
          user: { status: "ACTIVE" },
          ...(employeeId ? { id: employeeId } : {}),
        },
        select: {
          id: true,
          fullName: true,
          employeeId: true,
          dailySalary: true,
          joinedAt: true,
          shift: {
            select: {
              id: true,
              name: true,
              applicableDays: true,
            },
          },
        },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: orgId,
          shiftDate: { in: targetDates },
          ...(employeeId ? { employeeId } : {}),
        },
        select: {
          id: true,
          employeeId: true,
          shiftDate: true,
          checkInTime: true,
          checkOutTime: true,
          status: true,
          lateMinutes: true,
          lateDeduction: true,
          netDailyEarnings: true,
        },
        orderBy: {
          checkInTime: "desc",
        },
      }),
    ]);

    const analytics = computeAttendanceAnalytics({
      range,
      employees,
      attendanceRecords,
      targetDates,
    });

    return NextResponse.json({
      success: true,
      ...analytics,
    });
  } catch (error: any) {
    console.error("Attendance analytics API error:", error);
    return NextResponse.json(
      { error: "Failed to compute attendance analytics" },
      { status: 500 }
    );
  }
}
