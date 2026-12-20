import { describe, expect, it } from "vitest";
import {
  formatCount,
  formatDay,
  formatPercent,
  retentionCellView,
  retentionSummaryView,
  seriesSummary,
  usageFailureMessage
} from "./usage-view";

describe("formatting", () => {
  it("names UTC days without a weekday or year", () => {
    expect(formatDay("2026-12-20")).toBe("20 Dec");
    expect(formatDay("2027-01-01")).toBe("1 Jan");
  });

  it("says when a count was not taken", () => {
    expect(formatCount(null)).toBe("Not counted");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(12345)).toBe("12,345");
  });

  it("rounds percents and never shows a small rate as zero", () => {
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(0.004)).toBe("<1%");
    expect(formatPercent(0.25)).toBe("25%");
    expect(formatPercent(1)).toBe("100%");
  });
});

describe("retention cells", () => {
  it("shows the counts next to the percent", () => {
    expect(retentionCellView({ state: "value", returned: 3, cohort: 12, rate: 0.25, provisional: false })).toEqual({
      main: "25%",
      detail: "3 of 12",
      tone: "value"
    });
  });

  it("marks today's value as still counting", () => {
    expect(retentionCellView({ state: "value", returned: 1, cohort: 4, rate: 0.25, provisional: true })).toEqual({
      main: "25%",
      detail: "1 of 4 so far",
      tone: "provisional"
    });
  });

  it("says why a cell is empty", () => {
    expect(retentionCellView({ state: "pending" }).main).toBe("Not yet");
    expect(retentionCellView({ state: "not-recorded" }).main).toBe("Not counted");
    expect(retentionSummaryView({ returned: 0, cohort: 0, cohorts: 0, rate: null }).main).toBe("Not yet");
    expect(retentionSummaryView({ returned: 4, cohort: 10, cohorts: 2, rate: 0.4 })).toEqual({
      main: "40%",
      detail: "4 of 10",
      tone: "value"
    });
  });
});

describe("usageFailureMessage", () => {
  it.each([
    [404, /session ended/],
    [429, /Too many refreshes/],
    [503, /database/],
    [500, /could not be read/],
    [0, /could not be read/]
  ])("explains a %d", (status, pattern) => {
    expect(usageFailureMessage(status)).toMatch(pattern);
  });
});

describe("seriesSummary", () => {
  const days = ["2026-12-18", "2026-12-19", "2026-12-20"];

  it("gives the total, the busiest day and today so far", () => {
    expect(seriesSummary("New players", days, [2, 9, 3])).toBe(
      "New players: 14 in total, most on 19 Dec with 9, 3 today so far."
    );
  });

  it("says where counting began", () => {
    expect(seriesSummary("Active players", days, [null, null, 6])).toBe(
      "Active players: 6 in total, most on 20 Dec with 6, 6 today so far. Counted from 20 Dec."
    );
  });

  it("says when nothing was counted", () => {
    expect(seriesSummary("Opens", days, [null, null, null])).toBe("Opens: not counted in this range.");
  });
});
