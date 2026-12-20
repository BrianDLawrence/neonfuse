import { z } from "zod";
import {
  RETENTION_OFFSETS,
  ROUND_MODES,
  USAGE_RANGE_DAYS,
  type ActivitySeries,
  type RetentionCell,
  type RetentionRow,
  type RetentionSummaryCell,
  type RetentionTable,
  type RoundMode,
  type RoundsSection,
  type UsageRange
} from "@/lib/admin-usage-types";
import { utcDayKey } from "@/lib/usage-rollup";

// Pure aggregation for the owner-only usage screen: UTC day ranges, aligning
// grouped counts to days, telling "not counted yet" apart from zero, and the
// day-N retention table. No Mongo, no clock: callers pass `now`.

const DAY_MS = 86_400_000;

export function dayStart(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00.000Z`);
}

export function addDays(dayKey: string, days: number): string {
  return utcDayKey(new Date(dayStart(dayKey).getTime() + days * DAY_MS));
}

/** The range's UTC day keys, oldest first, ending with today. */
export function rangeDays(range: UsageRange, now: Date): string[] {
  const today = utcDayKey(now);
  const count = USAGE_RANGE_DAYS[range];
  return Array.from({ length: count }, (_, index) => addDays(today, index - (count - 1)));
}

/** `[start, end)` covering every day in the range; `end` is midnight after the last day. */
export function rangeBounds(days: readonly string[]): { start: Date; end: Date } {
  return { start: dayStart(days[0]), end: dayStart(addDays(days[days.length - 1], 1)) };
}

/** Counts grouped by day, placed on the range; days with no group are zero. */
export function alignCounts(
  days: readonly string[],
  rows: ReadonlyArray<{ day: string; count: number }>
): number[] {
  const byDay = new Map<string, number>();

  for (const row of rows) {
    byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.count);
  }

  return days.map((day) => byDay.get(day) ?? 0);
}

// Zod 4: `.catch` also covers a missing value, so absent counters read as 0.
const counter = z.number().int().nonnegative().catch(0);

const usageDailySchema = z.object({
  _id: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  opens: z.object({ web: counter, activity: counter }).catch({ web: 0, activity: 0 }),
  active: z
    .object({ all: counter, web: counter, activity: counter })
    .catch({ all: 0, web: 0, activity: 0 }),
  activeByAge: z.record(z.string(), counter).catch({})
});

export type UsageDailyCounters = {
  day: string;
  opens: { web: number; activity: number };
  active: { all: number; web: number; activity: number };
  activeByAge: Record<string, number>;
};

/**
 * Reads one stored `usage_daily` document into counters. Missing counters are 0
 * (PR B writes only what it increments); anything that is not a whole,
 * non-negative number is treated as 0; a document without a day key is skipped.
 */
export function parseUsageDaily(document: unknown): UsageDailyCounters | null {
  const parsed = usageDailySchema.safeParse(document);

  if (!parsed.success) {
    return null;
  }

  return {
    day: parsed.data._id,
    opens: parsed.data.opens,
    active: parsed.data.active,
    activeByAge: parsed.data.activeByAge
  };
}

/**
 * Daily counters on the range. Days before the first `usage_daily` day are
 * `null` (not counted), later days without a document are a real 0, and with
 * no document at all every day is `null`.
 */
export function buildActivitySeries(
  days: readonly string[],
  usage: ReadonlyMap<string, UsageDailyCounters>,
  rollupStartedOn: string | null
): ActivitySeries {
  const pick = (read: (counters: UsageDailyCounters | undefined) => number) =>
    days.map((day) =>
      rollupStartedOn === null || day < rollupStartedOn ? null : read(usage.get(day))
    );

  return {
    opensWeb: pick((c) => c?.opens.web ?? 0),
    opensActivity: pick((c) => c?.opens.activity ?? 0),
    activeAll: pick((c) => c?.active.all ?? 0),
    activeWeb: pick((c) => c?.active.web ?? 0),
    activeActivity: pick((c) => c?.active.activity ?? 0)
  };
}

export function isRoundMode(mode: string): mode is RoundMode {
  return (ROUND_MODES as readonly string[]).includes(mode);
}

/** Rounds grouped by day and mode, placed on the range. Unknown modes are dropped. */
export function buildRoundsSection(
  days: readonly string[],
  rows: ReadonlyArray<{ day: string; mode: string; count: number }>,
  partySeries: number | null
): RoundsSection {
  const perDay = Object.fromEntries(
    ROUND_MODES.map((mode) => [
      mode,
      alignCounts(
        days,
        rows.filter((row) => row.mode === mode)
      )
    ])
  ) as Record<RoundMode, number[]>;

  const totals = Object.fromEntries(
    ROUND_MODES.map((mode) => [mode, perDay[mode].reduce((sum, value) => sum + value, 0)])
  ) as Record<RoundMode, number>;

  return { perDay, totals, partySeries };
}

/** Stored duel results have no `mode`; Party Brawl rounds say `party`. */
export function duelResultMode(mode: unknown): string {
  return typeof mode === "string" ? mode : "duel";
}

function retentionCell(
  cohortDay: string,
  cohort: number,
  offset: number,
  today: string,
  rollupStartedOn: string | null,
  usage: ReadonlyMap<string, UsageDailyCounters>
): RetentionCell {
  const returnDay = addDays(cohortDay, offset);

  if (returnDay > today) {
    return { state: "pending" };
  }

  if (rollupStartedOn === null || returnDay < rollupStartedOn) {
    return { state: "not-recorded" };
  }

  const returned = usage.get(returnDay)?.activeByAge[String(offset)] ?? 0;

  return {
    state: "value",
    returned,
    cohort,
    // A deleted account leaves the cohort count but not past counters, so a
    // rate can come out above 1; it is shown as 100 % at most.
    rate: Math.min(1, returned / cohort),
    provisional: returnDay === today
  };
}

/**
 * Day-N retention: of the players whose profile was created on day X, the share
 * who opened the game on day X+N. `activeByAge[N]` on day X+N counts exactly
 * those players, so only the return day needs daily counters; cohorts from before
 * counting began still get a value for return days after it.
 */
export function computeRetention(
  days: readonly string[],
  newPlayers: readonly number[],
  usage: ReadonlyMap<string, UsageDailyCounters>,
  rollupStartedOn: string | null,
  offsets: readonly number[] = RETENTION_OFFSETS
): RetentionTable {
  const today = days[days.length - 1];
  const rows: RetentionRow[] = [];

  for (let index = days.length - 1; index >= 0; index -= 1) {
    const cohort = newPlayers[index] ?? 0;

    if (cohort <= 0) continue;

    rows.push({
      day: days[index],
      cohort,
      cells: offsets.map((offset) =>
        retentionCell(days[index], cohort, offset, today, rollupStartedOn, usage)
      )
    });
  }

  const summary: RetentionSummaryCell[] = offsets.map((_, column) => {
    let returned = 0;
    let cohort = 0;
    let cohorts = 0;

    for (const row of rows) {
      const cell = row.cells[column];

      if (cell.state === "value" && !cell.provisional) {
        returned += cell.returned;
        cohort += cell.cohort;
        cohorts += 1;
      }
    }

    return {
      returned,
      cohort,
      cohorts,
      rate: cohort > 0 ? Math.min(1, returned / cohort) : null
    };
  });

  return { offsets: [...offsets], rows, summary };
}
