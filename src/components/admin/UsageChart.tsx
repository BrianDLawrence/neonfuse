"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  dayBand,
  indexAt,
  labelIndices,
  linePath,
  niceScale,
  plotBottom,
  spreadLabels,
  yFor,
  type ChartFrame
} from "@/components/admin/chart-scale";
import { formatCount, formatDay, seriesSummary } from "@/components/admin/usage-view";

export type ChartTone = "bar" | "text" | "muted" | "cyan" | "amber";

export type ChartSeries = {
  id: string;
  label: string;
  kind: "bar" | "line";
  tone: ChartTone;
  dashed?: boolean;
  values: Array<number | null>;
};

type UsageChartProps = {
  title: string;
  days: string[];
  /** At most one bar series; any number of lines, all in the same unit. */
  series: ChartSeries[];
  /** First day of the daily counters, marked on the chart when it falls inside the range. */
  countingFrom?: string | null;
};

const HEIGHT = 210;
const NARROW = 520;

function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => setWidth(Math.max(240, Math.round(element.clientWidth)));
    update();

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}

function lastCounted(values: ReadonlyArray<number | null>): number | null {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (values[index] !== null) return index;
  }
  return null;
}

/**
 * A daily count chart drawn as plain SVG at the container's real pixel width, so
 * text stays legible on a phone. One count axis only. Every chart has a spoken
 * summary, a day readout that follows the pointer or the arrow keys, and the
 * full numbers in a data table.
 */
