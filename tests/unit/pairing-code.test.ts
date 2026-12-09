import { describe, expect, it } from "vitest";
import {
  buildPairingQrPayload,
  formatPairingCode,
  generateRandomPairingCode,
  normalizePairingCode,
} from "@/lib/pairing-code";

describe("Passwordless employee pairing code utilities", () => {
  it("generates 8-char unambiguous codes without confusing 0/O/1/I/L chars", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateRandomPairingCode();
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
      expect(formatPairingCode(code)).toBe(`${code.slice(0, 4)}-${code.slice(4)}`);
    }
  });

  it("normalizes hyphenated codes, QR JSON payloads, and URL query strings", () => {
    expect(normalizePairingCode("k7m4-9p2x")).toBe("K7M49P2X");
    expect(normalizePairingCode(buildPairingQrPayload("K7M49P2X"))).toBe("K7M49P2X");
    expect(normalizePairingCode("https://airapay-app.vercel.app/pair?code=k7m4-9p2x")).toBe("K7M49P2X");
    expect(normalizePairingCode("")).toBe("");
    expect(normalizePairingCode(null)).toBe("");
  });
});
