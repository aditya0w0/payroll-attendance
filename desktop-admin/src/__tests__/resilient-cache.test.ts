import { describe, expect, it, vi } from "vitest";
import { DomainError } from "@/core/errors";
import { ResilientRequestCache } from "@/core/resilientCache";

describe("ResilientRequestCache bad-connection fallback & deduplication", () => {
  it("deduplicates concurrent in-flight GET requests into a single network call", async () => {
    const cache = new ResilientRequestCache(4000, 60_000);
    let resolveFetch!: (val: { count: number }) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<{ count: number }>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const p1 = cache.run("GET", "/api/owner/employees", fetcher);
    const p2 = cache.run("GET", "/api/owner/employees", fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch({ count: 7 });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ count: 7 });
    expect(r2).toEqual({ count: 7 });
  });

  it("serves stale cached data and switches health to 'degraded' when flaky Wi-Fi drops", async () => {
    const cache = new ResilientRequestCache(0, 60_000); // 0ms fresh TTL forces network check
    const healthEvents: string[] = [];
    cache.subscribeHealth((h) => healthEvents.push(h));

    const initial = await cache.run("GET", "/api/owner/payroll?year=2026&month=12", async () => ({
      summaries: [{ fullName: "Budi" }],
    }));
    expect(initial.summaries).toHaveLength(1);

    // Next fetch fails with NETWORK_ERROR -> must serve stale snapshot instead of blank error!
    const fallback = await cache.run("GET", "/api/owner/payroll?year=2026&month=12", async () => {
      throw new DomainError("Connection reset", "NETWORK_ERROR", true);
    });
    expect(fallback).toEqual({ summaries: [{ fullName: "Budi" }] });
    expect(cache.getHealth()).toBe("degraded");

    // Once connection recovers, health flips back to online automatically
    const fresh = await cache.run("GET", "/api/owner/payroll?year=2026&month=12", async () => ({
      summaries: [{ fullName: "Budi" }, { fullName: "Siti" }],
    }));
    expect(fresh.summaries).toHaveLength(2);
    expect(cache.getHealth()).toBe("online");
    expect(healthEvents).toEqual(["online", "degraded", "online"]);
  });

  it("NEVER serves stale cache for live-only endpoints (/api/qr/active) or auth 401/403 errors", async () => {
    const cache = new ResilientRequestCache(4000, 60_000);
    let calls = 0;
    await cache.run("GET", "/api/qr/active", async () => ({ token: `qr_${++calls}` }));
    const second = await cache.run("GET", "/api/qr/active", async () => ({ token: `qr_${++calls}` }));
    expect(second.token).toBe("qr_2");
    expect(calls).toBe(2);

    const staleCache = new ResilientRequestCache(0, 60_000);
    await staleCache.run("GET", "/api/owner/employees", async () => ({ employees: [] }));
    await expect(
      staleCache.run("GET", "/api/owner/employees", async () => {
        throw new DomainError("Unauthorized", "AUTH_ERROR", false, 401);
      })
    ).rejects.toThrow("Unauthorized");
  });

  it("invalidates cached GET entries immediately after any mutating POST/PATCH/DELETE", async () => {
    const cache = new ResilientRequestCache(60_000, 60_000);
    let version = 1;
    const first = await cache.run("GET", "/api/owner/shifts", async () => ({ version }));
    expect(first.version).toBe(1);

    // Mutating write must invalidate cache
    version = 2;
    await cache.run("POST", "/api/owner/shifts", async () => ({ ok: true }));

    const afterWrite = await cache.run("GET", "/api/owner/shifts", async () => ({ version }));
    expect(afterWrite.version).toBe(2);
  });

  it("prevents an in-flight GET started before a POST mutation from poisoning the cache with stale data", async () => {
    const cache = new ResilientRequestCache(60_000, 60_000);
    let resolveStaleGet!: (val: { name: string }) => void;

    // Slow GET starts BEFORE mutation
    const staleGetPromise = cache.run(
      "GET",
      "/api/owner/office-config",
      () =>
        new Promise<{ name: string }>((resolve) => {
          resolveStaleGet = resolve;
        })
    );

    // Concurrent POST mutation completes while GET is still in-flight
    await cache.run("POST", "/api/owner/office-config", async () => ({ ok: true }));

    // Now the stale GET finally arrives — it must NOT populate the cache
    resolveStaleGet({ name: "Old Office" });
    await staleGetPromise;

    // Next GET must fetch fresh post-mutation state instead of serving "Old Office"
    const fresh = await cache.run("GET", "/api/owner/office-config", async () => ({
      name: "New Office",
    }));
    expect(fresh.name).toBe("New Office");
  });

  it("never serves stale fallback data from a previous session after invalidateAll()", async () => {
    const cache = new ResilientRequestCache(0, 60_000);
    await cache.run("GET", "/api/owner/employees", async () => ({ tenant: "Owner-A" }));

    // Simulate session expiration or account switch
    cache.invalidateAll();

    // Even on a transient network error, Owner-B must NOT receive Owner-A's cached response
    await expect(
      cache.run("GET", "/api/owner/employees", async () => {
        throw new DomainError("Network down", "NETWORK_ERROR", true);
      })
    ).rejects.toThrow("Network down");
  });

  it("bypasses fresh TTL cache when skipCache is true and refreshes cached entry", async () => {
    const cache = new ResilientRequestCache(60_000, 60_000);
    let version = 1;

    const first = await cache.run("GET", "/api/owner/office-config", async () => ({
      enforceGeofence: true,
      version,
    }));
    expect(first.version).toBe(1);

    version = 2;
    const cached = await cache.run("GET", "/api/owner/office-config", async () => ({
      enforceGeofence: false,
      version,
    }));
    expect(cached.version).toBe(1);

    const bypassed = await cache.run(
      "GET",
      "/api/owner/office-config",
      async () => ({ enforceGeofence: false, version }),
      { skipCache: true }
    );
    expect(bypassed.version).toBe(2);
    expect(bypassed.enforceGeofence).toBe(false);
  });
});
