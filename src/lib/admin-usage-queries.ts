import type { Db, Document } from "mongodb";
import {
  alignCounts,
  buildActivitySeries,
  buildRoundsSection,
  computeRetention,
  parseUsageDaily,
  rangeBounds,
  rangeDays,
  type UsageDailyCounters
} from "@/lib/admin-usage";
import type {
  AdminUsagePayload,
  CampaignStageRow,
  DailyFuseRow,
  PlayerTotals,
  UsageRange
} from "@/lib/admin-usage-types";
import { reportOperationalWarning } from "@/lib/server-observability";
import { USAGE_DAILY_COLLECTION } from "@/lib/usage-rollup";

// Server-only reads for the owner usage screen. Every pipeline starts with a
// bounded `createdAt` match, groups down to counts inside MongoDB, and returns
// only day keys, mode names and numbers: player IDs are used to count distinct
// players inside the pipeline and never leave the database.

export const USAGE_QUERY_MAX_TIME_MS = 8_000;
const USAGE_MEMO_MS = 60_000;
const WARNING_INTERVAL_MS = 60_000;
const HOUR_MS = 3_600_000;

type Bounds = { start: Date; end: Date };

const utcDay = (field: string) => ({
  $dateToString: { format: "%Y-%m-%d", date: field, timezone: "UTC" }
});

const inRange = ({ start, end }: Bounds) => ({ $gte: start, $lt: end });

export function newPlayersPipeline(bounds: Bounds): Document[] {
  return [
    { $match: { createdAt: inRange(bounds) } },
    { $group: { _id: utcDay("$createdAt"), count: { $sum: 1 } } }
  ];
}

export function matchRoundsPipeline(bounds: Bounds): Document[] {
  return [
    { $match: { createdAt: inRange(bounds) } },
    {
      $group: {
        _id: { day: utcDay("$createdAt"), mode: { $ifNull: ["$mode", "player-vs-bot"] } },
        count: { $sum: 1 }
      }
    }
  ];
}

export function duelRoundsPipeline(bounds: Bounds): Document[] {
  return [
    { $match: { createdAt: inRange(bounds) } },
    {
      $group: {
        // Duel results carry no mode; Party Brawl rounds say "party".
        _id: { day: utcDay("$createdAt"), mode: { $ifNull: ["$mode", "duel"] } },
        count: { $sum: 1 }
      }
    }
  ];
}

/** Distinct people per day who finished a solo round or a Discord multiplayer round. */
export function roundPlayersPipeline(bounds: Bounds): Document[] {
  return [
    { $match: { createdAt: inRange(bounds), accountId: { $type: "string" } } },
    { $project: { _id: 0, day: utcDay("$createdAt"), player: "$accountId" } },
    {
      $unionWith: {
        coll: "duel_results",
        pipeline: [
          { $match: { createdAt: inRange(bounds) } },
          { $unwind: "$players" },
          { $project: { _id: 0, day: utcDay("$createdAt"), player: "$players" } }
        ]
      }
    },
    { $group: { _id: { day: "$day", player: "$player" } } },
    { $group: { _id: "$_id.day", count: { $sum: 1 } } }
  ];
}

export function dailyFusePipeline(bounds: Bounds): Document[] {
  return [
    { $match: { createdAt: inRange(bounds), mode: "daily" } },
    {
      $group: {
        _id: "$dateKey",
        rounds: { $sum: 1 },
        players: { $addToSet: "$accountId" },
        wins: { $sum: { $cond: [{ $eq: ["$winner", "player"] }, 1, 0] } }
      }
    },
    { $project: { _id: 0, dateKey: "$_id", rounds: 1, wins: 1, players: { $size: "$players" } } },
    { $sort: { dateKey: -1 } }
  ];
}

