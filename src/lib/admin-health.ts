import type { Db } from "mongodb";
import { z } from "zod";
import { getWebHealth } from "@/lib/health";
import { tryGetMongoDb } from "@/lib/mongodb";
import type {
  AdminHealthPayload,
  MongoCollectionCount,
  MongoHealth,
  RealtimeHealth
} from "@/lib/ops-health";

export const REALTIME_HEALTH_TIMEOUT_MS = 4_000;
export const REALTIME_HEALTH_MAX_BYTES = 4_096;
const MONGO_MAX_TIME_MS = 4_000;
const HEALTH_MEMO_MS = 10_000;

// Counted with estimatedDocumentCount (metadata only, no scan). Better Auth owns
// user/session/account; the rest are the game's own collections.
export const ADMIN_COUNTED_COLLECTIONS = [
  "player_profiles",
  "matches",
  "duel_results",
  "party_series",
  "high-scores",
  "visitors",
  "activity_sessions",
  "user",
  "session",
  "account",
  "music-tracks",
  "rate_limits"
] as const;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

type RealtimeUrlEnv = {
  ADMIN_REALTIME_HEALTH_URL?: string;
  NEXT_PUBLIC_MULTIPLAYER_URL?: string;
  NODE_ENV?: string;
};

/**
 * The realtime /health URL comes only from the environment, never from a
 * request. ADMIN_REALTIME_HEALTH_URL wins and must already point at /health;
 * otherwise the public multiplayer socket URL is reused with its scheme swapped
 * (wss → https) and its path forced to /health. Plain http is accepted only for
 * a loopback host outside production. Anything else is not configured.
 */
export function resolveRealtimeHealthUrl(env: RealtimeUrlEnv): URL | null {
  const explicit = env.ADMIN_REALTIME_HEALTH_URL?.trim();
  const derived = env.NEXT_PUBLIC_MULTIPLAYER_URL?.trim();
  const raw = explicit || derived;

  if (!raw) {
    return null;
  }

  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol === "wss:") url.protocol = "https:";
  if (url.protocol === "ws:") url.protocol = "http:";

  const loopbackAllowed =
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    env.NODE_ENV !== "production";

  if (url.protocol !== "https:" && !loopbackAllowed) {
    return null;
  }

  if (url.username || url.password) {
    return null;
  }

  if (explicit) {
    if (url.pathname !== "/health" || url.search || url.hash) {
      return null;
    }
  } else {
    url.pathname = "/health";
    url.search = "";
    url.hash = "";
  }

  return url;
}

const count = z.number().int().min(0).max(1_000_000_000);

// Only these fields are read; anything else in the upstream body is dropped and
// the result is rebuilt field by field, so no raw upstream text is forwarded.
const realtimeHealthSchema = z.object({
  status: z.enum(["ready", "degraded", "unready", "draining"]),
  uptimeSeconds: count,
  checks: z.object({
    persistence: z.enum(["connected", "not-configured", "unavailable"])
  }),
  capacity: z.object({
    connections: count,
    maxConnections: count,
    rooms: count,
    maxRooms: count,
    pendingResults: count
  })
});

async function readCappedText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }

  if (!response.body) {
    return null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;

    received += value.byteLength;

    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }

    chunks.push(value);
  }

  const bytes = new Uint8Array(received);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(bytes);
}

/** Parses an already-read realtime /health body into the panel's shape. */
export function parseRealtimeHealth(text: string): RealtimeHealth {
  let json: unknown;

  try {
    json = JSON.parse(text);
  } catch {
    return { state: "unreachable" };
  }

  const parsed = realtimeHealthSchema.safeParse(json);

  if (!parsed.success) {
    return { state: "unreachable" };
  }

  const { status, uptimeSeconds, checks, capacity } = parsed.data;

  return {
    state: "reachable",
    status,
    uptimeSeconds,
    persistence: checks.persistence,
    capacity: {
      connections: capacity.connections,
      maxConnections: capacity.maxConnections,
      rooms: capacity.rooms,
      maxRooms: capacity.maxRooms,
      pendingResults: capacity.pendingResults
    }
  };
}

/**
 * The realtime service answers 503 with the same body while draining or unready,
 * so the status code is not checked; the body contract is.
 */
export async function fetchRealtimeHealth(
  url: URL | null,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = REALTIME_HEALTH_TIMEOUT_MS
): Promise<RealtimeHealth> {
  if (!url) {
    return { state: "not-configured" };
  }

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await readCappedText(response, REALTIME_HEALTH_MAX_BYTES);

    return text === null ? { state: "unreachable" } : parseRealtimeHealth(text);
  } catch {
    return { state: "unreachable" };
  }
}

/** Whole megabytes from ADMIN_MONGO_STORAGE_LIMIT_MB, or null when unset or junk. */
export function parseStorageLimitBytes(raw: string | undefined): number | null {
  const value = raw?.trim();

  if (!value || !/^\d{1,7}$/.test(value)) {
    return null;
  }

  const megabytes = Number(value);
  return megabytes > 0 ? megabytes * 1024 * 1024 : null;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

async function collectionCount(db: Db, name: string): Promise<MongoCollectionCount> {
  try {
    const documents = await db
      .collection(name)
      .estimatedDocumentCount({ maxTimeMS: MONGO_MAX_TIME_MS });
    return { name, documents };
  } catch {
    return { name, documents: null };
  }
}

export async function getMongoHealth(
  storageLimit = process.env.ADMIN_MONGO_STORAGE_LIMIT_MB
): Promise<MongoHealth> {
  const { db, mongo } = await tryGetMongoDb();

  if (!db) {
    return { state: mongo === "unavailable" ? "unavailable" : "not-configured" };
  }

  // Shared and serverless tiers can refuse dbStats; each figure stays
  // independent so one refusal never hides the rest.
  let stats: Record<string, unknown> = {};

  try {
    stats = await db.command(
      { dbStats: 1, scale: 1 },
      { signal: AbortSignal.timeout(MONGO_MAX_TIME_MS) }
    );
  } catch {
    stats = {};
  }

  const collections = await Promise.all(
    ADMIN_COUNTED_COLLECTIONS.map((name) => collectionCount(db, name))
  );

  return {
    state: "connected",
    dataSize: finiteOrNull(stats.dataSize),
    storageSize: finiteOrNull(stats.storageSize),
    indexSize: finiteOrNull(stats.indexSize),
    storageLimitBytes: parseStorageLimitBytes(storageLimit),
    collections
  };
}

async function loadAdminHealth(): Promise<AdminHealthPayload> {
  const [web, realtime, mongo] = await Promise.all([
    getWebHealth(),
    fetchRealtimeHealth(resolveRealtimeHealthUrl(process.env)),
    getMongoHealth()
  ]);

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    web,
    realtime,
    mongo
  };
}

const healthMemo = globalThis as typeof globalThis & {
  neonFuseAdminHealth?: { expiresAt: number; value: Promise<AdminHealthPayload> };
};

/**
 * One health read per instance per 10 s, shared by concurrent callers, so a
 * left-open tab or a burst of refreshes cannot hammer Mongo or Render.
 */
export function getAdminHealth(now = Date.now()): Promise<AdminHealthPayload> {
  const cached = healthMemo.neonFuseAdminHealth;

  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const value = loadAdminHealth();
  healthMemo.neonFuseAdminHealth = { expiresAt: now + HEALTH_MEMO_MS, value };
  value.catch(() => {
    if (healthMemo.neonFuseAdminHealth?.value === value) {
      healthMemo.neonFuseAdminHealth = undefined;
    }
  });

  return value;
}
