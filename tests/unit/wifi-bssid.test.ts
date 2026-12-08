import { describe, expect, it } from "vitest";
import {
  formatBssidList,
  formatIpList,
  mergePrimaryAutoSyncIp,
  normalizeBssid,
  parseBssidList,
  parseIpList,
} from "@/lib/wifi-bssid";

describe("Native Wi-Fi BSSID & multi-IP allowlist utilities", () => {
  it("normalizes uppercase, hyphenated, and unpadded iOS hex MAC addresses", () => {
    expect(normalizeBssid("AA-BB-CC-11-22-33")).toBe("aa:bb:cc:11:22:33");
    expect(normalizeBssid("a:b:c:1:2:3")).toBe("0a:0b:0c:01:02:03");
    expect(normalizeBssid("  de:ad:be:ef:00:01  ")).toBe("de:ad:be:ef:00:01");
  });

  it("rejects placeholder, broadcast, and malformed BSSIDs", () => {
    expect(normalizeBssid("02:00:00:00:00:00")).toBeNull();
    expect(normalizeBssid("00:00:00:00:00:00")).toBeNull();
    expect(normalizeBssid("FF:FF:FF:FF:FF:FF")).toBeNull();
    expect(normalizeBssid("<redacted>")).toBeNull();
    expect(normalizeBssid("not-a-mac")).toBeNull();
    expect(normalizeBssid(null)).toBeNull();
  });

  it("parses and deduplicates multi-AP 2.4G/5G/Mesh BSSID lists", () => {
    const raw = "AA-BB-CC-11-22-33, a:b:c:1:2:3; aa:bb:cc:11:22:33, 02:00:00:00:00:00";
    expect(parseBssidList(raw)).toEqual(["aa:bb:cc:11:22:33", "0a:0b:0c:01:02:03"]);
    expect(formatBssidList(raw)).toBe("aa:bb:cc:11:22:33, 0a:0b:0c:01:02:03");
    expect(formatBssidList("invalid")).toBeNull();
  });

  it("parses IPv4/IPv6 lists and strips ::ffff: prefixes", () => {
    expect(parseIpList("::ffff:36.68.53.55, 2404:8000::1, 36.68.53.55")).toEqual([
      "36.68.53.55",
      "2404:8000::1",
    ]);
    expect(formatIpList(" 36.68.53.55 , 103.10.20.30 ")).toBe("36.68.53.55, 103.10.20.30");
  });

  it("merges Kiosk auto-sync WAN IP without clobbering dual-stack or backup IPs", () => {
    expect(mergePrimaryAutoSyncIp(null, "36.68.53.55")).toBe("36.68.53.55");
    expect(mergePrimaryAutoSyncIp("36.68.53.55, 2404:8000::1", "36.68.53.55")).toBeNull();
    expect(mergePrimaryAutoSyncIp("36.68.53.55, 2404:8000::1", "36.68.99.10")).toBe(
      "36.68.99.10, 2404:8000::1"
    );
    expect(mergePrimaryAutoSyncIp("36.68.53.55", "2404:8000::1")).toBe(
      "36.68.53.55, 2404:8000::1"
    );
  });
});
