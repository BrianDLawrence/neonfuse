import { CAPACITY_REVIEW_PERCENT, capacityPercent } from "@/lib/ops-health";

// The capacity gauge is a fuse burning toward a bomb. These are its fixed
// coordinates in a 400 × 56 viewBox; the SVG scales with its container.
export const FUSE_VIEWBOX = { width: 400, height: 56 } as const;
export const FUSE_START_X = 10;
export const FUSE_END_X = 348;
export const FUSE_Y = 30;
export const BOMB_CENTER_X = 372;
export const BOMB_RADIUS = 18;

export type FuseGeometry = {
  percent: number;
  /** Where the lit part of the cord ends and the spark sits. */
  sparkX: number;
  /** The tick for the review line (70 %). */
  reviewX: number;
};

function xAt(percent: number): number {
  return FUSE_START_X + ((FUSE_END_X - FUSE_START_X) * percent) / 100;
}

export function fuseGeometry(used: number, max: number): FuseGeometry {
  const percent = capacityPercent(used, max);

  return {
    percent,
    sparkX: Math.round(xAt(percent) * 10) / 10,
    reviewX: Math.round(xAt(CAPACITY_REVIEW_PERCENT) * 10) / 10
  };
}
