// Pure geometry for the admin usage charts: nice count axes, day bands, line
// paths that break at "not counted" days, and label placement. No React, no DOM.

export type ChartFrame = {
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
};

/** Whole-number axis from 0 with 1/2/5 × 10ⁿ steps; never shorter than one step. */
export function niceScale(maxValue: number, targetTicks = 4): { max: number; ticks: number[] } {
  const max = Number.isFinite(maxValue) ? Math.max(0, maxValue) : 0;
  const raw = Math.max(1, max / Math.max(1, targetTicks));
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= raw) ?? raw;
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks: number[] = [];

  for (let tick = 0; tick <= top + step / 2; tick += step) {
    ticks.push(Math.round(tick));
  }

  return { max: top, ticks };
}

export function plotWidth(frame: ChartFrame): number {
  return Math.max(1, frame.width - frame.left - frame.right);
}

export function plotBottom(frame: ChartFrame): number {
  return frame.height - frame.bottom;
}

/** The slot one day occupies on the x axis. */
export function dayBand(index: number, count: number, frame: ChartFrame) {
  const width = plotWidth(frame) / Math.max(1, count);
  const start = frame.left + index * width;
  return { start, center: start + width / 2, width };
}

export function yFor(value: number, max: number, frame: ChartFrame): number {
  const height = plotBottom(frame) - frame.top;
  return plotBottom(frame) - (Math.max(0, value) / Math.max(1, max)) * height;
}

/**
 * An SVG path through the non-null values. A null breaks the line rather than
 * dropping it to zero, and a value with no neighbour is listed in `isolated` so
 * it can be drawn as a dot.
 */
export function linePath(
  values: ReadonlyArray<number | null>,
  x: (index: number) => number,
  y: (value: number) => number
): { d: string; isolated: number[] } {
  const parts: string[] = [];
  const isolated: number[] = [];

  values.forEach((value, index) => {
    if (value === null) return;

    const previous = index > 0 ? values[index - 1] : null;
    const next = index < values.length - 1 ? values[index + 1] : null;
    parts.push(`${previous === null ? "M" : "L"}${round(x(index))} ${round(y(value))}`);

    if (previous === null && next === null) isolated.push(index);
  });

  return { d: parts.join(" "), isolated };
}

/** Which day labels fit: always the last (today), then every nth day back from it. */
export function labelIndices(count: number, maxLabels: number): number[] {
  if (count <= 0) return [];

  const step = Math.max(1, Math.ceil(count / Math.max(1, maxLabels)));
  const indices: number[] = [];

  for (let index = count - 1; index >= 0; index -= step) {
    indices.unshift(index);
  }

  return indices;
}

/**
 * Moves end labels apart vertically so none overlap, keeping their order and
 * staying inside `[min, max]`. Input and output are in the same order.
 */
export function spreadLabels(ys: readonly number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  const placed = order.map((item) => item.y);

  for (let i = 0; i < placed.length; i += 1) {
    placed[i] = Math.max(placed[i], min, i > 0 ? placed[i - 1] + gap : min);
  }

  for (let i = placed.length - 1; i >= 0; i -= 1) {
    placed[i] = Math.min(placed[i], i < placed.length - 1 ? placed[i + 1] - gap : max);
  }

  const result = new Array<number>(ys.length);
  order.forEach((item, i) => {
    result[item.index] = placed[i];
  });

  return result;
}

/** The day under a pointer at `x` (in chart units), clamped to the range. */
export function indexAt(x: number, count: number, frame: ChartFrame): number {
  const band = plotWidth(frame) / Math.max(1, count);
  return Math.min(count - 1, Math.max(0, Math.floor((x - frame.left) / band)));
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
