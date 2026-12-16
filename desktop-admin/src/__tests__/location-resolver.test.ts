import { describe, expect, it, vi } from "vitest";
import {
  parseDirectCoordinates,
  resolveDesktopLocationFix,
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

  describe("resolveDesktopLocationFix precision & pin-protection invariants", () => {
    it("applies precise native Windows WinRT fix (<= 150m) without falling back to browser", async () => {
      const browserSpy = vi.fn();
      const res = await resolveDesktopLocationFix({
        detected: {
          latitude: -6.93054912,
          longitude: 109.65831244,
          accuracyMeters: 22,
          source: "winrt",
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
