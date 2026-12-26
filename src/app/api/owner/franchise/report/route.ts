import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireTenantPermission } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/**
 * Privacy-safe aggregate-only franchise KPI report.
 * NEVER returns individual employees, salaries, attendance rows, devices, or audit logs.
 */
export async function GET(req: Request) {
  const auth = await requireTenantPermission(req, "FRANCHISE_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  const { searchParams } = new URL(req.url);
  const networkId = searchParams.get("networkId");

  const network = await prisma.franchiseNetwork.findFirst({
    where: {
      ownerOrgId: access.organizationId,
      ...(networkId ? { id: networkId } : {}),
    },
    orderBy: { createdAt: "desc" },
    include: {
      memberships: {
        where: { status: "ACTIVE" },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              locationLabel: true,
              timezone: true,
            },
          },
        },
      },
    },
  });

  if (!network) {
    return NextResponse.json({ error: "Franchise network not found" }, { status: 404 });
  }

  const consented = network.memberships.filter((m) => m.shareAggregateMetrics);
  const orgIds = consented.map((m) => m.organizationId);

  const todayMap = new Map<string, string>();
  for (const m of consented) {
    const tz = m.organization.timezone || "Asia/Jakarta";
    const dateKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    todayMap.set(m.organizationId, dateKey);
  }

  const [employeeCounts, branchCounts, attendanceRows] =
    orgIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          prisma.employeeProfile.groupBy({
            by: ["organizationId"],
            where: {
              organizationId: { in: orgIds },
              user: { status: "ACTIVE" },
            },
            _count: { _all: true },
          }),
          prisma.branch.groupBy({
            by: ["organizationId"],
            where: { organizationId: { in: orgIds }, isActive: true },
            _count: { _all: true },
          }),
          prisma.attendanceRecord.groupBy({
            by: ["organizationId", "shiftDate", "status"],
            where: {
              organizationId: { in: orgIds },
              shiftDate: { in: Array.from(new Set(todayMap.values())) },
            },
            _count: { _all: true },
          }),
        ]);

  const empCountMap = new Map<string, number>();
  for (const row of employeeCounts) {
    if (row.organizationId) empCountMap.set(row.organizationId, row._count._all);
  }
  const branchCountMap = new Map<string, number>();
  for (const row of branchCounts) {
    if (row.organizationId) branchCountMap.set(row.organizationId, row._count._all);
  }

  const outlets = consented.map((m) => {
    const orgId = m.organizationId;
    const todayKey = todayMap.get(orgId);
    const activeHeadcount = empCountMap.get(orgId) ?? 0;
    const activeBranches = branchCountMap.get(orgId) ?? 0;

    let presentToday = 0;
    let lateToday = 0;
    for (const row of attendanceRows) {
      if (row.organizationId !== orgId || row.shiftDate !== todayKey) continue;
      if (row.status === "EXCEPTION" || row.status === "REJECTED") continue;
      presentToday += row._count._all;
      if (row.status === "LATE_COMPLETED") lateToday += row._count._all;
    }

    const attendanceRatePercent =
      activeHeadcount > 0
        ? Math.min(100, Math.round((presentToday / activeHeadcount) * 1000) / 10)
        : 0;

    return {
      organizationId: orgId,
      name: m.organization.name,
      locationLabel: m.organization.locationLabel,
      activeBranches,
      activeHeadcount,
      presentToday,
      lateToday,
      attendanceRatePercent,
    };
  });

  const totalHeadcount = outlets.reduce((acc, o) => acc + o.activeHeadcount, 0);
  const totalPresentToday = outlets.reduce((acc, o) => acc + o.presentToday, 0);
  const totalLateToday = outlets.reduce((acc, o) => acc + o.lateToday, 0);

  return NextResponse.json({
    network: {
      id: network.id,
      name: network.name,
      code: network.code,
    },
    privacyMode: "AGGREGATE_ONLY",
    summary: {
      totalOutlets: network.memberships.length,
      consentedOutlets: outlets.length,
      totalHeadcount,
      totalPresentToday,
      totalLateToday,
      averageAttendanceRatePercent:
        totalHeadcount > 0
          ? Math.min(100, Math.round((totalPresentToday / totalHeadcount) * 1000) / 10)
          : 0,
    },
    outlets,
  });
}
