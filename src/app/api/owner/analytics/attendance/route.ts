import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBranchAccess, requireTenantPermission } from "@/lib/rbac";
import {
  getDateRangeList,
  computeAttendanceAnalytics,
} from "@/lib/attendance-analytics";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const auth = await requireTenantPermission(req, "DASHBOARD_VIEW", {
      unauthenticatedStatus: 403,
    });
    if (!auth.ok) return auth.response;
    const { access } = auth;

    const { searchParams } = new URL(req.url);
    const range = searchParams.get("range") || "7d";
    const employeeId = searchParams.get("employeeId") || undefined;
    const branchId = searchParams.get("branchId") || undefined;

    if (branchId) {
      const bc = requireBranchAccess(access, branchId);
      if (!bc.ok) return bc.response;
    }

    const targetDates = getDateRangeList(range);

    const orgId = access.organizationId;
    const empBranchFilter = branchId
      ? { branchId }
      : access.branchIds !== null
        ? { branchId: { in: access.branchIds } }
        : {};

    const employees = await prisma.employeeProfile.findMany({
      where: {
        organizationId: orgId,
        user: { status: "ACTIVE" },
        ...(employeeId ? { id: employeeId } : {}),
        ...empBranchFilter,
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
    });

    const employeeIds = employees.map((e) => e.id);
    const attendanceRecords =
      employeeIds.length === 0
        ? []
        : await prisma.attendanceRecord.findMany({
            where: {
              organizationId: orgId,
              shiftDate: { in: targetDates },
              employeeId: { in: employeeIds },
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
          });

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
