import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppConfig,
  AuthSession,
  LocalNetworkInfo,
  UpdateChannel,
  UpdateInfo,
  UpdateProgress,
} from "@/domain/models";
import { DomainError } from "./errors";
import { ResilientRequestCache, type NetworkHealth } from "./resilientCache";

export type { NetworkHealth };

const sharedRequestCache = new ResilientRequestCache();

export function subscribeNetworkHealth(listener: (status: NetworkHealth) => void): () => void {
  return sharedRequestCache.subscribeHealth(listener);
}

export function clearDesktopRequestCache(): void {
  sharedRequestCache.invalidateAll();
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ProxyRequest {
  method: HttpMethod;
  path: string;
  body?: unknown;
  skipCache?: boolean;
}

export interface ITransport {
  readonly isNativeDesktop: boolean;
  getConfig(): Promise<AppConfig>;
  saveConfig(config: AppConfig): Promise<AppConfig>;
  restoreSession(): Promise<AuthSession>;
  loginWithGoogle(): Promise<AuthSession>;
  activateOwner(activationToken: string, activationCode: string): Promise<AuthSession>;
  loginWithCredentials(identifier: string, password: string): Promise<AuthSession>;
  logout(): Promise<void>;
  request<T>(req: ProxyRequest): Promise<T>;
  detectPublicIp(): Promise<string>;
  detectLocalNetwork(): Promise<LocalNetworkInfo>;
  detectLocation(): Promise<{
    latitude: number;
    longitude: number;
    label?: string | null;
    accuracyMeters?: number | null;
    source?: "corelocation" | "winrt" | "ip" | string;
    positionSource?: string | null;
    denied?: boolean | null;
  }>;
  checkForUpdate(channel?: UpdateChannel): Promise<UpdateInfo>;
  downloadAndInstallUpdate(autoRelaunch: boolean, channel?: UpdateChannel): Promise<boolean>;
  relaunchApp(): Promise<void>;
  onUpdateProgress(cb: (progress: UpdateProgress) => void): Promise<() => void>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

type SessionExpiredListener = (reason?: string) => void;
const sessionExpiredListeners = new Set<SessionExpiredListener>();

export function subscribeSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

export function isSessionExpiredError(err: DomainError): boolean {
  if (err.status === 401) return true;
  if (err.status === 403) {
    return /authentication required|admin authorization required|session expired|invalid session|not authenticated|akses manager tidak aktif|account is (suspended|inactive)|lisensi workspace (ditangguhkan|telah berakhir)/i.test(
      err.message
    );
  }
  return false;
}

function maybeEmitSessionExpired(err: DomainError): void {
  if (isSessionExpiredError(err)) {
    sharedRequestCache.invalidateAll();
    for (const listener of sessionExpiredListeners) {
      listener(err.message);
    }
  }
}

export class TauriTransport implements ITransport {
  public readonly isNativeDesktop = true;

  async getConfig(): Promise<AppConfig> {
    try {
      return await invoke<AppConfig>("config_get");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async saveConfig(config: AppConfig): Promise<AppConfig> {
    sharedRequestCache.invalidateAll();
    try {
      return await invoke<AppConfig>("config_save", { config });
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async restoreSession(): Promise<AuthSession> {
    try {
      return await invoke<AuthSession>("auth_restore_session");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async loginWithGoogle(): Promise<AuthSession> {
    sharedRequestCache.invalidateAll();
    try {
      return await invoke<AuthSession>("auth_login_google");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async activateOwner(activationToken: string, activationCode: string): Promise<AuthSession> {
    sharedRequestCache.invalidateAll();
    try {
      return await invoke<AuthSession>("auth_activate_owner", {
        activationToken,
        activationCode,
      });
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async loginWithCredentials(identifier: string, password: string): Promise<AuthSession> {
    sharedRequestCache.invalidateAll();
    try {
      return await invoke<AuthSession>("auth_login_credentials", { identifier, password });
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async logout(): Promise<void> {
    sharedRequestCache.invalidateAll();
    try {
      await invoke<void>("auth_logout");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async request<T>(req: ProxyRequest): Promise<T> {
    const { skipCache, ...ipcRequest } = req;
    return sharedRequestCache.run(
      req.method,
      req.path,
      async () => {
        try {
          const response = await invoke<{ status: number; data: T }>("admin_api_request", {
            request: ipcRequest,
          });
          return response.data;
        } catch (err) {
          const domainErr = DomainError.fromUnknown(err);
          maybeEmitSessionExpired(domainErr);
          throw domainErr;
        }
      },
      { skipCache }
    );
  }

  async detectPublicIp(): Promise<string> {
    // Primary: ask our own live backend what client IP it actually observes (guarantees exact match with /api/qr/scan on Vercel Edge)
    try {
      const res = await this.request<{ ip: string }>({
        method: "GET",
        path: "/api/owner/my-ip",
      });
      const observed = (res?.ip || "").trim();
      if (observed && observed !== "127.0.0.1" && observed !== "::1") {
        return observed;
      }
    } catch {
      // Fall through to direct Rust network lookup if backend is unreachable or local
    }
    try {
      return await invoke<string>("network_detect_public_ip");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async detectLocalNetwork(): Promise<LocalNetworkInfo> {
    try {
      return await invoke<LocalNetworkInfo>("network_detect_local_network");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async detectLocation(): Promise<{
    latitude: number;
    longitude: number;
    label?: string | null;
    accuracyMeters?: number | null;
    source?: "corelocation" | "winrt" | "ip" | string;
    positionSource?: string | null;
    denied?: boolean | null;
  }> {
    try {
      return await invoke<{
        latitude: number;
        longitude: number;
        label?: string | null;
        accuracyMeters?: number | null;
        source?: string;
        positionSource?: string | null;
        denied?: boolean | null;
      }>("network_detect_location");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async checkForUpdate(channel: UpdateChannel = "stable"): Promise<UpdateInfo> {
    try {
      return await invoke<UpdateInfo>("update_check", { channel });
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async downloadAndInstallUpdate(
    autoRelaunch: boolean,
    channel: UpdateChannel = "stable"
  ): Promise<boolean> {
    try {
      return await invoke<boolean>("update_download_and_install", { autoRelaunch, channel });
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async relaunchApp(): Promise<void> {
    try {
      await invoke<void>("update_relaunch");
    } catch (err) {
      throw DomainError.fromUnknown(err);
    }
  }

  async onUpdateProgress(cb: (progress: UpdateProgress) => void): Promise<() => void> {
    const unlisten = await listen<UpdateProgress>("update://progress", (event) => {
      cb(event.payload);
    });
    return unlisten;
  }
}

const PREVIEW_CONFIG_KEY = "cyberguard_desktop_preview_config";

export class BrowserPreviewTransport implements ITransport {
  public readonly isNativeDesktop = false;
  private memoryToken: string | null = null;
  private configCache: AppConfig;

  constructor() {
    this.configCache = this.readInitialConfig();
  }

  private readInitialConfig(): AppConfig {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    const fallback: AppConfig = {
      apiBaseUrl: env.VITE_API_BASE_URL || "https://airapay-app.vercel.app",
      auth0Domain: env.VITE_AUTH0_DOMAIN || "",
      auth0ClientId: env.VITE_AUTH0_CLIENT_ID || "",
      auth0Audience: env.VITE_AUTH0_AUDIENCE || "",
      callbackPort: 17845,
    };
    if (typeof window === "undefined") return fallback;
    try {
      const raw = window.sessionStorage.getItem(PREVIEW_CONFIG_KEY);
      if (!raw) return fallback;
      return { ...fallback, ...JSON.parse(raw) };
    } catch {
      return fallback;
    }
  }

  async getConfig(): Promise<AppConfig> {
    return { ...this.configCache };
  }

  async saveConfig(config: AppConfig): Promise<AppConfig> {
    sharedRequestCache.invalidateAll();
    this.configCache = {
      ...config,
      apiBaseUrl: config.apiBaseUrl.trim().replace(/\/+$/, ""),
      auth0Domain: config.auth0Domain.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, ""),
      auth0ClientId: config.auth0ClientId.trim(),
    };
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(PREVIEW_CONFIG_KEY, JSON.stringify(this.configCache));
    }
    return { ...this.configCache };
  }

  async restoreSession(): Promise<AuthSession> {
    if (!this.memoryToken) {
      return { authenticated: false, user: null, provider: null };
    }
    try {
      const data = await this.request<{ user: AuthSession["user"] }>({
        method: "GET",
        path: "/api/auth/me",
      });
      return {
        authenticated: Boolean(
          data.user && (data.user.role === "OWNER" || data.user.role === "MANAGER")
        ),
        user: data.user ?? null,
        provider: "credentials",
      };
    } catch {
      this.memoryToken = null;
      return { authenticated: false, user: null, provider: null };
    }
  }

  async loginWithGoogle(): Promise<AuthSession> {
    throw new DomainError(
      "Auth0 Google PKCE requires the native Zulkan Admin desktop runtime (Tauri).",
      "OAUTH_ERROR",
      false
    );
  }

  async activateOwner(activationToken: string, activationCode: string): Promise<AuthSession> {
    sharedRequestCache.invalidateAll();
    const payload = await this.request<{ token?: string; user?: AuthSession["user"] }>({
      method: "POST",
      path: "/api/auth/auth0/activate",
      body: { activationToken, activationCode, deviceName: "Zulkan Admin Preview" },
    });
    this.memoryToken = payload.token || null;
    return {
      authenticated: Boolean(payload.user),
      user: payload.user ?? null,
      provider: "auth0_google",
    };
  }

  async loginWithCredentials(identifier: string, password: string): Promise<AuthSession> {
    sharedRequestCache.invalidateAll();
    const base = this.configCache.apiBaseUrl.replace(/\/+$/, "");
    let res: Response;
    try {
      res = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          deviceFingerprint: "tauri_preview_browser",
          deviceName: "Zulkan Admin Preview",
        }),
      });
    } catch (err) {
      throw new DomainError(
        err instanceof Error ? err.message : "Network error reaching backend",
        "NETWORK_ERROR",
        true
      );
    }

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new DomainError(
        payload.error || "Invalid credentials",
        "AUTH_ERROR",
        false,
        res.status
      );
    }

    if (payload.user?.role !== "OWNER" && payload.user?.role !== "MANAGER") {
      throw new DomainError(
        "Only Owner or Manager accounts are permitted.",
        "AUTH_ERROR",
        false,
        403
      );
    }

    this.memoryToken = payload.token || null;
    return {
      authenticated: true,
      user: payload.user,
      provider: "credentials",
    };
  }

  async logout(): Promise<void> {
    sharedRequestCache.invalidateAll();
    if (this.memoryToken) {
      try {
        await this.request({ method: "POST", path: "/api/auth/logout" });
      } catch {
        // Ignore network errors on logout
      }
    }
    this.memoryToken = null;
  }

  async request<T>(req: ProxyRequest): Promise<T> {
    return sharedRequestCache.run(req.method, req.path, async () => {
      const base = this.configCache.apiBaseUrl.replace(/\/+$/, "");
      const path = req.path.startsWith("/") ? req.path : `/${req.path}`;
      const headers: Record<string, string> = {
        Accept: "application/json",
      };
      if (this.memoryToken) {
        headers.Authorization = `Bearer ${this.memoryToken}`;
      }
      if (req.body !== undefined) {
        headers["Content-Type"] = "application/json";
      }

      let res: Response;
      try {
        res = await fetch(`${base}${path}`, {
          method: req.method,
          headers,
          body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        });
      } catch (err) {
        throw new DomainError(
          err instanceof Error ? err.message : "Failed to connect to server",
          "NETWORK_ERROR",
          true
        );
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const domainErr = new DomainError(
          data.error || data.message || `Request failed (${res.status})`,
          res.status === 401 || res.status === 403 ? "AUTH_ERROR" : "API_ERROR",
          res.status >= 500,
          res.status
        );
        maybeEmitSessionExpired(domainErr);
        throw domainErr;
      }
      return data as T;
    }, { skipCache: req.skipCache });
  }

  async detectPublicIp(): Promise<string> {
    const res = await this.request<{ ip: string }>({
      method: "GET",
      path: "/api/owner/my-ip",
    });
    return res.ip;
  }

  async detectLocalNetwork(): Promise<LocalNetworkInfo> {
    return {
      localLanIp: null,
      connectionType: "unknown",
      interfaceName: null,
      wifiSsid: null,
      wifiBssid: null,
      gatewayIp: null,
      gatewayMac: null,
    };
  }

  async detectLocation(): Promise<{
    latitude: number;
    longitude: number;
    label?: string | null;
    accuracyMeters?: number | null;
    source?: "corelocation" | "winrt" | "ip" | string;
    denied?: boolean | null;
  }> {
    const res = await this.request<{ latitude: number; longitude: number; city?: string }>({
      method: "GET",
      path: "/api/geo/ip-lookup",
    });
    return {
      latitude: res.latitude,
      longitude: res.longitude,
      label: res.city ?? null,
      accuracyMeters: 15000,
      source: "ip",
      denied: false,
    };
  }

  async checkForUpdate(channel: UpdateChannel = "stable"): Promise<UpdateInfo> {
    return { available: false, currentVersion: "1.0.0", channel, canAutoInstall: false };
  }

  async downloadAndInstallUpdate(_autoRelaunch: boolean, _channel?: UpdateChannel): Promise<boolean> {
    return false;
  }

  async relaunchApp(): Promise<void> {}

  async onUpdateProgress(_cb: (progress: UpdateProgress) => void): Promise<() => void> {
    return () => {};
  }
}

let singletonTransport: ITransport | null = null;

export function getTransport(): ITransport {
  if (!singletonTransport) {
    singletonTransport = isTauriEnvironment()
      ? new TauriTransport()
      : new BrowserPreviewTransport();
  }
  return singletonTransport;
}
