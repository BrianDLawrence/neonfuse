import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tryGetMongoDb: vi.fn(),
  getWebHealth: vi.fn()
}));

vi.mock("@/lib/mongodb", () => ({ tryGetMongoDb: mocks.tryGetMongoDb }));
vi.mock("@/lib/health", () => ({ getWebHealth: mocks.getWebHealth }));

import {
  ADMIN_COUNTED_COLLECTIONS,
  fetchRealtimeHealth,
  getMongoHealth,
  parseRealtimeHealth,
  parseStorageLimitBytes,
  REALTIME_HEALTH_MAX_BYTES,
  resolveRealtimeHealthUrl
} from "./admin-health";

const HEALTHY = {
  ok: true,
  service: "neon-fuse-realtime",
  status: "ready",
  uptimeSeconds: 3_600,
  checks: { persistence: "connected" },
  capacity: { connections: 12, maxConnections: 200, rooms: 4, maxRooms: 100, pendingResults: 0 }
};

afterEach(() => {
  vi.clearAllMocks();
});

describe("resolveRealtimeHealthUrl", () => {
  it("derives https /health from the public multiplayer socket URL", () => {
    expect(
      resolveRealtimeHealthUrl({
        NEXT_PUBLIC_MULTIPLAYER_URL: "wss://realtime.example.com/multiplayer?x=1#y"
      })?.href
    ).toBe("https://realtime.example.com/health");
  });

  it("prefers ADMIN_REALTIME_HEALTH_URL and requires it to point at /health", () => {
    expect(
      resolveRealtimeHealthUrl({
        ADMIN_REALTIME_HEALTH_URL: "https://rt.example.com/health",
        NEXT_PUBLIC_MULTIPLAYER_URL: "wss://other.example.com/multiplayer"
      })?.href
    ).toBe("https://rt.example.com/health");
    expect(
      resolveRealtimeHealthUrl({ ADMIN_REALTIME_HEALTH_URL: "https://rt.example.com/admin" })
    ).toBeNull();
    expect(
      resolveRealtimeHealthUrl({ ADMIN_REALTIME_HEALTH_URL: "https://rt.example.com/health?a=1" })
    ).toBeNull();
  });

  it("rejects other schemes, credentials and junk", () => {
    for (const raw of [
      "http://rt.example.com/health",
      "ftp://rt.example.com/health",
      "file:///etc/passwd",
      "https://user:pass@rt.example.com/health",
      "not a url"
    ]) {
      expect(resolveRealtimeHealthUrl({ ADMIN_REALTIME_HEALTH_URL: raw })).toBeNull();
    }
    expect(resolveRealtimeHealthUrl({})).toBeNull();
  });

  it("allows plain http only for loopback outside production", () => {
    const local = { NEXT_PUBLIC_MULTIPLAYER_URL: "ws://localhost:3001/multiplayer" };

    expect(resolveRealtimeHealthUrl({ ...local, NODE_ENV: "development" })?.href).toBe(
      "http://localhost:3001/health"
    );
    expect(resolveRealtimeHealthUrl({ ...local, NODE_ENV: "production" })).toBeNull();
    expect(
      resolveRealtimeHealthUrl({
        NEXT_PUBLIC_MULTIPLAYER_URL: "ws://10.0.0.5:3001/multiplayer",
        NODE_ENV: "development"
      })
    ).toBeNull();
  });
});

describe("parseRealtimeHealth", () => {
  it("keeps only the contract fields", () => {
    const parsed = parseRealtimeHealth(
      JSON.stringify({ ...HEALTHY, secret: "leak", capacity: { ...HEALTHY.capacity, extra: 1 } })
    );

    expect(parsed).toEqual({
      state: "reachable",
      status: "ready",
      uptimeSeconds: 3_600,
      persistence: "connected",
      capacity: HEALTHY.capacity
    });
    expect(JSON.stringify(parsed)).not.toContain("leak");
  });

  it("treats malformed or out-of-contract bodies as unreachable", () => {
    expect(parseRealtimeHealth("<html>")).toEqual({ state: "unreachable" });
    expect(parseRealtimeHealth(JSON.stringify({ ...HEALTHY, status: "exploded" }))).toEqual({
      state: "unreachable"
    });
    expect(
      parseRealtimeHealth(
        JSON.stringify({ ...HEALTHY, capacity: { ...HEALTHY.capacity, connections: -1 } })
      )
    ).toEqual({ state: "unreachable" });
  });
});

