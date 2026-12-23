import { getTransport, type ITransport } from "@/core/transport";
import type { LocalNetworkInfo, OfficeConfig } from "@/domain/models";

export interface OfficeConfigInput {
  officeName: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  officePublicIp?: string | null;
  officeWifiBssids?: string | null;
  allowBssidFallback?: boolean;
  autoSyncIp?: boolean;
  enforceWifiIp: boolean;
  enforceGeofence: boolean;
  maxGpsAccuracy: number;
}

export interface PlaceSearchResult {
  displayName: string;
  name: string;
  latitude: number;
  longitude: number;
}

export class OfficeConfigService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async get(options?: { skipCache?: boolean }): Promise<OfficeConfig> {
    const res = await this.transport.request<{ config: OfficeConfig }>({
      method: "GET",
      path: "/api/owner/office-config",
      skipCache: options?.skipCache,
    });
    return res.config;
  }

  async save(input: OfficeConfigInput): Promise<OfficeConfig> {
    const res = await this.transport.request<{ config: OfficeConfig }>({
      method: "POST",
      path: "/api/owner/office-config",
      body: input,
    });
    return res.config;
  }

  detectMyIp(): Promise<string> {
    return this.transport.detectPublicIp();
  }

  detectLocalNetwork(): Promise<LocalNetworkInfo> {
    return this.transport.detectLocalNetwork();
  }

  detectLocation(): Promise<{
    latitude: number;
    longitude: number;
    label?: string | null;
    accuracyMeters?: number | null;
    source?: "corelocation" | "winrt" | "ip" | string;
    denied?: boolean | null;
  }> {
    return this.transport.detectLocation();
  }

  async searchPlaces(query: string): Promise<PlaceSearchResult[]> {
    const qs = new URLSearchParams({ q: query });
    const res = await this.transport.request<{ results?: PlaceSearchResult[] }>({
      method: "GET",
      path: `/api/geo/geocode?${qs.toString()}`,
    });
    return res.results ?? [];
  }
}

export const officeConfigService = new OfficeConfigService();
