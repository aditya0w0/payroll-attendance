import { DomainError } from "./errors";

export type NetworkHealth = "online" | "degraded";

type NetworkHealthListener = (status: NetworkHealth) => void;

interface CacheEntry<T> {
  data: T;
  storedAt: number;
}

const LIVE_ONLY_PATHS = ["/api/qr/active", "/api/time"];

/**
 * In-flight request deduplicator + short-TTL read cache + bad-connection stale fallback.
 * - Eliminates duplicate concurrent GETs and makes rapid tab switches instant (0ms).
 * - On flaky Wi-Fi / 5xx timeouts, serves last-known data (up to 10 min) instead of blanking views.
 * - Any write (POST/PUT/PATCH/DELETE) invalidates cached GET entries immediately.
 */
export class ResilientRequestCache {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly listeners = new Set<NetworkHealthListener>();
  private health: NetworkHealth = "online";
  private mutationEpoch = 0;

  constructor(
    private readonly freshTtlMs = 4_000,
    private readonly staleFallbackMaxAgeMs = 10 * 60 * 1_000
  ) {}

  getHealth(): NetworkHealth {
    return this.health;
  }

  subscribeHealth(listener: NetworkHealthListener): () => void {
    this.listeners.add(listener);
    listener(this.health);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setHealth(next: NetworkHealth): void {
    if (this.health === next) return;
    this.health = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  private isCacheableGet(method: string, path: string): boolean {
    if (method.toUpperCase() !== "GET") return false;
    const cleanPath = path.split("?")[0];
    return !LIVE_ONLY_PATHS.includes(cleanPath);
  }

  invalidateAll(): void {
    this.mutationEpoch++;
    this.cache.clear();
    this.inFlight.clear();
  }

  async run<T>(
    method: string,
    path: string,
    fetcher: () => Promise<T>,
    options?: { skipCache?: boolean }
  ): Promise<T> {
    if (options?.skipCache || !this.isCacheableGet(method, path)) {
      const isMutation = method.toUpperCase() !== "GET";
      if (isMutation) {
        this.invalidateAll();
      }
      try {
        const res = await fetcher();
        if (!isMutation && this.isCacheableGet(method, path)) {
          this.cache.set(path, { data: res, storedAt: Date.now() });
        }
        this.setHealth("online");
        return res;
      } finally {
        if (isMutation) {
          this.invalidateAll();
        }
      }
    }

    const now = Date.now();
    const existing = this.cache.get(path) as CacheEntry<T> | undefined;
    if (existing && this.freshTtlMs > 0 && now - existing.storedAt < this.freshTtlMs) {
      return existing.data;
    }

    const pending = this.inFlight.get(path) as Promise<T> | undefined;
    if (pending) {
      return pending;
    }

    const epochAtStart = this.mutationEpoch;
    let promise!: Promise<T>;
    promise = (async () => {
      try {
        const data = await fetcher();
        if (this.mutationEpoch === epochAtStart) {
          this.cache.set(path, { data, storedAt: Date.now() });
        }
        this.setHealth("online");
        return data;
      } catch (err) {
        const domainErr = DomainError.fromUnknown(err);
        const isTransient =
          domainErr.code === "NETWORK_ERROR" ||
          domainErr.retryable ||
          (domainErr.status !== undefined && domainErr.status >= 500);

        if (
          this.mutationEpoch === epochAtStart &&
          isTransient &&
          existing &&
          Date.now() - existing.storedAt <= this.staleFallbackMaxAgeMs
        ) {
          this.setHealth("degraded");
          return existing.data;
        }
        throw domainErr;
      } finally {
        if (this.inFlight.get(path) === promise) {
          this.inFlight.delete(path);
        }
      }
    })();

    this.inFlight.set(path, promise);
    return promise;
  }
}