export function UsageChart({ title, days, series, countingFrom = null }: Readonly<UsageChartProps>) {
  const [plotRef, width] = useWidth<HTMLDivElement>(640);
  const [focus, setFocus] = useState<number | null>(null);
  const narrow = width < NARROW;
  const lines = series.filter((item) => item.kind === "line");
  const bar = series.find((item) => item.kind === "bar");

  const frame: ChartFrame = {
    width,
    height: HEIGHT,
    top: 22,
    right: narrow ? 34 : 112,
    bottom: 24,
    left: 38
  };

  const maxValue = Math.max(0, ...series.flatMap((item) => item.values.map((value) => value ?? 0)));
  const scale = niceScale(maxValue);
  const count = days.length;
  const x = (index: number) => dayBand(index, count, frame).center;
  const y = (value: number) => yFor(value, scale.max, frame);
  const baseline = plotBottom(frame);
  const band = dayBand(0, count, frame).width;
  const barWidth = Math.max(1, Math.min(18, band - 2));
  const labels = labelIndices(count, Math.max(2, Math.floor((width - frame.left - frame.right) / 58)));

  const countingIndex = countingFrom ? days.indexOf(countingFrom) : -1;
  const nothingCounted = lines.length > 0 && lines.every((item) => lastCounted(item.values) === null);

  const ends = lines.map((item) => {
    const index = lastCounted(item.values);
    return index === null ? null : { item, index, value: item.values[index] as number };
  });
  const placedEnds = spreadLabels(
    ends.map((end) => (end ? y(end.value) : baseline)),
    13,
    frame.top,
    baseline
  );

  const shown = focus ?? count - 1;
  const readout =
    `${formatDay(days[shown])}${shown === count - 1 ? " (today, so far)" : ""}: ` +
    series.map((item) => `${item.label} ${formatCount(item.values[shown] ?? null)}`).join(", ");

  const summary = `${title}. ${series.map((item) => seriesSummary(item.label, days, item.values)).join(" ")}`;

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = focus ?? count - 1;
    const next =
      event.key === "ArrowLeft"
        ? current - 1
        : event.key === "ArrowRight"
          ? current + 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? count - 1
              : null;

    if (next === null) return;
    event.preventDefault();
    setFocus(Math.min(count - 1, Math.max(0, next)));
  };

  const followPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    setFocus(indexAt(((event.clientX - rect.left) / rect.width) * width, count, frame));
  };

  return (
    <figure className="ops-chart">
      {series.length > 1 ? (
        <ul aria-label="Legend" className="ops-legend">
          {series.map((item) => (
            <li data-dashed={item.dashed ? "true" : undefined} data-kind={item.kind} data-tone={item.tone} key={item.id}>
              <span aria-hidden="true" className="ops-legend-swatch" />
              {item.label}
            </li>
          ))}
        </ul>
      ) : null}

      <div
        aria-label={`${title}. Use the arrow keys to read each day.`}
        className="ops-chart-plot"
        onBlur={() => setFocus(null)}
        onKeyDown={moveFocus}
        onPointerLeave={() => setFocus(null)}
        onPointerMove={followPointer}
        ref={plotRef}
        role="group"
        tabIndex={0}
      >
        <svg
          aria-label={summary}
          className="ops-chart-svg"
          height={HEIGHT}
          role="img"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          width={width}
        >
          <g className="ops-chart-grid">
            {scale.ticks.map((tick) => (
              <g key={tick}>
                <line x1={frame.left} x2={width - frame.right} y1={y(tick)} y2={y(tick)} />
                <text dy="0.32em" textAnchor="end" x={frame.left - 8} y={y(tick)}>
                  {tick.toLocaleString("en-US")}
                </text>
              </g>
            ))}
          </g>

          <g className="ops-chart-days">
            {labels.map((index) => (
              <text key={days[index]} textAnchor="middle" x={x(index)} y={HEIGHT - 6}>
                {formatDay(days[index])}
              </text>
            ))}
          </g>

          {countingIndex > 0 ? (
            <g className="ops-chart-start">
              <line
                x1={dayBand(countingIndex, count, frame).start}
                x2={dayBand(countingIndex, count, frame).start}
                y1={frame.top - 8}
                y2={baseline}
              />
              <text
                textAnchor={countingIndex > count / 2 ? "end" : "start"}
                x={dayBand(countingIndex, count, frame).start + (countingIndex > count / 2 ? -5 : 5)}
                y={frame.top - 10}
              >
                {`Counting began ${formatDay(days[countingIndex])}`}
              </text>
            </g>
          ) : null}

          {nothingCounted ? (
            <text className="ops-chart-empty" textAnchor="middle" x={(frame.left + width - frame.right) / 2} y={frame.top + 46}>
              Not counted yet
            </text>
          ) : null}

          {bar ? (
            <g className="ops-chart-bars" data-tone={bar.tone}>
              {bar.values.map((value, index) =>
                value === null || value <= 0 ? null : (
                  <rect
                    data-partial={index === count - 1 ? "true" : undefined}
                    height={Math.max(1, baseline - y(value))}
                    key={days[index]}
                    rx={Math.min(2, barWidth / 2)}
                    width={barWidth}
                    x={x(index) - barWidth / 2}
                    y={y(value)}
                  />
                )
              )}
            </g>
          ) : null}

          {focus !== null ? (
            <line className="ops-chart-cursor" x1={x(focus)} x2={x(focus)} y1={frame.top} y2={baseline} />
          ) : null}

          {lines.map((item) => {
            const path = linePath(item.values, x, y);
            const last = lastCounted(item.values);

            return (
              <g className="ops-chart-line" data-dashed={item.dashed ? "true" : undefined} data-tone={item.tone} key={item.id}>
                <path d={path.d} />
                {path.isolated
                  .filter((index) => index !== last)
                  .map((index) => (
                    <circle cx={x(index)} cy={y(item.values[index] as number)} key={index} r={3} />
                  ))}
                {last !== null ? (
                  <circle
                    cx={x(last)}
                    cy={y(item.values[last] as number)}
                    data-partial={last === count - 1 ? "true" : undefined}
                    r={3.5}
                  />
                ) : null}
                {focus !== null && item.values[focus] !== null ? (
                  <circle className="ops-chart-focus" cx={x(focus)} cy={y(item.values[focus] as number)} r={4.5} />
                ) : null}
              </g>
            );
          })}

          <g className="ops-chart-ends">
            {ends.map((end, position) =>
              end ? (
                <text
                  data-tone={end.item.tone}
                  dy="0.32em"
                  key={end.item.id}
                  x={x(end.index) + 8}
                  y={placedEnds[position]}
                >
                  {narrow ? end.value.toLocaleString("en-US") : `${end.item.label} ${end.value.toLocaleString("en-US")}`}
                </text>
              ) : null
            )}
          </g>
        </svg>
      </div>

      <p aria-live="polite" className="ops-readout">
        {readout}
      </p>

      <details className="ops-details">
        <summary>Numbers by day</summary>
        <div aria-label={`${title}, by day`} className="ops-table-scroll" role="region" tabIndex={0}>
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Day (UTC)</th>
                {series.map((item) => (
                  <th key={item.id} scope="col">
                    {item.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days
                .map((day, index) => ({ day, index }))
                .reverse()
                .map(({ day, index }) => (
                  <tr key={day}>
                    <th scope="row">
                      {formatDay(day)}
                      {index === count - 1 ? " (so far)" : ""}
                    </th>
                    {series.map((item) => (
                      <td key={item.id}>{formatCount(item.values[index] ?? null)}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
