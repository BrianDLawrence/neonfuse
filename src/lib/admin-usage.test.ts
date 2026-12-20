import { describe, expect, it } from "vitest";
import {
  addDays,
  alignCounts,
  buildActivitySeries,
  buildRoundsSection,
  computeRetention,
  duelResultMode,
  parseUsageDaily,
  rangeBounds,
  rangeDays,
  type UsageDailyCounters
} from "@/lib/admin-usage";

function usage(day: string, activeByAge: Record<string, number> = {}, extra: Partial<UsageDailyCounters> = {}) {
  return {
    day,
    opens: { web: 0, activity: 0 },
    active: { all: 0, web: 0, activity: 0 },
    activeByAge,
    ...extra
  } satisfies UsageDailyCounters;
}

function usageMap(...docs: UsageDailyCounters[]) {
  return new Map(docs.map((doc) => [doc.day, doc]));
}

describe("UTC day ranges", () => {
  it("ends the range on today's UTC day", () => {
    expect(rangeDays("7d", new Date("2026-12-20T13:00:00Z"))).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20"
    ]);
  });

  it("switches day exactly at UTC midnight", () => {
    expect(rangeDays("7d", new Date("2026-12-20T23:59:59.999Z")).at(-1)).toBe("2026-12-20");
    expect(rangeDays("7d", new Date("2026-12-21T00:00:00.000Z")).at(-1)).toBe("2026-12-21");
  });

  it("has one key per day for every preset, across a month and a year", () => {
    const days = rangeDays("90d", new Date("2027-01-05T08:00:00Z"));

    expect(days).toHaveLength(90);
    expect(new Set(days).size).toBe(90);
    expect(days[0]).toBe("2026-10-08");
    expect(rangeDays("30d", new Date("2027-01-05T08:00:00Z"))).toHaveLength(30);
  });

  it("bounds the range from the first midnight to the midnight after today", () => {
    const { start, end } = rangeBounds(rangeDays("7d", new Date("2026-12-20T13:00:00Z")));

    expect(start.toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-21T00:00:00.000Z");
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
});

describe("alignCounts", () => {
  it("zero-fills missing days, sums repeats and drops days outside the range", () => {
    expect(
      alignCounts(
        ["2026-12-18", "2026-12-19", "2026-12-20"],
        [
          { day: "2026-12-20", count: 2 },
          { day: "2026-12-20", count: 1 },
          { day: "2026-12-18", count: 4 },
          { day: "2026-12-01", count: 9 }
        ]
      )
    ).toEqual([4, 0, 3]);
  });
});

describe("parseUsageDaily", () => {
  it("reads missing counters as zero", () => {
    expect(parseUsageDaily({ _id: "2026-12-20", opens: { web: 3 } })).toEqual({
      day: "2026-12-20",
      opens: { web: 3, activity: 0 },
      active: { all: 0, web: 0, activity: 0 },
      activeByAge: {}
    });
  });

  it("treats malformed counters as zero and keeps only counters", () => {
    const parsed = parseUsageDaily({
      _id: "2026-12-20",
      day: new Date("2026-12-20T00:00:00Z"),
      updatedAt: new Date(),
      opens: { web: -2, activity: 1.5 },
      active: "lots",
      activeByAge: { "0": 4, "1": "two" },
      playerId: "should-never-appear"
    });

    expect(parsed).toEqual({
      day: "2026-12-20",
      opens: { web: 0, activity: 0 },
      active: { all: 0, web: 0, activity: 0 },
      activeByAge: { "0": 4, "1": 0 }
    });
  });

  it("skips a document without a day key", () => {
    expect(parseUsageDaily({ _id: "yesterday" })).toBeNull();
    expect(parseUsageDaily(null)).toBeNull();
  });
});

describe("buildActivitySeries", () => {
  const days = ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"];

  it("is null before counting began and zero after it on quiet days", () => {
    const series = buildActivitySeries(
      days,
      usageMap(usage("2026-12-19", {}, { opens: { web: 5, activity: 2 }, active: { all: 4, web: 3, activity: 1 } })),
      "2026-12-19"
    );

    expect(series.opensWeb).toEqual([null, 5, 0, 0]);
    expect(series.opensActivity).toEqual([null, 2, 0, 0]);
    expect(series.activeAll).toEqual([null, 4, 0, 0]);
    expect(series.activeWeb).toEqual([null, 3, 0, 0]);
    expect(series.activeActivity).toEqual([null, 1, 0, 0]);
  });

  it("is all null when nothing has been counted yet", () => {
    const series = buildActivitySeries(days, new Map(), null);

    expect(series.activeAll).toEqual([null, null, null, null]);
  });

  it("has no nulls once counting began before the range", () => {
    expect(buildActivitySeries(days, new Map(), "2026-11-01").opensWeb).toEqual([0, 0, 0, 0]);
  });
});

describe("buildRoundsSection", () => {
  it("places each mode on the range, totals it and drops unknown modes", () => {
    const section = buildRoundsSection(
      ["2026-12-19", "2026-12-20"],
      [
        { day: "2026-12-19", mode: "campaign", count: 3 },
        { day: "2026-12-20", mode: "campaign", count: 1 },
        { day: "2026-12-20", mode: duelResultMode(undefined), count: 2 },
        { day: "2026-12-20", mode: duelResultMode("party"), count: 4 },
        { day: "2026-12-20", mode: "speedrun", count: 7 }
      ],
      1
    );

    expect(section.perDay.campaign).toEqual([3, 1]);
    expect(section.perDay.duel).toEqual([0, 2]);
    expect(section.perDay.party).toEqual([0, 4]);
    expect(section.perDay.daily).toEqual([0, 0]);
    expect(section.totals).toEqual({
      campaign: 4,
      "player-vs-bot": 0,
      "bot-skirmish": 0,
      daily: 0,
      duel: 2,
      party: 4
    });
    expect(section.partySeries).toBe(1);
  });
});

describe("computeRetention", () => {
  const sevenDaysTo = (today: string) => Array.from({ length: 7 }, (_, index) => addDays(today, index - 6));

  it("with no counted days, shows only not-recorded and pending cells", () => {
    const days = sevenDaysTo("2026-12-20");
    const table = computeRetention(days, [0, 0, 0, 0, 2, 3, 1], new Map(), null, [1, 7]);

    expect(table.rows.map((row) => row.day)).toEqual(["2026-12-20", "2026-12-19", "2026-12-18"]);
    expect(table.rows[0].cells).toEqual([{ state: "pending" }, { state: "pending" }]);
    // 12-19's day 1 is today: no counters exist, so it is not recorded.
    expect(table.rows[1].cells[0]).toEqual({ state: "not-recorded" });
    expect(table.summary[0]).toEqual({ returned: 0, cohort: 0, cohorts: 0, rate: null });
  });

  it("on the first counted day, gives the day before a provisional day-1 value", () => {
    const days = sevenDaysTo("2026-12-20");
    const table = computeRetention(
      days,
      [0, 0, 0, 0, 2, 4, 3],
      usageMap(usage("2026-12-20", { "0": 3, "1": 1, "2": 1 })),
      "2026-12-20",
      [1, 7]
    );

    expect(table.rows).toEqual([
      { day: "2026-12-20", cohort: 3, cells: [{ state: "pending" }, { state: "pending" }] },
      {
        day: "2026-12-19",
        cohort: 4,
        cells: [
          { state: "value", returned: 1, cohort: 4, rate: 0.25, provisional: true },
          { state: "pending" }
        ]
      },
      {
        day: "2026-12-18",
        cohort: 2,
        cells: [{ state: "not-recorded" }, { state: "pending" }]
      }
    ]);
    // Provisional values stay out of the summary.
    expect(table.summary[0]).toEqual({ returned: 0, cohort: 0, cohorts: 0, rate: null });
  });

  it("after three counted days, final day-1 values add up in the summary", () => {
    const days = sevenDaysTo("2026-12-22");
    const table = computeRetention(
      days,
      [0, 0, 0, 4, 6, 5, 2],
      usageMap(
        usage("2026-12-20", { "1": 1 }),
        usage("2026-12-21", { "1": 3 }),
        usage("2026-12-22", { "1": 2 })
      ),
      "2026-12-20",
      [1]
    );

    const byDay = Object.fromEntries(table.rows.map((row) => [row.day, row.cells[0]]));

    expect(byDay["2026-12-19"]).toEqual({ state: "value", returned: 1, cohort: 4, rate: 0.25, provisional: false });
    expect(byDay["2026-12-20"]).toEqual({ state: "value", returned: 3, cohort: 6, rate: 0.5, provisional: false });
    expect(byDay["2026-12-21"]).toMatchObject({ state: "value", returned: 2, provisional: true });
    expect(byDay["2026-12-22"]).toEqual({ state: "pending" });
    expect(table.summary[0]).toEqual({ returned: 4, cohort: 10, cohorts: 2, rate: 0.4 });
  });

  it("counts a quiet return day after counting began as zero, not missing", () => {
    const days = ["2026-12-20", "2026-12-21", "2026-12-22"];
    const table = computeRetention(days, [5, 0, 0], new Map(), "2026-12-20", [1]);

    expect(table.rows[0].cells[0]).toEqual({ state: "value", returned: 0, cohort: 5, rate: 0, provisional: false });
  });

  it("clamps a rate above 100 percent", () => {
    const days = ["2026-12-20", "2026-12-21", "2026-12-22"];
    const table = computeRetention(days, [2, 0, 0], usageMap(usage("2026-12-21", { "1": 3 })), "2026-12-20", [1]);

    expect(table.rows[0].cells[0]).toMatchObject({ rate: 1, returned: 3, cohort: 2 });
    expect(table.summary[0].rate).toBe(1);
  });

  it("uses the default day 1, 7, 14 and 30 columns", () => {
    const table = computeRetention(["2026-12-20"], [1], new Map(), null);

    expect(table.offsets).toEqual([1, 7, 14, 30]);
    expect(table.rows[0].cells).toHaveLength(4);
  });
});
