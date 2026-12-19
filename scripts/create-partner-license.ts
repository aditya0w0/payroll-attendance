import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function seg(len: number): string {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(name);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

async function main() {
  const maxSubTenants = Math.max(1, parseInt(getArg("--sub-tenants", "10"), 10) || 10);
  const maxSeatPool = Math.max(1, parseInt(getArg("--seats", "250"), 10) || 250);
  const days = Math.max(0, parseInt(getArg("--days", "365"), 10) || 0);
  const notes = getArg("--notes", "Partner reseller handover");

  const s1 = seg(4);
  const raw = `PART-${s1}-${seg(4)}-${seg(4)}`;
  const hash = crypto.createHash("sha256").update(raw).digest("hex");
  const prefix = `PART-${s1}-••••`;
  const expiresAt = days > 0 ? new Date(Date.now() + days * 24 * 60 * 60 * 1000) : null;

  const prisma = new PrismaClient();
  try {
    const created = await prisma.partnerLicense.create({
      data: {
        activationCodeHash: hash,
        codePrefix: prefix,
        status: "PENDING_ACTIVATION",
        maxSubTenants,
        maxSeatPool,
        expiresAt,
        notes,
      },
    });
    console.log("Partner license created:");
    console.log("  ID            :", created.id);
    console.log("  ActivationCode:", raw);
    console.log("  MaxSubTenants :", created.maxSubTenants);
    console.log("  MaxSeatPool   :", created.maxSeatPool);
    console.log("  ExpiresAt     :", created.expiresAt?.toISOString() ?? "LIFETIME");
    console.log("\nStore the ActivationCode securely — only its SHA-256 hash is saved in Postgres.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
