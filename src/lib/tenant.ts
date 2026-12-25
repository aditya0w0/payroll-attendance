import crypto from "crypto";
import { prisma } from "./db";
import { ensureDefaultBranch } from "./branches";

function slugifyOrgName(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "workspace"}-${suffix}`;
}

const JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateJoinCode(orgName: string): string {
  const words = orgName
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const prefix = (words[0] || "AIRA").toUpperCase().slice(0, 5);
  let suffix = "";
  for (let i = 0; i < 8; i++) {
    suffix += JOIN_CODE_ALPHABET[crypto.randomInt(JOIN_CODE_ALPHABET.length)];
  }
  return `${prefix}-${suffix}`;
}

/**
 * Fail-closed tenant resolver for OWNER routes.
 * Guarantees every Owner query/mutation runs with a non-empty organizationId
 * (lazily provisioning/binding legacy org-less owners instead of falling open).
 */
export async function requireOwnerOrgId(user: {
  id: string;
  username: string;
  organizationId?: string | null;
}): Promise<string> {
  if (user.organizationId) {
    return user.organizationId;
  }
  return ensureOwnerOrganization(user.id, user.username);
}

/**
 * Ensures an OWNER user has an isolated Organization with default OfficeConfig,
 * DeductionPolicy, and Shift. Serialized inside a transaction to prevent duplicate orgs.
 */
export async function ensureOwnerOrganization(userId: string, displayName?: string): Promise<string> {
  const fastCheck = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, username: true, organizationId: true },
  });
  if (!fastCheck) {
    throw new Error("User not found");
  }
  if (fastCheck.organizationId) {
    return fastCheck.organizationId;
  }

  return prisma.$transaction(async (tx) => {
    if (typeof tx.$executeRaw === "function") {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_init:${userId}`}))`;
    }
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, username: true, organizationId: true },
    });
    if (!user) throw new Error("User not found");
    if (user.organizationId) return user.organizationId;

    const orgName = displayName?.trim()
      ? `${displayName.trim()}'s Workspace`
      : `${user.username} Workspace`;

    const createdOrg = await tx.organization.create({
      data: {
        name: orgName,
        slug: slugifyOrgName(orgName),
        joinCode: generateJoinCode(orgName),
      },
    });

    await tx.user.update({
      where: { id: user.id },
      data: { organizationId: createdOrg.id },
    });

    const defaultBranch =
      typeof (tx as any).branch?.findFirst === "function"
        ? await ensureDefaultBranch(tx, createdOrg.id, "Kantor Utama")
        : null;

    const defaultPolicy = await tx.deductionPolicy.create({
      data: {
        organizationId: createdOrg.id,
        name: "Potongan Per Menit",
        mode: "PER_MINUTE",
        rate: 500,
        hourlyRounding: "EXACT",
        gracePeriodMinutes: 10,
        maxDeductionPercent: 100,
      },
    });

    await tx.shift.create({
      data: {
        organizationId: createdOrg.id,
        name: "Shift Reguler",
        startTime: "08:00",
        endTime: "17:00",
        isOvernight: false,
        gracePeriodMinutes: 10,
        applicableDays: "1,2,3,4,5",
        deductionPolicyId: defaultPolicy.id,
      },
    });

    await tx.officeConfig.create({
      data: {
        organizationId: createdOrg.id,
        ...(defaultBranch ? { branchId: defaultBranch.id } : {}),
        officeName: orgName,
        latitude: 0,
        longitude: 0,
        radiusMeters: 50,
        officePublicIp: null,
        enforceWifiIp: false,
        enforceGeofence: true,
        maxGpsAccuracy: 80,
      },
    });

    return createdOrg.id;
  });
}

/**
 * Provisions a brand-new OWNER account + isolated Organization inside an existing Prisma transaction.
 */
export async function provisionGoogleOwnerInTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  params: { email: string; name?: string }
) {
  const email = params.email.toLowerCase().trim();
  const baseUsername = email
    .split("@")[0]
    .replace(/[^a-z0-9_]/gi, "_")
    .toLowerCase()
    .slice(0, 20);
  const username = `${baseUsername || "owner"}_${crypto.randomBytes(3).toString("hex")}`;
  const orgName = params.name?.trim() ? `${params.name.trim()}'s Workspace` : `${baseUsername} Workspace`;

  const org = await tx.organization.create({
    data: {
      name: orgName,
      slug: slugifyOrgName(orgName),
      joinCode: generateJoinCode(orgName),
    },
  });

  const user = await tx.user.create({
    data: {
      organizationId: org.id,
      email,
      username,
      passwordHash: "$2a$10$auth0.google.only.placeholder.hash.000000000000000000",
      role: "OWNER",
      status: "ACTIVE",
    },
    include: { employeeProfile: true },
  });

  const defaultBranch =
    typeof (tx as any).branch?.findFirst === "function"
      ? await ensureDefaultBranch(tx, org.id, "Kantor Utama")
      : null;

  const defaultPolicy = await tx.deductionPolicy.create({
    data: {
      organizationId: org.id,
      name: "Potongan Per Menit",
      mode: "PER_MINUTE",
      rate: 500,
      hourlyRounding: "EXACT",
      gracePeriodMinutes: 10,
      maxDeductionPercent: 100,
    },
  });

  await tx.shift.create({
    data: {
      organizationId: org.id,
      name: "Shift Reguler",
      startTime: "08:00",
      endTime: "17:00",
      isOvernight: false,
      gracePeriodMinutes: 10,
      applicableDays: "1,2,3,4,5",
      deductionPolicyId: defaultPolicy.id,
    },
  });

  await tx.officeConfig.create({
    data: {
      organizationId: org.id,
      ...(defaultBranch ? { branchId: defaultBranch.id } : {}),
      officeName: orgName,
      latitude: 0,
      longitude: 0,
      radiusMeters: 50,
      officePublicIp: null,
      enforceWifiIp: false,
      enforceGeofence: true,
      maxGpsAccuracy: 80,
    },
  });

  return user;
}

/**
 * Provisions a brand-new OWNER account + isolated Organization for a verified Google user.
 */
export async function provisionGoogleOwner(params: { email: string; name?: string }) {
  return prisma.$transaction((tx) => provisionGoogleOwnerInTx(tx, params));
}
