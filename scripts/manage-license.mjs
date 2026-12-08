import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function parseArg(flag, fallback = "") {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

function generateCode(prefix = "AIRA") {
  const block = (n) => {
    let s = "";
    for (let i = 0; i < n; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
    return s;
  };
  const p = prefix.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "AIRA";
  return `${p}-${block(4)}-${block(4)}`;
}

async function main() {
  const cmd = process.argv[2] || "list";

  if (cmd === "create") {
    const label = parseArg("--label", "") || null;
    const prefix = parseArg("--prefix", "AIRA");
    const customCode = parseArg("--code", "").trim().toUpperCase();
    const maxUses = Math.max(1, parseInt(parseArg("--max-uses", "1"), 10) || 1);
    const days = parseInt(parseArg("--days", "0"), 10) || 0;
    const expiresAt = days > 0 ? new Date(Date.now() + days * 24 * 60 * 60 * 1000) : null;

    const code = customCode || generateCode(prefix);
    const created = await prisma.ownerInviteCode.create({
      data: {
        code,
        label,
        maxUses,
        expiresAt,
      },
    });

    console.log("\nAiraPay Owner Activation Code Created:");
    console.log(`  Code      : ${created.code}`);
    console.log(`  Label     : ${created.label || "—"}`);
    console.log(`  Max Uses  : ${created.maxUses}`);
    console.log(`  Expires   : ${created.expiresAt ? created.expiresAt.toISOString() : "Never"}`);
    console.log("\nSend this code to your client. They will enter it once after clicking Continue with Google.\n");
    return;
  }

  if (cmd === "list") {
    const items = await prisma.ownerInviteCode.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    if (items.length === 0) {
      console.log("No owner activation codes found. Run `npm run license:create -- --label \"Client Name\"`.");
      return;
    }
    console.table(
      items.map((i) => ({
        code: i.code,
        label: i.label || "—",
        usage: `${i.usedCount}/${i.maxUses}`,
        active: i.isActive ? "YES" : "REVOKED",
        claimedBy: i.claimedByEmail || "—",
        expires: i.expiresAt ? i.expiresAt.toISOString().slice(0, 10) : "Never",
      }))
    );
    return;
  }

  if (cmd === "revoke") {
    const targetCode = (process.argv[3] || parseArg("--code", "")).trim().toUpperCase();
    if (!targetCode) {
      console.error("Usage: npm run license:revoke -- AIRA-XXXX-XXXX");
      process.exit(1);
    }
    const updated = await prisma.ownerInviteCode.updateMany({
      where: { code: { equals: targetCode, mode: "insensitive" } },
      data: { isActive: false },
    });
    if (updated.count === 0) {
      console.error(`Code "${targetCode}" not found.`);
      process.exit(1);
    }
    console.log(`Revoked activation code: ${targetCode}`);
    return;
  }

  console.error("Unknown command. Use: create | list | revoke");
  process.exit(1);
}

main()
  .catch((err) => {
    console.error("License CLI error:", err.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
