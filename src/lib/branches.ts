import crypto from "crypto";

export function generateBranchCode(name: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 12);
  const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `${cleaned || "BR"}-${suffix}`;
}

export async function ensureDefaultBranch(
  tx: any,
  organizationId: string,
  defaultName = "Kantor Utama"
) {
  const existing = await tx.branch.findFirst({
    where: { organizationId, isDefault: true },
  });
  if (existing) return existing;

  const firstActive = await tx.branch.findFirst({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
  });
  if (firstActive) return firstActive;

  return tx.branch.create({
    data: {
      organizationId,
      name: defaultName,
      code: "HQ-MAIN",
      isDefault: true,
      isActive: true,
    },
  });
}
