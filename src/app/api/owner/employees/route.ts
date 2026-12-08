import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { requireOwnerOrgId } from "@/lib/tenant";

const createEmployeeSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters"),
  employeeId: z.string().min(2, "Employee ID is required"),
  username: z.string().min(3, "Username must be at least 3 characters"),
  email: z.string().email("Valid email is required"),
  initialPassword: z.string().min(6, "Password must be at least 6 characters"),
  dailySalary: z
    .number()
    .int()
    .positive("Daily salary must be a positive integer in IDR")
    .max(50_000_000, "Daily salary exceeds maximum allowed limit"),
  shiftId: z.string().min(1, "Shift must be selected"),
  employmentStatus: z.enum(["PERMANENT", "CONTRACT", "PROBATION"]).default("PERMANENT"),
  position: z.string().trim().max(60).nullable().optional(),
  bankAccount: z.string().trim().max(80).nullable().optional(),
});

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const current = await getCurrentUser(req);
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const orgId = await requireOwnerOrgId(current.user);
  const employees = await prisma.employeeProfile.findMany({
    where: { organizationId: orgId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          status: true,
          createdAt: true,
          deviceRegistration: true,
        },
      },
      shift: {
        include: {
          deductionPolicy: true,
        },
      },
      salaryHistory: {
        orderBy: { effectiveDate: "desc" },
        take: 5,
      },
    },
    orderBy: { fullName: "asc" },
  });

  return NextResponse.json({ employees });
}

export async function POST(req: NextRequest) {
  const current = await getCurrentUser(req);
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const result = createEmployeeSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: "Validation error", details: result.error.flatten() },
        { status: 400 }
      );
    }

    const {
      fullName,
      employeeId,
      username,
      email,
      initialPassword,
      dailySalary,
      shiftId,
      employmentStatus,
      position,
      bankAccount,
    } = result.data;

    const orgId = current.user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization workspace required" }, { status: 403 });
    }

    // Verify shiftId belongs to caller's tenant (prevents cross-tenant FK binding)
    const validShift = await prisma.shift.findFirst({
      where: { id: shiftId, organizationId: orgId },
      select: { id: true },
    });
    if (!validShift) {
      return NextResponse.json({ error: "Selected shift not found in workspace" }, { status: 404 });
    }

    // Check existing email or username globally, and employeeId scoped to this organization
    const [existingAccount, existingTenantCode] = await Promise.all([
      prisma.user.findFirst({
        where: {
          OR: [
            { email: email.toLowerCase() },
            { username: username.toLowerCase() },
          ],
        },
        select: { id: true },
      }),
      prisma.employeeProfile.findFirst({
        where: {
          organizationId: orgId,
          employeeId,
        },
        select: { id: true },
      }),
    ]);

    if (existingAccount || existingTenantCode) {
      return NextResponse.json(
        { error: "An employee with this email, username, or Employee ID already exists." },
        { status: 400 }
      );
    }

    const passwordHash = await bcrypt.hash(initialPassword, 10);

    const newEmployee = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          organizationId: orgId,
          email: email.toLowerCase(),
          username: username.toLowerCase(),
          passwordHash,
          role: "EMPLOYEE",
          status: "ACTIVE",
          employeeProfile: {
            create: {
              organizationId: orgId,
              fullName,
              employeeId,
              position: position || null,
              bankAccount: bankAccount || null,
              dailySalary,
              shiftId,
              employmentStatus,
            },
          },
        },
        include: { employeeProfile: true },
      });

      // Record baseline salary history
      if (user.employeeProfile) {
        await tx.employeeSalaryHistory.create({
          data: {
            employeeId: user.employeeProfile.id,
            previousSalary: 0,
            newSalary: dailySalary,
            reason: "Initial onboarding salary",
            changedByUserId: current.user.id,
          },
        });
      }

      return user;
    });

    // Zero-Trust Audit Log
    await recordAuditLog({
      actorId: current.user.id,
      actorRole: "OWNER",
      actorName: current.user.username,
      action: "EMPLOYEE_CREATED",
      targetEntity: "EMPLOYEE",
      targetId: newEmployee.employeeProfile?.id,
      newValues: {
        fullName,
        employeeId,
        username,
        email,
        dailySalary,
        shiftId,
        employmentStatus,
      },
      reason: "Owner registered new employee profile",
    });

    return NextResponse.json({
      success: true,
      message: `Employee ${fullName} created successfully!`,
      employee: newEmployee.employeeProfile,
    });
  } catch (error: any) {
    console.error("Create employee error:", error);
    return NextResponse.json({ error: "Failed to create employee" }, { status: 500 });
  }
}
