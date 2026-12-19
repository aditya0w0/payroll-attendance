import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const current = await getCurrentUser(req);
  if (!current || current.user.role !== "EMPLOYEE" || !current.user.employeeProfile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const employee = current.user.employeeProfile;
  const orgId = employee.organizationId ?? current.user.organizationId ?? null;

  const [records, org] = await Promise.all([
    prisma.attendanceRecord.findMany({
      relationLoadStrategy: "join",
      where: { employeeId: employee.id },
      select: {
        id: true,
        shiftDate: true,
        checkInTime: true,
        checkOutTime: true,
        scheduledStartTime: true,
        scheduledEndTime: true,
        status: true,
        lateMinutes: true,
        dailySalarySnapshot: true,
        lateDeduction: true,
        netDailyEarnings: true,
        isEarlyCheckOut: true,
        earlyCheckOutMinutes: true,
        earlyCheckOutApproved: true,
        shift: {
          select: { name: true, startTime: true, endTime: true },
        },
      },
      orderBy: { checkInTime: "desc" },
      take: 60,
    }),
    orgId
      ? prisma.organization.findUnique({
          where: { id: orgId },
          select: { timezone: true },
        })
      : Promise.resolve(null),
  ]);

  const completed = records.filter((r) => r.status === "COMPLETED" || r.status === "LATE_COMPLETED");
  const totalEarned = completed.reduce((sum, r) => sum + r.netDailyEarnings, 0);
  const totalDeducted = completed.reduce((sum, r) => sum + r.lateDeduction, 0);
  const totalDays = completed.length;

  return NextResponse.json({
    timezone: org?.timezone || "Asia/Jakarta",
    summary: {
      totalCompletedDays: totalDays,
      totalEarned,
      totalDeducted,
    },
    records,
  });
}