describe("fetchRealtimeHealth", () => {
  const url = new URL("https://rt.example.com/health");

  it("is not configured without a URL and never fetches", async () => {
    const fetchImpl = vi.fn();

    await expect(fetchRealtimeHealth(null, fetchImpl)).resolves.toEqual({
      state: "not-configured"
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses redirects and reads a 503 body (draining) as a reading", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...HEALTHY, ok: false, status: "draining" }), { status: 503 })
    );

    await expect(fetchRealtimeHealth(url, fetchImpl)).resolves.toMatchObject({
      state: "reachable",
      status: "draining"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ redirect: "error", method: "GET" })
    );
  });

  it("is unreachable when the fetch throws or times out", async () => {
    await expect(
      fetchRealtimeHealth(url, vi.fn().mockRejectedValue(new TypeError("redirect")))
    ).resolves.toEqual({ state: "unreachable" });

    const hanging = vi.fn(
      (_input: URL | RequestInfo, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        })
    );
    await expect(fetchRealtimeHealth(url, hanging, 10)).resolves.toEqual({
      state: "unreachable"
    });
  });

  it("rejects oversize bodies, declared or streamed", async () => {
    const big = "x".repeat(REALTIME_HEALTH_MAX_BYTES + 1);

    await expect(
      fetchRealtimeHealth(url, vi.fn().mockResolvedValue(new Response(big)))
    ).resolves.toEqual({ state: "unreachable" });
    await expect(
      fetchRealtimeHealth(
        url,
        vi.fn().mockResolvedValue(
          new Response("{}", { headers: { "content-length": String(REALTIME_HEALTH_MAX_BYTES * 2) } })
        )
      )
    ).resolves.toEqual({ state: "unreachable" });
  });
});

describe("parseStorageLimitBytes", () => {
  it("reads whole megabytes and ignores junk", () => {
    expect(parseStorageLimitBytes("512")).toBe(512 * 1024 * 1024);
    expect(parseStorageLimitBytes(undefined)).toBeNull();
    expect(parseStorageLimitBytes("0")).toBeNull();
    expect(parseStorageLimitBytes("-5")).toBeNull();
    expect(parseStorageLimitBytes("5e9")).toBeNull();
    expect(parseStorageLimitBytes("512MB")).toBeNull();
  });
});

describe("getMongoHealth", () => {
  it("reports configuration and connection states without detail", async () => {
    mocks.tryGetMongoDb.mockResolvedValue({ db: null, mongo: "not-configured" });
    await expect(getMongoHealth()).resolves.toEqual({ state: "not-configured" });

    mocks.tryGetMongoDb.mockResolvedValue({
      db: null,
      mongo: "unavailable",
      error: "mongodb://user:secret@cluster"
    });
    const unavailable = await getMongoHealth();
    expect(unavailable).toEqual({ state: "unavailable" });
  });

  it("keeps each figure independent when the tier refuses some commands", async () => {
    const estimatedDocumentCount = vi
      .fn()
      .mockResolvedValueOnce(42)
      .mockRejectedValueOnce(new Error("not allowed"))
      .mockResolvedValue(7);
    mocks.tryGetMongoDb.mockResolvedValue({
      mongo: "connected",
      db: {
        command: vi.fn().mockRejectedValue(new Error("dbStats not allowed")),
        collection: vi.fn(() => ({ estimatedDocumentCount }))
      }
    });

    const health = await getMongoHealth("512");

    expect(health).toMatchObject({
      state: "connected",
      dataSize: null,
      storageSize: null,
      indexSize: null,
      storageLimitBytes: 512 * 1024 * 1024
    });
    if (health.state !== "connected") throw new Error("expected connected");
    expect(health.collections).toHaveLength(ADMIN_COUNTED_COLLECTIONS.length);
    expect(health.collections[0]).toEqual({ name: "player_profiles", documents: 42 });
    expect(health.collections[1]).toEqual({ name: "matches", documents: null });
  });

  it("reads sizes from dbStats", async () => {
    mocks.tryGetMongoDb.mockResolvedValue({
      mongo: "connected",
      db: {
        command: vi.fn().mockResolvedValue({ dataSize: 1_000, storageSize: 4_096, indexSize: 2_048 }),
        collection: vi.fn(() => ({ estimatedDocumentCount: vi.fn().mockResolvedValue(0) }))
      }
    });

    await expect(getMongoHealth(undefined)).resolves.toMatchObject({
      dataSize: 1_000,
      storageSize: 4_096,
      indexSize: 2_048,
      storageLimitBytes: null
    });
  });
});
