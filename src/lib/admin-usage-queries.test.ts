import type { Db, Document } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  campaignPipeline,
  clearAdminUsageMemo,
  dailyFusePipeline,
  duelRoundsPipeline,
  getAdminUsage,
  loadAdminUsage,
  matchRoundsPipeline,
  newPlayersPipeline,
  roundPlayersPipeline
} from "@/lib/admin-usage-queries";

const NOW = new Date("2026-12-20T14:00:00.000Z");
const BOUNDS = { start: new Date("2026-12-14T00:00:00.000Z"), end: new Date("2026-12-21T00:00:00.000Z") };

type Handlers = {
  aggregate?: (collection: string, pipeline: Document[]) => Document[] | Promise<Document[]>;
  count?: (collection: string, filter: Document) => number | Promise<number>;
  usageDocs?: Document[];
  firstUsage?: Document | null;
};

function fakeDb(handlers: Handlers = {}) {
  const calls: Array<{ collection: string; op: string; arg?: unknown }> = [];

  const db = {
    collection(name: string) {
      return {
        aggregate(pipeline: Document[]) {
          calls.push({ collection: name, op: "aggregate", arg: pipeline });
          return { toArray: async () => (await handlers.aggregate?.(name, pipeline)) ?? [] };
        },
        async countDocuments(filter: Document) {
          calls.push({ collection: name, op: "countDocuments", arg: filter });
          return (await handlers.count?.(name, filter)) ?? 0;
        },
        async estimatedDocumentCount() {
          calls.push({ collection: name, op: "estimatedDocumentCount" });
          return 42;
        },
        find(filter: Document) {
          calls.push({ collection: name, op: "find", arg: filter });
          return { toArray: async () => handlers.usageDocs ?? [] };
        },
        async findOne() {
          calls.push({ collection: name, op: "findOne" });
          return handlers.firstUsage ?? null;
        }
      };
    }
  };

  return { db: db as unknown as Db, calls };
}

/** Every key anywhere in the payload: nothing outside these may ever appear. */
const ALLOWED_KEYS = new Set([
  "ok", "generatedAt", "range", "days", "rollupStartedOn", "players", "total", "active24h", "active7d",
  "active30d", "newPlayers", "activity", "opensWeb", "opensActivity", "activeAll", "activeWeb",
  "activeActivity", "rounds", "perDay", "totals", "partySeries", "campaign", "player-vs-bot",
  "bot-skirmish", "daily", "duel", "party", "roundPlayers", "dailyFuse", "dateKey", "wins", "stageId",
  "tried", "cleared", "retention", "offsets", "rows", "day", "cohort", "cells", "state", "returned",
  "rate", "provisional", "summary", "cohorts"
]);

function keysOf(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((item) => keysOf(item, keys));
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (!/^\d+$/.test(key)) keys.add(key);
      keysOf(item, keys);
    }
  }
  return keys;
}

const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

beforeEach(() => {
  clearAdminUsageMemo();
});

afterEach(() => {
  warn.mockClear();
});

describe("pipelines", () => {
  it.each([
    ["new players", newPlayersPipeline],
    ["match rounds", matchRoundsPipeline],
    ["duel rounds", duelRoundsPipeline],
    ["round players", roundPlayersPipeline],
    ["Daily Fuse", dailyFusePipeline],
    ["campaign", campaignPipeline]
  ])("%s starts with a bounded createdAt match", (_, build) => {
    const [first] = build(BOUNDS);

    expect(first.$match.createdAt).toEqual({ $gte: BOUNDS.start, $lt: BOUNDS.end });
  });

  it("buckets days in UTC", () => {
    expect(JSON.stringify(newPlayersPipeline(BOUNDS))).toContain('"timezone":"UTC"');
  });

  it("bounds the duel half of the round-player union too", () => {
    const union = roundPlayersPipeline(BOUNDS).find((stage) => stage.$unionWith)?.$unionWith;

    expect(union.coll).toBe("duel_results");
    expect(union.pipeline[0].$match.createdAt).toEqual({ $gte: BOUNDS.start, $lt: BOUNDS.end });
  });

  it("ends every pipeline in counts, never in player IDs", () => {
    expect(roundPlayersPipeline(BOUNDS).at(-1)).toEqual({ $group: { _id: "$_id.day", count: { $sum: 1 } } });
    expect(dailyFusePipeline(BOUNDS).at(-2)?.$project.players).toEqual({ $size: "$players" });
    expect(campaignPipeline(BOUNDS).at(-1)?.$group._id).toBe("$_id.stage");
  });
});

