import { describe, expect, it, vi } from "vitest";
import {
  buildLocalitySearchCandidates,
  decodePlusCode,
  parseDirectCoordinates,
  parsePlusCodeQuery,
  recoverShortPlusCode,
  resolveDesktopLocationFix,
  resolveSearchLocation,
} from "@/lib/locationResolver";

describe("Desktop Admin location resolver & coordinate parser", () => {
  describe("parseDirectCoordinates", () => {
    it.each([
      {
        label: "plain lat, lng",
        input: "-6.930549, 109.658312",
        expected: { latitude: -6.930549, longitude: 109.658312 },
      },
      {
        label: "space-separated lat lng",
        input: "-6.927563 109.658188",
        expected: { latitude: -6.927563, longitude: 109.658188 },
      },
      {
        label: "Google Maps exact pin !3d!4d beats viewport @lat,lng",
        input:
          "https://www.google.com/maps/place/Kantor/@-6.900000,109.600000,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-6.927563!4d109.658188",
        expected: { latitude: -6.927563, longitude: 109.658188 },
      },
      {
        label: "Google Maps @lat,lng URL",
        input: "https://www.google.com/maps/place/Kantor/@-6.9305493,109.6583128,19z",
        expected: { latitude: -6.930549, longitude: 109.658313 },
      },
      {
        label: "Google Maps ?q=lat,lng URL",
        input: "https://maps.google.com/?q=-6.208800,106.845600",
        expected: { latitude: -6.2088, longitude: 106.8456 },
      },
      {
        label: "Google Maps DMS coordinates",
        input: `6°55'39.2"S 109°39'29.5"E`,
        expected: { latitude: -6.927556, longitude: 109.658194 },
      },
      {
        label: "Full Google Plus Code (10 chars)",
        input: "6P5F3MC5+X7",
        expected: { latitude: -6.927563, longitude: 109.658187 },
      },
      {
        label: "out-of-range latitude > 90",
        input: "95.1234, 106.8456",
        expected: null,
      },
      {
        label: "out-of-range longitude > 180",
        input: "-6.2088, 181.5",
        expected: null,
      },
      {
        label: "free-text street name",
        input: "Jalan Gatot Subroto Pekalongan",
        expected: null,
      },
    ])("$label", ({ input, expected }) => {
      expect(parseDirectCoordinates(input)).toEqual(expected);
    });
  });

  describe("Google Maps Plus Code (Open Location Code) resolution", () => {
    it("decodes full 10-char and 11-char refined Plus Codes accurately", () => {
      const c10 = decodePlusCode("6P5F3MC5+X7");
      expect(c10).toEqual({ latitude: -6.927563, longitude: 109.658187 });

      const c11 = decodePlusCode("6P5F3MC5+X79");
      expect(c11).not.toBeNull();
      expect(Math.abs((c11?.latitude ?? 0) - -6.927563)).toBeLessThan(0.0001);
      expect(Math.abs((c11?.longitude ?? 0) - 109.658188)).toBeLessThan(0.0001);
    });

    it("parses and recovers short Plus Code + locality (`3MC5+X7 Kertijayan, Pekalongan Regency, Central Java`)", async () => {
      const parsed = parsePlusCodeQuery("3MC5+X7 Kertijayan, Pekalongan Regency, Central Java");
      expect(parsed).toEqual({
        code: "3MC5+X7",
        isFull: false,
        locality: "Kertijayan, Pekalongan Regency, Central Java",
      });

      const candidates = buildLocalitySearchCandidates(parsed!.locality);
      expect(candidates[0]).toBe("Kertijayan, Pekalongan, Jawa Tengah");
      expect(candidates).toContain("Pekalongan, Jawa Tengah");

      // Simulate Nominatim failing on specific English-style village query but succeeding on Pekalongan
      const searchMock = vi.fn(async (q: string) => {
        if (q.toLowerCase().includes("pekalongan") && !q.toLowerCase().includes("kertijayan")) {
          return [
            {
              displayName: "Pekalongan, Jawa Tengah, Indonesia",
              name: "Pekalongan",
              latitude: -6.8898,
              longitude: 109.6746,
            },
          ];
        }
        return [];
      });

      const resolved = await resolveSearchLocation({
        query: "3MC5+X7 Kertijayan, Pekalongan Regency, Central Java",
        currentPin: { latitude: -6.2, longitude: 106.8 }, // Even if current pin is in Jakarta!
        searchPlaces: searchMock,
      });

      expect(resolved).not.toBeNull();
      expect(resolved?.coords).toEqual({ latitude: -6.927563, longitude: 109.658187 });
      expect(resolved?.zoom).toBe(18);
      expect(resolved?.noticeText).toContain("3MC5+X7");
    });

    it("recovers short Plus Code across degree boundary (e.g. near -7.00°)", () => {
      const recovered = recoverShortPlusCode("3MC5+X7", -6.99, 109.65);
      expect(recovered).toEqual({ latitude: -6.927563, longitude: 109.658187 });
    });

    it("resolves pasted Google Maps short URLs directly via searchPlaces without splitting", async () => {
      const shortUrl = "https://maps.app.goo.gl/XyZ123AbCdEf";
      const searchMock = vi.fn(async (q: string) => {
        if (q === shortUrl) {
          return [
            {
              displayName: "Google Maps Pin (-6.927563, 109.658188)",
              name: "Google Maps Pin",
              latitude: -6.927563,
              longitude: 109.658188,
            },
          ];
        }
        return [];
      });

      const resolved = await resolveSearchLocation({
        query: shortUrl,
        currentPin: { latitude: -6.2, longitude: 106.8 },
        searchPlaces: searchMock,
      });

      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith(shortUrl);
      expect(resolved).not.toBeNull();
      expect(resolved?.coords).toEqual({ latitude: -6.927563, longitude: 109.658188 });
      expect(resolved?.zoom).toBe(18);
    });

    it("extracts clean Google Maps URL from mobile Share text and schemeless links", async () => {
      const shareText = "Toko Kopi Zulkan\nJl. Sudirman No 12\nhttps://maps.app.goo.gl/AbC123XyZ)";
      const searchMock = vi.fn(async (_q: string) => [
        {
          displayName: "Google Maps (-6.927563, 109.658188)",
          name: "Google Maps Pin",
          latitude: -6.927563,
          longitude: 109.658188,
        },
      ]);

      const fromShare = await resolveSearchLocation({
        query: shareText,
        currentPin: { latitude: -6.2, longitude: 106.8 },
        searchPlaces: searchMock,
      });
      expect(searchMock).toHaveBeenCalledWith("https://maps.app.goo.gl/AbC123XyZ");
      expect(fromShare?.coords).toEqual({ latitude: -6.927563, longitude: 109.658188 });

      searchMock.mockClear();
      const fromSchemeless = await resolveSearchLocation({
        query: "maps.app.goo.gl/XyZ789.",
        currentPin: { latitude: -6.2, longitude: 106.8 },
        searchPlaces: searchMock,
      });
      expect(searchMock).toHaveBeenCalledWith("https://maps.app.goo.gl/XyZ789");
      expect(fromSchemeless?.coords).toEqual({ latitude: -6.927563, longitude: 109.658188 });
    });
  });

  describe("resolveDesktopLocationFix precision & pin-protection invariants", () => {
    it("applies precise native Windows WinRT satellite/tight fix (<= 35m) without falling back to browser", async () => {
      const browserSpy = vi.fn();
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.93054912,
          longitude: 109.65831244,
          accuracyMeters: 22,
          source: "winrt",
          positionSource: "satellite",
          denied: false,
        },
        tryBrowserGeolocation: browserSpy,
        isWindows: true,
      });

      expect(res.action).toBe("apply");
      expect(res.coords).toEqual({ latitude: -6.930549, longitude: 109.658312 });
      expect(res.zoom).toBe(19);
      expect(res.notice.tone).toBe("accurate");
      expect(res.notice.text).toContain("Windows Location Service");
      expect(res.notice.text).toContain("±22m");
      expect(browserSpy).not.toHaveBeenCalled();
    });

    it("pans only (NEVER overwrites pin) when Windows WinRT Wi-Fi fix is > 35m", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.9305,
          longitude: 109.6583,
          accuracyMeters: 85,
          source: "winrt",
          positionSource: "wifi",
          denied: false,
        },
        tryBrowserGeolocation: vi.fn(),
        isWindows: true,
      });

      expect(res.action).toBe("pan_only");
      expect(res.zoom).toBe(17);
      expect(res.notice.tone).toBe("warning");
      expect(res.notice.text).toContain("maps.app.goo.gl");
    });

    it("applies precise native macOS CoreLocation fix (<= 150m)", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.930549,
          longitude: 109.658312,
          accuracyMeters: 18,
          source: "corelocation",
          denied: false,
        },
        tryBrowserGeolocation: vi.fn(),
        isWindows: false,
      });

      expect(res.action).toBe("apply");
      expect(res.notice.tone).toBe("accurate");
      expect(res.notice.text).toContain("macOS CoreLocation");
    });

    it("NEVER overwrites saved office pin when native OS fix is coarse (> 150m, e.g. Ethernet PC)", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.9305,
          longitude: 109.6583,
          accuracyMeters: 420,
          source: "winrt",
          denied: false,
        },
        tryBrowserGeolocation: vi.fn(),
        isWindows: true,
      });

      expect(res.action).toBe("pan_only");
      expect(res.zoom).toBe(16);
      expect(res.notice.tone).toBe("warning");
      expect(res.notice.text).toContain("±420m");
    });

    it("keeps current map viewport & saved pin untouched when WinRT falls back to PositionSource::IPAddress (±50000m)", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.8536,
          longitude: 109.1262,
          accuracyMeters: 50000,
          source: "winrt",
          positionSource: "ip",
          denied: false,
        },
        tryBrowserGeolocation: vi.fn(),
        isWindows: true,
      });

      expect(res.action).toBe("keep_pin");
      expect(res.coords).toBeUndefined();
      expect(res.notice.tone).toBe("warning");
      expect(res.notice.text).toContain("±50000m");
    });

    it("upgrades IP fallback using precise browser geolocation (<= 150m) when available", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.88,
          longitude: 109.67,
          accuracyMeters: 15000,
          source: "ip",
          denied: false,
        },
        tryBrowserGeolocation: vi.fn().mockResolvedValue({
          latitude: -6.930549,
          longitude: 109.658312,
          accuracy: 28,
        }),
        isWindows: true,
      });

      expect(res.action).toBe("apply");
      expect(res.coords).toEqual({ latitude: -6.930549, longitude: 109.658312 });
      expect(res.notice.tone).toBe("accurate");
    });

    it("NEVER overwrites saved office pin on IP fallback when browser geolocation is coarse or unavailable", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.88,
          longitude: 109.67,
          accuracyMeters: 15000,
          source: "ip",
          denied: true,
        },
        tryBrowserGeolocation: vi.fn().mockResolvedValue({
          latitude: -6.9,
          longitude: 109.65,
          accuracy: 800,
        }),
        isWindows: true,
      });

      expect(res.action).toBe("pan_only");
      expect(res.zoom).toBe(13);
      expect(res.notice.tone).toBe("warning");
      expect(res.notice.text).toContain("Izin Lokasi OS ditolak");
      expect(res.notice.text).toContain("Windows Settings");
    });

    it("shows macOS System Settings hint when macOS CoreLocation permission is denied", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.88,
          longitude: 109.67,
          accuracyMeters: 15000,
          source: "ip",
          denied: true,
        },
        tryBrowserGeolocation: vi.fn().mockRejectedValue(new Error("WebView geolocation blocked")),
        isWindows: false,
      });

      expect(res.action).toBe("pan_only");
      expect(res.notice.text).toContain("System Settings");
      expect(res.notice.text).toContain("Location Services");
    });

    it("returns error action without modifying pin when coordinates are NaN or Infinity", async () => {
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: Number.NaN,
          longitude: Number.POSITIVE_INFINITY,
          source: "winrt",
        },
        tryBrowserGeolocation: vi.fn(),
        isWindows: true,
      });

      expect(res.action).toBe("error");
      expect(res.coords).toBeUndefined();
      expect(res.notice.tone).toBe("warning");
    });
  });
});