export function campaignPipeline(bounds: Bounds): Document[] {
  return [
    { $match: { createdAt: inRange(bounds), mode: "campaign" } },
    {
      $group: {
        _id: { stage: "$stageId", player: "$accountId" },
        won: { $max: { $cond: [{ $eq: ["$winner", "player"] }, 1, 0] } }
      }
    },
    { $group: { _id: "$_id.stage", tried: { $sum: 1 }, cleared: { $sum: "$won" } } }
  ];
}

const AGGREGATE_OPTIONS = { maxTimeMS: USAGE_QUERY_MAX_TIME_MS } as const;

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function dayCounts(rows: Document[]): Array<{ day: string; count: number }> {
  return rows.flatMap((row) =>
    typeof row._id === "string" ? [{ day: row._id, count: count(row.count) }] : []
  );
}

function modeCounts(rows: Document[]): Array<{ day: string; mode: string; count: number }> {
  return rows.flatMap((row) =>
    typeof row._id?.day === "string" && typeof row._id?.mode === "string"
      ? [{ day: row._id.day, mode: row._id.mode, count: count(row.count) }]
      : []
  );
}

async function readPlayers(db: Db, now: Date): Promise<PlayerTotals> {
  const profiles = db.collection("player_profiles");
  const since = (hours: number) =>
    profiles.countDocuments(
      { lastSeenAt: { $gte: new Date(now.getTime() - hours * HOUR_MS) } },
      AGGREGATE_OPTIONS
    );

  const [total, active24h, active7d, active30d] = await Promise.all([
    profiles.estimatedDocumentCount(AGGREGATE_OPTIONS),
    since(24),
    since(24 * 7),
    since(24 * 30)
  ]);

  return { total, active24h, active7d, active30d };
}

async function readUsageDaily(
  db: Db,
  days: string[]
): Promise<{ usage: Map<string, UsageDailyCounters>; startedOn: string | null }> {
  const collection = db.collection<{ _id: string }>(USAGE_DAILY_COLLECTION);
  const [documents, first] = await Promise.all([
    collection
      .find(
        { _id: { $gte: days[0], $lte: days[days.length - 1] } },
        { projection: { opens: 1, active: 1, activeByAge: 1 }, maxTimeMS: USAGE_QUERY_MAX_TIME_MS }
      )
      .toArray(),
    collection.findOne({}, { sort: { _id: 1 }, projection: { _id: 1 }, maxTimeMS: USAGE_QUERY_MAX_TIME_MS })
  ]);

  const usage = new Map<string, UsageDailyCounters>();

  for (const document of documents) {
    const parsed = parseUsageDaily(document);
    if (parsed) usage.set(parsed.day, parsed);
  }

  const startedOn = parseUsageDaily(first)?.day ?? null;
  return { usage, startedOn };
}

async function readRounds(db: Db, days: string[], bounds: Bounds) {
  const [matchRows, duelRows, partySeries] = await Promise.all([
    db.collection("matches").aggregate(matchRoundsPipeline(bounds), AGGREGATE_OPTIONS).toArray(),
    db.collection("duel_results").aggregate(duelRoundsPipeline(bounds), AGGREGATE_OPTIONS).toArray(),
    // Series are a footnote to the rounds, so their failure alone leaves the rounds standing.
    settle("party-series", db.collection("party_series").countDocuments({ createdAt: inRange(bounds) }, AGGREGATE_OPTIONS))
  ]);

  return buildRoundsSection(days, [...modeCounts(matchRows), ...modeCounts(duelRows)], partySeries);
}

async function readDailyFuse(db: Db, bounds: Bounds): Promise<DailyFuseRow[]> {
  const rows = await db.collection("matches").aggregate(dailyFusePipeline(bounds), AGGREGATE_OPTIONS).toArray();

  return rows.flatMap((row) =>
    typeof row.dateKey === "string"
      ? [{ dateKey: row.dateKey, rounds: count(row.rounds), players: count(row.players), wins: count(row.wins) }]
      : []
  );
}