describe("loadAdminUsage", () => {
  function realisticDb() {
    return fakeDb({
      aggregate(collection, pipeline) {
        const json = JSON.stringify(pipeline);

        if (collection === "player_profiles") {
          return [
            { _id: "2026-12-19", count: 4 },
            { _id: "2026-12-20", count: 3 }
          ];
        }
        if (collection === "duel_results") {
          return [
            { _id: { day: "2026-12-20", mode: "duel" }, count: 2 },
            { _id: { day: "2026-12-20", mode: "party" }, count: 5 }
          ];
        }
        if (json.includes("$unionWith")) return [{ _id: "2026-12-20", count: 6 }];
        if (json.includes('"mode":"daily"')) {
          return [{ dateKey: "2026-12-20", rounds: 9, players: 4, wins: 2 }];
        }
        if (json.includes('"mode":"campaign"')) {
          return [
            { _id: "1-2", tried: 3, cleared: 1 },
            { _id: "1-1", tried: 5, cleared: 4 },
            { _id: "1-10", tried: 1, cleared: 0 }
          ];
        }
        return [
          { _id: { day: "2026-12-19", mode: "campaign" }, count: 8 },
          { _id: { day: "2026-12-20", mode: "daily" }, count: 9 }
        ];
      },
      count(collection, filter) {
        if (collection === "party_series") return 1;
        const since = (filter.lastSeenAt as { $gte: Date }).$gte.getTime();
        return NOW.getTime() - since <= 86_400_000 ? 5 : 11;
      },
      usageDocs: [
        {
          _id: "2026-12-20",
          day: new Date("2026-12-20T00:00:00Z"),
          opens: { web: 7, activity: 3 },
          active: { all: 6, web: 4, activity: 2 },
          activeByAge: { "0": 3, "1": 1 }
        }
      ],
      firstUsage: { _id: "2026-12-20" }
    });
  }

  it("assembles every section from counts", async () => {
    const payload = await loadAdminUsage(realisticDb().db, "7d", NOW);

    expect(payload.days).toHaveLength(7);
    expect(payload.rollupStartedOn).toBe("2026-12-20");
    expect(payload.players).toEqual({ total: 42, active24h: 5, active7d: 11, active30d: 11 });
    expect(payload.newPlayers).toEqual([0, 0, 0, 0, 0, 4, 3]);
    expect(payload.activity?.opensWeb).toEqual([null, null, null, null, null, null, 7]);
    expect(payload.activity?.activeAll.at(-1)).toBe(6);
    expect(payload.rounds?.totals).toMatchObject({ campaign: 8, daily: 9, duel: 2, party: 5 });
    expect(payload.rounds?.partySeries).toBe(1);
    expect(payload.roundPlayers?.at(-1)).toBe(6);
    expect(payload.dailyFuse).toEqual([{ dateKey: "2026-12-20", rounds: 9, players: 4, wins: 2 }]);
    expect(payload.campaign?.map((row) => row.stageId)).toEqual(["1-1", "1-2", "1-10"]);
    expect(payload.retention?.rows[1]).toEqual({
      day: "2026-12-19",
      cohort: 4,
      cells: [
        { state: "value", returned: 1, cohort: 4, rate: 0.25, provisional: true },
        { state: "pending" },
        { state: "pending" },
        { state: "pending" }
      ]
    });
  });

  it("returns only allowlisted keys and no identifiers", async () => {
    const payload = await loadAdminUsage(realisticDb().db, "7d", NOW);
    const unexpected = [...keysOf(payload)].filter((key) => !ALLOWED_KEYS.has(key));

    expect(unexpected).toEqual([]);
    expect(JSON.stringify(payload)).not.toMatch(/accountId|playerId|discord|name/i);
  });

  it("works with no usage_daily documents yet", async () => {
    const { db } = fakeDb();
    const payload = await loadAdminUsage(db, "30d", NOW);

    expect(payload.rollupStartedOn).toBeNull();
    expect(payload.activity?.activeAll.every((value) => value === null)).toBe(true);
    expect(payload.retention).toEqual({
      offsets: [1, 7, 14, 30],
      rows: [],
      summary: [1, 7, 14, 30].map(() => ({ returned: 0, cohort: 0, cohorts: 0, rate: null }))
    });
  });

  it("nulls only the section whose query failed and logs no error text", async () => {
    const { db } = fakeDb({
      aggregate(collection, pipeline) {
        if (JSON.stringify(pipeline).includes("$unionWith")) {
          throw new Error("operation exceeded time limit for player 123456789012345678");
        }
        return [];
      }
    });

    const payload = await loadAdminUsage(db, "7d", NOW);

    expect(payload.roundPlayers).toBeNull();
    expect(payload.newPlayers).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(payload.rounds).not.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    expect(JSON.parse(logged)).toMatchObject({
      event: "usage.query.failed",
      fields: { section: "round-players", timedOut: true }
    });
    expect(logged).not.toContain("123456789012345678");
  });

  it("drops retention when either of its inputs failed", async () => {
    const { db } = fakeDb({
      aggregate(collection) {
        if (collection === "player_profiles") throw new Error("boom");
        return [];
      }
    });

    const payload = await loadAdminUsage(db, "7d", NOW);

    expect(payload.newPlayers).toBeNull();
    expect(payload.retention).toBeNull();
  });
});

describe("getAdminUsage memo", () => {
  it("shares one read per range for a minute", async () => {
    const { db, calls } = fakeDb();
    const t = NOW.getTime();

    const [a, b] = await Promise.all([getAdminUsage(db, "7d", t), getAdminUsage(db, "7d", t + 1_000)]);
    const reads = calls.length;

    expect(a).toBe(b);
    await getAdminUsage(db, "7d", t + 59_000);
    expect(calls.length).toBe(reads);

    await getAdminUsage(db, "30d", t + 59_000);
    expect(calls.length).toBe(reads * 2);

    await getAdminUsage(db, "7d", t + 61_000);
    expect(calls.length).toBe(reads * 3);
  });
});
