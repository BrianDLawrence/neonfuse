// Pure wording for the usage panel: dates, counts, percents, retention cells,
// failure messages and the spoken summary of each chart.

import type { RetentionCell, RetentionSummaryCell } from "@/lib/admin-usage-types";

const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "20 Dec" for a `YYYY-MM-DD` UTC day key. */
export function formatDay(dayKey: string): string {
  return DAY_FORMAT.format(new Date(`${dayKey}T00:00:00.000Z`));
}

export function formatCount(value: number | null): string {
  return value === null ? "Not counted" : value.toLocaleString("en-US");
}

/** Whole percent; a small non-zero rate reads "<1%" rather than "0%". */
export function formatPercent(rate: number): string {
  if (rate > 0 && rate < 0.005) return "<1%";
  return `${Math.round(rate * 100)}%`;
}

export type RetentionCellView = {
  /** The main text: a percent, or what is missing. */
  main: string;
  /** Second line: "3 of 12", "so far", or empty. */
  detail: string;
  tone: "value" | "provisional" | "muted";
};

export function retentionCellView(cell: RetentionCell): RetentionCellView {
  if (cell.state === "pending") return { main: "Not yet", detail: "", tone: "muted" };
  if (cell.state === "not-recorded") return { main: "Not counted", detail: "", tone: "muted" };

  const detail = `${cell.returned.toLocaleString("en-US")} of ${cell.cohort.toLocaleString("en-US")}`;
  return cell.provisional
    ? { main: formatPercent(cell.rate), detail: `${detail} so far`, tone: "provisional" }
    : { main: formatPercent(cell.rate), detail, tone: "value" };
}

export function retentionSummaryView(cell: RetentionSummaryCell): RetentionCellView {
  if (cell.rate === null) return { main: "Not yet", detail: "", tone: "muted" };

  return {
    main: formatPercent(cell.rate),
    detail: `${cell.returned.toLocaleString("en-US")} of ${cell.cohort.toLocaleString("en-US")}`,
    tone: "value"
  };
}

/** What the panel says when /api/admin/usage does not answer with data. */
export function usageFailureMessage(status: number): string {
  if (status === 404) {
    return "Your session ended. Sign in again on the title screen, then reload this page.";
  }

  if (status === 429) {
    return "Too many refreshes. Wait a minute, then refresh.";
  }

  if (status === 503) {
    return "The database is not reachable from this deployment, so there is no usage to show.";
  }

  return "Usage could not be read. Refresh to try again.";
}

/**
 * The spoken summary of one series, for the chart's accessible name:
 * total, busiest day and today's count so far, or that nothing was counted.
 */
export function seriesSummary(label: string, days: readonly string[], values: ReadonlyArray<number | null>): string {
  const counted = values.flatMap((value, index) => (value === null ? [] : [{ value, index }]));

  if (counted.length === 0) {
    return `${label}: not counted in this range.`;
  }

  const total = counted.reduce((sum, item) => sum + item.value, 0);
  const peak = counted.reduce((best, item) => (item.value > best.value ? item : best));
  const today = values[values.length - 1];
  const from = counted.length < values.length ? ` Counted from ${formatDay(days[counted[0].index])}.` : "";

  return (
    `${label}: ${total.toLocaleString("en-US")} in total, ` +
    `most on ${formatDay(days[peak.index])} with ${peak.value.toLocaleString("en-US")}` +
    (today === null ? "." : `, ${today.toLocaleString("en-US")} today so far.`) +
    from
  );
}
