// Pure, client-safe shapes and rules for the owner-only health panel. The
// server module (admin-health.ts) fills these in; the React health strip reads
// them. Nothing here touches Mongo, env or the network.

import type { WebHealthChecks } from "@/lib/health";

export type CapacityLevel = "ok" | "review" | "critical";

/** At or above this share of a ceiling, capacity needs review (OPERATIONS.md). */
export const CAPACITY_REVIEW_PERCENT = 70;
/** At or above this share of a ceiling, capacity is critical. */
export const CAPACITY_CRITICAL_PERCENT = 90;

/**
 * Integer maths so 140 of 200 is exactly 70 %, never 69.999…. A missing or
 * non-positive ceiling cannot be judged, so it reads as critical rather than ok.
 */
export function capacityLevel(used: number, max: number): CapacityLevel {
  if (!Number.isFinite(used) || !Number.isFinite(max) || max <= 0) {
    return "critical";
  }

  if (used * 100 >= max * CAPACITY_CRITICAL_PERCENT) {
    return "critical";
  }

  return used * 100 >= max * CAPACITY_REVIEW_PERCENT ? "review" : "ok";
}

/** Whole percent of the ceiling, clamped to 0–100 for drawing. */
export function capacityPercent(used: number, max: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(max) || max <= 0) {
    return 0;
  }

  return Math.min(100, Math.max(0, Math.round((used / max) * 100)));
}

export type RealtimeStatus = "ready" | "degraded" | "unready" | "draining";
export type RealtimePersistence = "connected" | "not-configured" | "unavailable";

export type RealtimeHealth =
  | {
      state: "reachable";
      status: RealtimeStatus;
      uptimeSeconds: number;
      persistence: RealtimePersistence;
      capacity: {
        connections: number;
        maxConnections: number;
        rooms: number;
        maxRooms: number;
        pendingResults: number;
      };
    }
  // No usable URL in the environment.
  | { state: "not-configured" }
  // Timed out, refused, redirected, or answered with something that is not the
  // realtime health contract.
  | { state: "unreachable" };

export type MongoCollectionCount = {
  name: string;
  /** null when the count could not be read (tier limit, timeout). */
  documents: number | null;
};

export type MongoHealth =
  | {
      state: "connected";
      /** Bytes; null when dbStats is not allowed on this tier. */
      dataSize: number | null;
      storageSize: number | null;
      indexSize: number | null;
      /** From ADMIN_MONGO_STORAGE_LIMIT_MB, when set. */
      storageLimitBytes: number | null;
      collections: MongoCollectionCount[];
    }
  | { state: "not-configured" }
  | { state: "unavailable" };

export type AdminHealthPayload = {
  ok: true;
  checkedAt: string;
  web: { ok: boolean; checks: WebHealthChecks };
  realtime: RealtimeHealth;
  mongo: MongoHealth;
};

/** "3 d 4 h", "2 h 5 m", "45 s": a small uptime reveals a recent restart. */
export function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);

  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} m`;
  if (minutes > 0) return `${minutes} m`;
  return `${seconds} s`;
}

/** Binary megabytes with one decimal below 10 MB, whole numbers above. */
export function formatMegabytes(bytes: number): string {
  const megabytes = Math.max(0, bytes) / (1024 * 1024);
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes).toLocaleString("en-US")} MB`;
}
