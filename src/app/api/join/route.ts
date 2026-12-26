import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { checkEmployeeSeatQuota } from "@/lib/rbac";

const joinRateMap = new Map<string, { count: number; resetAt: number }>();
const JOIN_RATE_LIMIT = 20;
const JOIN_WINDOW_MS = 10 * 60 * 1000;

function checkJoinRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = joinRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (joinRateMap.size >= 5000) {
      const firstKey = joinRateMap.keys().next().value;
      if (firstKey) joinRateMap.delete(firstKey);
    }
    joinRateMap.set(ip, { count: 1, resetAt: now + JOIN_WINDOW_MS });
    return true;
  }
  if (entry.count >= JOIN_RATE_LIMIT) {
    return false;
  }
  entry.count += 1;
  return true;
}

const joinPostSchema = z.object({
  joinCode: z.string().trim().min(3),
  fullName: z.string().trim().min(2),
  email: z.string().trim().email(),
  username: z.string().trim().min(3).max(32),
  password: z.string().min(6),
  position: z.string().trim().max(60).optional(),
  bankAccount: z.string().trim().max(80).optional(),
  shiftId: z.string().optional(),
});

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ip = extractTrustedClientIp(req);
  if (!checkJoinRateLimit(ip)) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  const { searchParams } = new URL(req.url);
  const code = (searchParams.get("code") || "").trim().toUpperCase();
  if (!code) {
    return NextResponse.json({ error: "Join code is required" }, { status: 400 });
  }

  const org = await prisma.organization.findUnique({
    where: { joinCode: code },
    select: {
      id: true,
      name: true,
      joinCode: true,
      shifts: {
        select: { id: true, name: true, startTime: true, endTime: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!org) {
    return NextResponse.json({ error: "Invalid store join code" }, { status: 404 });
  }

  return NextResponse.json({
    valid: true,
    organization: { name: org.name, joinCode: org.joinCode },
    shifts: org.shifts,
  });
}

export async function POST(req: NextRequest) {
  const ip = extractTrustedClientIp(req);
  if (!checkJoinRateLimit(ip)) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = joinPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation error", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { joinCode, fullName, email, username, password, position, bankAccount, shiftId } =
      parsed.data;

    const org = await prisma.organization.findUnique({
      where: { joinCode: joinCode.trim().toUpperCase() },
      include: {
        shifts: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!org) {
      return NextResponse.json({ error: "Invalid store join code" }, { status: 404 });
    }

    const seatCheck = await checkEmployeeSeatQuota(org.id);
    if (!seatCheck.ok) return seatCheck.response;

    const targetShift =
      (shiftId ? org.shifts.find((s) => s.id === shiftId) : undefined) ?? org.shifts[0];
    if (!targetShift) {
      return NextResponse.json(
        { error: "Workspace has no configured shift yet" },
        { status: 400 }
      );
    }

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: email.toLowerCase() },
          { username: username.toLowerCase() },
        ],
      },
    });
    if (existingUser) {
      return NextResponse.json(
        { error: "An account with this email or username already exists." },
        { status: 409 }
      );
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const defaultBranch =
      typeof prisma.branch?.findFirst === "function"
        ? await prisma.branch.findFirst({
            where: { organizationId: org.id, isActive: true },
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
            select: { id: true },
          })
        : null;

    // Create user, employee profile, and baseline salary history atomically with CSPRNG employee code
    let created: any = null;
    let employeeCode = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      employeeCode = `EMP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      try {
        created = await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              organizationId: org.id,
              email: email.toLowerCase(),
              username: username.toLowerCase(),
              passwordHash,
              role: "EMPLOYEE",
              status: "ACTIVE",
              employeeProfile: {
                create: {
                  organizationId: org.id,
                  branchId: defaultBranch?.id ?? null,
                  employeeId: employeeCode,
                  fullName,
                  position: position || null,
                  bankAccount: bankAccount || null,
                  dailySalary: 150000,
                  shiftId: targetShift.id,
                  employmentStatus: "PERMANENT",
                },
              },
            },
            include: { employeeProfile: true },
          });

          if (user.employeeProfile) {
            await tx.employeeSalaryHistory.create({
              data: {
                employeeId: user.employeeProfile.id,
                previousSalary: 0,
                newSalary: 150000,
                reason: "Initial self-registration salary",
                changedByUserId: user.id,
              },
            });
          }
          return user;
        });
        break;
      } catch (e: any) {
        if (e?.code === "P2002") {
          const target = JSON.stringify(e?.meta?.target || "");
          if (target.includes("email") || target.includes("username")) {
            return NextResponse.json(
              { error: "An account with this email or username already exists." },
              { status: 409 }
            );
          }
          if (attempt < 2) continue;
        }
        throw e;
      }
    }

    await recordAuditLog({
      organizationId: org.id,
      actorId: created.id,
      actorRole: "EMPLOYEE",
      actorName: fullName,
      action: "EMPLOYEE_SELF_REGISTERED",
      targetEntity: "EMPLOYEE",
      targetId: created.employeeProfile?.id ?? created.id,
      ipAddress: ip,
      newValues: {
        organizationId: org.id,
        employeeId: employeeCode,
        fullName,
        joinCode: org.joinCode,
      },
      reason: `Employee joined ${org.name} using store join code ${org.joinCode}`,
    });

    return NextResponse.json({
      success: true,
      employee: {
        id: created.employeeProfile?.id,
        employeeId: employeeCode,
        fullName,
        organizationName: org.name,
      },
    });
  } catch (err: any) {
    console.error("Join code signup error:", err);
    return NextResponse.json({ error: "Failed to join workspace" }, { status: 500 });
  }
}
