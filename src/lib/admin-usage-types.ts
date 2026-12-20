// Client-safe shapes for the owner-only usage screen. The server fills these in
// (admin-usage.ts, admin-usage-queries.ts); the React usage panel reads them.
// Everything here is a count or a UTC day key: no IDs, names or error text.

export const USAGE_RANGES = ["7d", "30d", "90d"] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

export const DEFAULT_USAGE_RANGE: UsageRange = "30d";

export const USAGE_RANGE_DAYS: Record<UsageRange, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90
};

/** Every kind of finished round the screen counts, in display order. */
export const ROUND_MODES = [
  "campaign",
  "player-vs-bot",
  "bot-skirmish",
  "daily",
  "duel",
  "party"
] as const;
export type RoundMode = (typeof ROUND_MODES)[number];

export const ROUND_MODE_LABELS: Record<RoundMode, string> = {
  campaign: "Campaign",
  "player-vs-bot": "Versus bots",
  "bot-skirmish": "Bot skirmish",
  daily: "Daily Fuse",
  duel: "Discord duel",
  party: "Party Brawl"
};

/** Day-N return columns of the retention table. */
export const RETENTION_OFFSETS = [1, 7, 14, 30] as const;

export type RetentionCell =
  | {
      state: "value";
      returned: number;
      cohort: number;
      /** 0–1, clamped. */
      rate: number;
      /** The return day is today, so the count can still grow. */
      provisional: boolean;
    }
  /** The return day has not started yet. */
  | { state: "pending" }
  /** The return day is before the daily counters began. */
  | { state: "not-recorded" };

export type RetentionRow = {
  /** The UTC day the cohort's profiles were created. */
  day: string;
  cohort: number;
  /** One cell per RETENTION_OFFSETS entry. */
  cells: RetentionCell[];
};

export type RetentionSummaryCell = {
  /** Summed over cohorts whose return day is complete; provisional cells are left out. */
  returned: number;
  cohort: number;
  rate: number | null;
  cohorts: number;
};

export type RetentionTable = {
  offsets: number[];
  /** Newest cohort first; days with no new players are left out. */
  rows: RetentionRow[];
  summary: RetentionSummaryCell[];
};

export type PlayerTotals = {
  total: number;
  active24h: number;
  active7d: number;
  active30d: number;
};

/** Daily counters from usage_daily; `null` on days before counting began. */
export type ActivitySeries = {
  opensWeb: Array<number | null>;
  opensActivity: Array<number | null>;
  activeAll: Array<number | null>;
  activeWeb: Array<number | null>;
  activeActivity: Array<number | null>;
};

export type RoundsSection = {
  /** Finished rounds per day for each mode, aligned with `days`. */
  perDay: Record<RoundMode, number[]>;
  totals: Record<RoundMode, number>;
  /** Party Brawl series finished in the range; null when it could not be read. */
  partySeries: number | null;
};

export type DailyFuseRow = {
  dateKey: string;
  rounds: number;
  players: number;
  wins: number;
};

export type CampaignStageRow = {
  stageId: string;
  /** Players who finished at least one round of the stage in the range. */
  tried: number;
  /** Of those, players who won it at least once. */
  cleared: number;
};

/**
 * Each section is null when its query failed or timed out; the others still
 * arrive, and the screen says which part is unavailable.
 */
export type AdminUsagePayload = {
  ok: true;
  generatedAt: string;
  range: UsageRange;
  /** UTC day keys, oldest first; the last one is today and still partial. */
  days: string[];
  /** First UTC day with a usage_daily document; null when there is none yet. */
  rollupStartedOn: string | null;
  players: PlayerTotals | null;
  newPlayers: number[] | null;
  activity: ActivitySeries | null;
  rounds: RoundsSection | null;
  roundPlayers: number[] | null;
  dailyFuse: DailyFuseRow[] | null;
  campaign: CampaignStageRow[] | null;
  retention: RetentionTable | null;
};
