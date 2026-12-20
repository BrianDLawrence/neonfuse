import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAfterResponseWarnings } from "@/lib/after-response";
import { deletePlayerData } from "@/lib/player-data-deletion";
import type { PreviousProfileVisit } from "@/lib/player-profiles";
import {
  USAGE_COUNTER_KEYS,
  USAGE_DAILY_COLLECTION,
  ageBucket,
  isSafeUsageIncrement,
  isUsageRollupDisabled,
  planUsageIncrement,
  scheduleUsageRollup,
  utcDayKey,
  writeUsagePlan
} from "@/lib/usage-rollup";

const NOW = new Date("2026-12-20T15:00:00.000Z");

function visit(overrides: Partial<PreviousProfileVisit> = {}): PreviousProfileVisit {
  return {
    createdAt: new Date("2026-12-10T08:00:00.000Z"),
    lastSeenAt: new Date("2026-12-19T22:00:00.000Z"),
    source: "web",
    lastSeenBySurface: { web: new Date("2026-12-19T22:00:00.000Z") },
    ...overrides
  };
}

describe("utcDayKey and ageBucket", () => {
  it("buckets by UTC day, not local time", () => {
    expect(utcDayKey(new Date("2026-12-20T00:00:00.000Z"))).toBe("2026-12-20");
    expect(utcDayKey(new Date("2026-12-19T23:59:59.999Z"))).toBe("2026-12-19");
  });

  it("counts whole UTC days since joining and caps at 31+", () => {
    const joined = new Date("2026-11-01T23:59:00.000Z");
    expect(ageBucket(joined, new Date("2026-11-01T23:59:30.000Z"))).toBe("0");
    expect(ageBucket(joined, new Date("2026-11-02T00:00:01.000Z"))).toBe("1");
    expect(ageBucket(joined, new Date("2026-12-01T12:00:00.000Z"))).toBe("30");
    expect(ageBucket(joined, new Date("2026-12-02T12:00:00.000Z"))).toBe("31+");
    expect(ageBucket(joined, new Date("2027-06-01T12:00:00.000Z"))).toBe("31+");
  });

  it("never yields a negative age when clocks disagree", () => {
    expect(ageBucket(new Date("2026-12-21T01:00:00.000Z"), NOW)).toBe("0");
  });
});

