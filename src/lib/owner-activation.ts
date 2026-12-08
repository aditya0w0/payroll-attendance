import crypto from "crypto";

export interface ActivationTokenPayload {
  email: string;
  name?: string | null;
  picture?: string | null;
  exp: number;
}

const LICENSE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function getSigningSecret(): string {
  const secret =
    process.env.OWNER_ACTIVATION_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("OWNER_ACTIVATION_SECRET or SESSION_SECRET must be configured in production.");
    }
    return crypto
      .createHash("sha256")
      .update("airapay-dev-only-activation-key")
      .digest("hex");
  }
  return crypto.createHash("sha256").update(`airapay-owner-activation:${secret}`).digest("hex");
}

export function normalizeActivationCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function generateActivationCode(prefix = "AIRA"): string {
  const randomBlock = (len: number) => {
    let out = "";
    for (let i = 0; i < len; i++) {
      out += LICENSE_ALPHABET[crypto.randomInt(LICENSE_ALPHABET.length)];
    }
    return out;
  };
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "AIRA";
  return `${cleanPrefix}-${randomBlock(4)}-${randomBlock(4)}`;
}

export function signActivationToken(params: {
  email: string;
  name?: string | null;
  picture?: string | null;
  ttlSeconds?: number;
}): string {
  const payload: ActivationTokenPayload = {
    email: params.email.toLowerCase().trim(),
    name: params.name ?? null,
    picture: params.picture ?? null,
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 600),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyActivationToken(token: string): ActivationTokenPayload | null {
  try {
    const parts = token.trim().split(".");
    if (parts.length !== 2) return null;
    const [encoded, providedSig] = parts;
    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(encoded)
      .digest("base64url");
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as ActivationTokenPayload;
    if (!parsed?.email || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}
