import type { Db } from "mongodb";
import { runAfterResponse } from "@/lib/after-response";
import type { ProfileSurface } from "@/lib/player-profile-types";
import type { PreviousProfileVisit } from "@/lib/player-profiles";

/**
 * Daily usage rollup: one `usage_daily` document per UTC day holding counters only.
 * No player IDs, names, hashes or other identifiers are ever written here. The
 * per-player "seen today?" state already lives on the player profile
 * (`lastSeenAt`, `lastSeenBySurface`), which account deletion removes.
 *
 * Definitions: an "open" (launch) is one `GET /api/profile`, i.e. an app load;
 * a player is "active" on a UTC day if they opened the game that day.
 */

export const USAGE_DAILY_COLLECTION = "usage_daily";
export const USAGE_ROLLUP_MAX_TIME_MS = 2_000;
export const MAX_AGE_BUCKET = 30;

type SurfaceKey = "web" | "activity";

const SURFACE_KEYS: Record<ProfileSurface, SurfaceKey> = {
  web: "web",
  "discord-activity": "activity"
};

const AGE_BUCKETS = [
  ...Array.from({ length: MAX_AGE_BUCKET + 1 }, (_, age) => String(age)),
  `${MAX_AGE_BUCKET + 1}+`
];

/** Every counter the rollup may ever increment. Anything else is rejected. */
export const USAGE_COUNTER_KEYS: ReadonlySet<string> = new Set([
  "opens.web",
  "opens.activity",
  "active.all",
  "active.web",
  "active.activity",
  ...AGE_BUCKETS.map((bucket) => `activeByAge.${bucket}`)
]);

export type UsageIncrement = Record<string, number>;

export type UsagePlan = {
  /** UTC day key, `YYYY-MM-DD`, also the `usage_daily` document `_id`. */
  day: string;
  inc: UsageIncrement;
};

const DAY_MS = 86_400_000;

export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function utcDayNumber(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

/** Whole UTC days since the player first joined, capped into `"0"`…`"30"` or `"31+"`. */
export function ageBucket(createdAt: Date, now: Date): string {
  const age = Math.max(0, utcDayNumber(now) - utcDayNumber(createdAt));
  return age > MAX_AGE_BUCKET ? `${MAX_AGE_BUCKET + 1}+` : String(age);
}

function seenEarlierDay(lastSeen: Date | undefined, now: Date): boolean {
  return lastSeen === undefined || utcDayNumber(lastSeen) < utcDayNumber(now);
}

function lastSeenOnSurface(previous: PreviousProfileVisit, source: ProfileSurface): Date | undefined {
  // Profiles from before per-surface tracking only know the surface of the last load.
  return (
    previous.lastSeenBySurface?.[source] ??
    (previous.source === source ? previous.lastSeenAt : undefined)
  );
}

/**
 * Pure: decide which daily counters one profile load adds. `previous` is the
 * profile as it was before this load (`null` for a brand-new player). Only
 * `GET /api/profile` passes `open: true`.
 */
export function planUsageIncrement(
  previous: PreviousProfileVisit | null,
  now: Date,
  source: ProfileSurface,
  options: { open: boolean } = { open: true }
): UsagePlan {
  const surface = SURFACE_KEYS[source];
  const inc: UsageIncrement = {};

  if (options.open) {
    inc[`opens.${surface}`] = 1;
  }

  if (!previous || seenEarlierDay(previous.lastSeenAt, now)) {
    inc["active.all"] = 1;
    inc[`activeByAge.${previous ? ageBucket(previous.createdAt, now) : "0"}`] = 1;
  }

  if (!previous || seenEarlierDay(lastSeenOnSurface(previous, source), now)) {
    inc[`active.${surface}`] = 1;
  }

  return { day: utcDayKey(now), inc };
}

/** True only for counters on the allowlist with a positive whole-number value. */
export function isSafeUsageIncrement(inc: UsageIncrement): boolean {
  return Object.entries(inc).every(
    ([key, value]) => USAGE_COUNTER_KEYS.has(key) && Number.isSafeInteger(value) && value > 0
  );
}

export function isUsageRollupDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.USAGE_ROLLUP_DISABLED?.trim().toLowerCase() === "true";
}

/**
 * Stored shape (for reference; counters are written with dotted `$inc` keys):
 * `{ _id: "YYYY-MM-DD", day: Date, updatedAt: Date, opens: { web, activity },
 *    active: { all, web, activity }, activeByAge: { "0".."30", "31+" } }`
 */
/** Write one plan to `usage_daily`. Throws on failure; callers run it best-effort. */
export async function writeUsagePlan(db: Db, plan: UsagePlan, now: Date): Promise<void> {
  if (Object.keys(plan.inc).length === 0) {
    return;
  }

  if (!isSafeUsageIncrement(plan.inc)) {
    throw new Error("Refusing to write a usage counter outside the allowlist.");
  }

  await db.collection<{ _id: string }>(USAGE_DAILY_COLLECTION).updateOne(
    { _id: plan.day },
    {
      $inc: plan.inc,
      $set: { updatedAt: now },
      $setOnInsert: { day: new Date(`${plan.day}T00:00:00.000Z`) }
    },
    { upsert: true, maxTimeMS: USAGE_ROLLUP_MAX_TIME_MS }
  );
}

/**
 * Count one profile load after the response is sent. Never throws and never
 * delays or changes the response; set `USAGE_ROLLUP_DISABLED=true` to turn it off.
 */
export function scheduleUsageRollup(
  db: Db,
  previous: PreviousProfileVisit | null,
  now: Date,
  source: ProfileSurface
): Promise<void> {
  if (isUsageRollupDisabled()) {
    return Promise.resolve();
  }

  return runAfterResponse(
    () => writeUsagePlan(db, planUsageIncrement(previous, now, source, { open: true }), now),
    { event: "usage.rollup.failed", summary: "Daily usage counters were not updated." }
  );
}
