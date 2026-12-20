import { useId } from "react";
import { capacityLevel, type CapacityLevel } from "@/lib/ops-health";
import {
  BOMB_CENTER_X,
  BOMB_RADIUS,
  FUSE_END_X,
  FUSE_START_X,
  FUSE_VIEWBOX,
  FUSE_Y,
  fuseGeometry
} from "@/components/admin/fuse-geometry";

const LEVEL_WORD: Record<CapacityLevel, string> = {
  ok: "OK",
  review: "Review",
  critical: "Critical"
};

/**
 * A capacity ceiling drawn as a burning fuse: the lit cord is what is in use, the
 * spark is the current value, the tick is the 70 % review line, and the bomb is
 * the ceiling. The numbers and level word always sit beside it in text, and the
 * meter role carries the same reading for screen readers.
 */
export function CapacityFuse({
  label,
  unit,
  used,
  max,
  formatValue = (value) => value.toLocaleString("en-US")
}: Readonly<{
  label: string;
  /** Plural noun for the spoken reading, e.g. "connections". */
  unit: string;
  used: number;
  max: number;
  formatValue?: (value: number) => string;
}>) {
  const labelId = useId();
  const level = capacityLevel(used, max);
  const { percent, sparkX, reviewX } = fuseGeometry(used, max);

  return (
    <div
      aria-labelledby={labelId}
      aria-valuemax={max}
      aria-valuemin={0}
      aria-valuenow={Math.min(used, max)}
      aria-valuetext={`${formatValue(used)} of ${formatValue(max)} ${unit}, ${percent} percent, ${LEVEL_WORD[level].toLowerCase()}`}
      className="ops-fuse"
      data-level={level}
      role="meter"
    >
      <div className="ops-fuse-reading">
        <span className="ops-fuse-label" id={labelId}>
          {label}
        </span>
        <span className="ops-fuse-value">
          <strong>{formatValue(used)}</strong> / {formatValue(max)}
        </span>
        <span className="ops-fuse-level">{LEVEL_WORD[level]}</span>
      </div>
      <svg
        aria-hidden="true"
        className="ops-fuse-art"
        focusable="false"
        viewBox={`0 0 ${FUSE_VIEWBOX.width} ${FUSE_VIEWBOX.height}`}
      >
        <line className="ops-fuse-cord" x1={FUSE_START_X} x2={FUSE_END_X} y1={FUSE_Y} y2={FUSE_Y} />
        <line className="ops-fuse-cord-braid" x1={FUSE_START_X} x2={FUSE_END_X} y1={FUSE_Y} y2={FUSE_Y} />
        {percent > 0 ? (
          <line className="ops-fuse-lit" x1={FUSE_START_X} x2={sparkX} y1={FUSE_Y} y2={FUSE_Y} />
        ) : null}
        <line className="ops-fuse-review" x1={reviewX} x2={reviewX} y1={FUSE_Y - 12} y2={FUSE_Y + 12} />
        <text className="ops-fuse-review-label" textAnchor="middle" x={reviewX} y={FUSE_Y - 16}>
          70%
        </text>
        <g className="ops-fuse-bomb">
          <rect height={7} rx={1.5} width={10} x={BOMB_CENTER_X - 5} y={FUSE_Y - BOMB_RADIUS - 5} />
          <circle cx={BOMB_CENTER_X} cy={FUSE_Y + 2} r={BOMB_RADIUS} />
        </g>
        <g className="ops-fuse-spark" transform={`translate(${sparkX} ${FUSE_Y})`}>
          <circle className="ops-fuse-spark-glow" r={9} />
          <path className="ops-fuse-spark-star" d="M0 -8 L2 -2 L8 0 L2 2 L0 8 L-2 2 L-8 0 L-2 -2 Z" />
        </g>
      </svg>
    </div>
  );
}