async function readCampaign(db: Db, bounds: Bounds): Promise<CampaignStageRow[]> {
  const rows = await db.collection("matches").aggregate(campaignPipeline(bounds), AGGREGATE_OPTIONS).toArray();

  return rows
    .flatMap((row) =>
      typeof row._id === "string"
        ? [{ stageId: row._id, tried: count(row.tried), cleared: count(row.cleared) }]
        : []
    )
    .sort((a, b) => a.stageId.localeCompare(b.stageId, "en", { numeric: true }));
}

const lastWarnedAt = new Map<string, number>();

/** One warning per section per minute per instance; no error text, no identifiers. */
function reportSectionFailure(section: string, error: unknown): void {
  const now = Date.now();
  const last = lastWarnedAt.get(section);

  if (last !== undefined && now - last < WARNING_INTERVAL_MS) return;

  lastWarnedAt.set(section, now);
  reportOperationalWarning({
    service: "web",
    event: "usage.query.failed",
    summary: "A section of the admin usage screen could not be read",
    fields: {
      section,
      timedOut: error instanceof Error && /time|exceeded/i.test(error.name + error.message)
    }
  });
}

async function settle<T>(section: string, work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    reportSectionFailure(section, error);
    return null;
  }
}

/** Reads every section of the usage screen; a failed section is null, never the whole response. */
export async function loadAdminUsage(db: Db, range: UsageRange, now = new Date()): Promise<AdminUsagePayload> {
  const days = rangeDays(range, now);
  const bounds = rangeBounds(days);

  const [players, newPlayerRows, usageDaily, rounds, roundPlayerRows, dailyFuse, campaign] = await Promise.all([
    settle("players", readPlayers(db, now)),
    settle(
      "new-players",
      db.collection("player_profiles").aggregate(newPlayersPipeline(bounds), AGGREGATE_OPTIONS).toArray()
    ),
    settle("usage-daily", readUsageDaily(db, days)),
    settle("rounds", readRounds(db, days, bounds)),
    settle(
      "round-players",
      db.collection("matches").aggregate(roundPlayersPipeline(bounds), AGGREGATE_OPTIONS).toArray()
    ),
    settle("daily-fuse", readDailyFuse(db, bounds)),
    settle("campaign", readCampaign(db, bounds))
  ]);

  const newPlayers = newPlayerRows ? alignCounts(days, dayCounts(newPlayerRows)) : null;

  return {
    ok: true,
    generatedAt: now.toISOString(),
    range,
    days,
    rollupStartedOn: usageDaily?.startedOn ?? null,
    players,
    newPlayers,
    activity: usageDaily ? buildActivitySeries(days, usageDaily.usage, usageDaily.startedOn) : null,
    rounds,
    roundPlayers: roundPlayerRows ? alignCounts(days, dayCounts(roundPlayerRows)) : null,
    dailyFuse,
    campaign,
    retention:
      newPlayers && usageDaily
        ? computeRetention(days, newPlayers, usageDaily.usage, usageDaily.startedOn)
        : null
  };
}

const usageMemo = globalThis as typeof globalThis & {
  neonFuseAdminUsage?: Map<UsageRange, { expiresAt: number; value: Promise<AdminUsagePayload> }>;
};

/**
 * One usage read per range per instance per minute, shared by concurrent
 * callers, so refreshes and range flips cannot hammer MongoDB.
 */
export function getAdminUsage(db: Db, range: UsageRange, nowMs = Date.now()): Promise<AdminUsagePayload> {
  const memo = (usageMemo.neonFuseAdminUsage ??= new Map());
  const cached = memo.get(range);

  if (cached && cached.expiresAt > nowMs) {
    return cached.value;
  }

  const value = loadAdminUsage(db, range, new Date(nowMs));
  memo.set(range, { expiresAt: nowMs + USAGE_MEMO_MS, value });
  value.catch(() => {
    if (memo.get(range)?.value === value) memo.delete(range);
  });

  return value;
}

/** Test hook: forget memoized reads. */
export function clearAdminUsageMemo(): void {
  usageMemo.neonFuseAdminUsage?.clear();
}
