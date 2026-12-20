import { describe, expect, it } from "vitest";
import {
  dayBand,
  indexAt,
  labelIndices,
  linePath,
  niceScale,
  spreadLabels,
  yFor,
  type ChartFrame
} from "./chart-scale";

const FRAME: ChartFrame = { width: 440, height: 220, top: 20, right: 40, bottom: 20, left: 0 };

describe("niceScale", () => {
  it.each([
    [0, 1, [0, 1]],
    [1, 1, [0, 1]],
    [3, 3, [0, 1, 2, 3]],
    [7, 8, [0, 2, 4, 6, 8]],
    [41, 60, [0, 20, 40, 60]],
    [180, 200, [0, 50, 100, 150, 200]],
    [1234, 1500, [0, 500, 1000, 1500]]
  ])("scales a maximum of %d to %d", (max, top, ticks) => {
    expect(niceScale(max)).toEqual({ max: top, ticks });
  });

  it("treats a missing or negative maximum as zero", () => {
    expect(niceScale(Number.NaN)).toEqual({ max: 1, ticks: [0, 1] });
    expect(niceScale(-5)).toEqual({ max: 1, ticks: [0, 1] });
  });
});

describe("day bands and y", () => {
  it("splits the plot into equal day slots", () => {
    expect(dayBand(0, 4, FRAME)).toEqual({ start: 0, center: 50, width: 100 });
    expect(dayBand(3, 4, FRAME).center).toBe(350);
  });

  it("maps 0 to the baseline and the axis top to the plot top", () => {
    expect(yFor(0, 10, FRAME)).toBe(200);
    expect(yFor(10, 10, FRAME)).toBe(20);
    expect(yFor(-3, 10, FRAME)).toBe(200);
  });

  it("finds the day under a pointer, clamped to the range", () => {
    expect(indexAt(0, 4, FRAME)).toBe(0);
    expect(indexAt(260, 4, FRAME)).toBe(2);
    expect(indexAt(9999, 4, FRAME)).toBe(3);
    expect(indexAt(-50, 4, FRAME)).toBe(0);
  });
});

describe("linePath", () => {
  const x = (index: number) => index * 10;
  const y = (value: number) => 100 - value;

  it("joins consecutive values", () => {
    expect(linePath([1, 2, 3], x, y)).toEqual({ d: "M0 99 L10 98 L20 97", isolated: [] });
  });

  it("breaks at not-counted days instead of dropping to zero", () => {
    expect(linePath([null, null, 5, 6, null, 0], x, y)).toEqual({
      d: "M20 95 L30 94 M50 100",
      isolated: [5]
    });
  });

  it("marks a single counted day as a dot", () => {
    expect(linePath([null, null, 4], x, y)).toEqual({ d: "M20 96", isolated: [2] });
  });

  it("draws nothing when nothing was counted", () => {
    expect(linePath([null, null], x, y)).toEqual({ d: "", isolated: [] });
  });
});

describe("labelIndices", () => {
  it("labels every day when they fit", () => {
    expect(labelIndices(7, 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("thins labels counting back from today", () => {
    expect(labelIndices(30, 6)).toEqual([4, 9, 14, 19, 24, 29]);
    expect(labelIndices(90, 5).at(-1)).toBe(89);
    expect(labelIndices(90, 5).length).toBeLessThanOrEqual(5);
  });

  it("handles an empty range", () => {
    expect(labelIndices(0, 5)).toEqual([]);
  });
});

describe("spreadLabels", () => {
  it("leaves labels that already fit", () => {
    expect(spreadLabels([20, 80], 12, 0, 200)).toEqual([20, 80]);
  });

  it("pushes colliding labels apart and keeps input order", () => {
    expect(spreadLabels([100, 95], 12, 0, 200)).toEqual([107, 95]);
  });

  it("stays inside the plot", () => {
    expect(spreadLabels([198, 199], 12, 0, 200)).toEqual([188, 200]);
  });
});