describe("planUsageIncrement", () => {
  it("counts a brand-new player as an open and a day-0 active player on their surface", () => {
    expect(planUsageIncrement(null, NOW, "discord-activity")).toEqual({
      day: "2026-12-20",
      inc: {
        "opens.activity": 1,
        "active.all": 1,
        "active.activity": 1,
        "activeByAge.0": 1
      }
    });
  });

  it("counts the first open of a new UTC day as active, bucketed by age", () => {
    expect(planUsageIncrement(visit(), NOW, "web").inc).toEqual({
      "opens.web": 1,
      "active.all": 1,
      "active.web": 1,
      "activeByAge.10": 1
    });
  });

  it("counts only the open when the player already opened the game today", () => {
    const sameDay = visit({
      lastSeenAt: new Date("2026-12-20T00:00:00.000Z"),
      lastSeenBySurface: { web: new Date("2026-12-20T00:00:00.000Z") }
    });

    expect(planUsageIncrement(sameDay, NOW, "web").inc).toEqual({ "opens.web": 1 });
  });

  it("counts a second surface once on the same day without counting the player twice", () => {
    const webEarlierToday = visit({
      lastSeenAt: new Date("2026-12-20T09:00:00.000Z"),
      lastSeenBySurface: { web: new Date("2026-12-20T09:00:00.000Z") }
    });
    expect(planUsageIncrement(webEarlierToday, NOW, "discord-activity").inc).toEqual({
      "opens.activity": 1,
      "active.activity": 1
    });

    const bothToday = visit({
      lastSeenAt: new Date("2026-12-20T10:00:00.000Z"),
      source: "discord-activity",
      lastSeenBySurface: {
        web: new Date("2026-12-20T09:00:00.000Z"),
        "discord-activity": new Date("2026-12-20T10:00:00.000Z")
      }
    });
    expect(planUsageIncrement(bothToday, NOW, "discord-activity").inc).toEqual({
      "opens.activity": 1
    });
  });

  it("treats a load just after UTC midnight as a new day", () => {
    const lateLastNight = visit({
      lastSeenAt: new Date("2026-12-19T23:59:59.999Z"),
      lastSeenBySurface: { web: new Date("2026-12-19T23:59:59.999Z") }
    });
    const plan = planUsageIncrement(lateLastNight, new Date("2026-12-20T00:00:00.000Z"), "web");

    expect(plan.day).toBe("2026-12-20");
    expect(plan.inc["active.all"]).toBe(1);
    expect(plan.inc["active.web"]).toBe(1);
  });

  it("falls back to the last load's surface for profiles saved before per-surface tracking", () => {
    const legacySameDay = visit({
      lastSeenAt: new Date("2026-12-20T08:00:00.000Z"),
      source: "discord-activity",
      lastSeenBySurface: undefined
    });

    expect(planUsageIncrement(legacySameDay, NOW, "discord-activity").inc).toEqual({
      "opens.activity": 1
    });
    expect(planUsageIncrement(legacySameDay, NOW, "web").inc).toEqual({
      "opens.web": 1,
      "active.web": 1
    });
  });

  it("adds no open when the caller is not an app load", () => {
    expect(planUsageIncrement(visit(), NOW, "web", { open: false }).inc).toEqual({
      "active.all": 1,
      "active.web": 1,
      "activeByAge.10": 1
    });
  });

  it("only ever produces numeric counters under allowlisted keys", () => {
    const sources = ["web", "discord-activity"] as const;
    const previousVisits: Array<PreviousProfileVisit | null> = [
      null,
      visit(),
      visit({ lastSeenAt: NOW, lastSeenBySurface: { web: NOW } }),
      visit({ createdAt: new Date("2020-01-01T00:00:00.000Z") }),
      visit({ lastSeenBySurface: undefined, source: "discord-activity" })
    ];

    for (const previous of previousVisits) {
      for (const source of sources) {
        for (const open of [true, false]) {
          const plan = planUsageIncrement(previous, NOW, source, { open });

          expect(plan.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          for (const [key, value] of Object.entries(plan.inc)) {
            expect(USAGE_COUNTER_KEYS.has(key)).toBe(true);
            expect(value).toBe(1);
          }
          expect(isSafeUsageIncrement(plan.inc)).toBe(true);
          // Nothing about the player (IDs, names, surfaces as values) can leak in.
          expect(JSON.stringify(plan)).not.toMatch(/player|discord-activity|Fuse Pilot/);
        }
      }
    }
  });

  it("keeps the allowlist to opens, active and age buckets only", () => {
    expect([...USAGE_COUNTER_KEYS].every((key) =>
      /^(opens\.(web|activity)|active\.(all|web|activity)|activeByAge\.(\d|[12]\d|30|31\+))$/.test(key)
    )).toBe(true);
    expect(USAGE_COUNTER_KEYS.size).toBe(2 + 3 + 32);
  });
});

describe("isSafeUsageIncrement", () => {
  it("rejects unknown keys and non-numeric or non-positive values", () => {
    expect(isSafeUsageIncrement({ "opens.web": 1 })).toBe(true);
    expect(isSafeUsageIncrement({ "players.123456789012345678": 1 })).toBe(false);
    expect(isSafeUsageIncrement({ "opens.web": "1" as never })).toBe(false);
    expect(isSafeUsageIncrement({ "opens.web": 0 })).toBe(false);
    expect(isSafeUsageIncrement({ "opens.web": 0.5 })).toBe(false);
  });
});

describe("writeUsagePlan", () => {
  it("upserts one counters-only document per UTC day", async () => {
    const updateOne = vi.fn().mockResolvedValue({});
    const collection = vi.fn(() => ({ updateOne }));

    await writeUsagePlan(
      { collection } as never,
      planUsageIncrement(null, NOW, "web"),
      NOW
    );

    expect(collection).toHaveBeenCalledWith(USAGE_DAILY_COLLECTION);
    expect(updateOne).toHaveBeenCalledWith(
      { _id: "2026-12-20" },
      {
        $inc: { "opens.web": 1, "active.all": 1, "active.web": 1, "activeByAge.0": 1 },
        $set: { updatedAt: NOW },
        $setOnInsert: { day: new Date("2026-12-20T00:00:00.000Z") }
      },
      { upsert: true, maxTimeMS: 2_000 }
    );
  });

  it("skips empty plans and refuses counters outside the allowlist", async () => {
    const updateOne = vi.fn();
    const db = { collection: () => ({ updateOne }) } as never;

    await writeUsagePlan(db, { day: "2026-12-20", inc: {} }, NOW);
    await expect(
      writeUsagePlan(db, { day: "2026-12-20", inc: { "who.123": 1 } }, NOW)
    ).rejects.toThrow();
    expect(updateOne).not.toHaveBeenCalled();
  });
});

describe("scheduleUsageRollup", () => {
  const originalFlag = process.env.USAGE_ROLLUP_DISABLED;

  beforeEach(() => {
    resetAfterResponseWarnings();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalFlag === undefined) delete process.env.USAGE_ROLLUP_DISABLED;
    else process.env.USAGE_ROLLUP_DISABLED = originalFlag;
  });

  it("writes the plan outside a request scope", async () => {
    const updateOne = vi.fn().mockResolvedValue({});

    await scheduleUsageRollup({ collection: () => ({ updateOne }) } as never, null, NOW, "web");

    expect(updateOne).toHaveBeenCalledOnce();
  });

  it("swallows write failures and reports a sanitized warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const updateOne = vi.fn().mockRejectedValue(new Error("mongodb://secret@host timed out"));

    await expect(
      scheduleUsageRollup({ collection: () => ({ updateOne }) } as never, visit(), NOW, "web")
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledOnce();
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(JSON.parse(logged)).toMatchObject({ level: "warn", event: "usage.rollup.failed" });
    expect(logged).not.toContain("secret");
  });

  it("does nothing when the kill switch is set", async () => {
    process.env.USAGE_ROLLUP_DISABLED = "true";
    const collection = vi.fn();

    await scheduleUsageRollup({ collection } as never, null, NOW, "web");

    expect(collection).not.toHaveBeenCalled();
  });

  it("only treats an explicit true as disabled", () => {
    expect(isUsageRollupDisabled({ USAGE_ROLLUP_DISABLED: "true" } as never)).toBe(true);
    expect(isUsageRollupDisabled({ USAGE_ROLLUP_DISABLED: " TRUE " } as never)).toBe(true);
    expect(isUsageRollupDisabled({ USAGE_ROLLUP_DISABLED: "1" } as never)).toBe(false);
    expect(isUsageRollupDisabled({} as never)).toBe(false);
  });
});

describe("account deletion and usage data", () => {
  it("removes whole profile and match documents, and never touches the aggregate rollup", async () => {
    const calls: Array<{ collection: string; method: string }> = [];
    const db = {
      collection: (collection: string) => ({
        deleteMany: vi.fn(async () => {
          calls.push({ collection, method: "deleteMany" });
          return { deletedCount: 0 };
        }),
        updateMany: vi.fn(async () => {
          calls.push({ collection, method: "updateMany" });
          return { modifiedCount: 0 };
        })
      })
    };

    await deletePlayerData(db as never, {
      id: "stable-player",
      displayName: "Fuse Pilot",
      source: "web"
    });

    // Whole-document deletes take `lastSeenBySurface` (profile) and `source` (matches) with them.
    expect(calls).toContainEqual({ collection: "player_profiles", method: "deleteMany" });
    expect(calls).toContainEqual({ collection: "matches", method: "deleteMany" });
    expect(calls.every(({ method }) => method === "deleteMany")).toBe(true);
    // The rollup holds no per-person data, so there is nothing of the player to delete there.
    expect(calls.map(({ collection }) => collection)).not.toContain(USAGE_DAILY_COLLECTION);
  });
});
