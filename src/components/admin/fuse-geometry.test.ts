import { describe, expect, it } from "vitest";
import { FUSE_END_X, FUSE_START_X, fuseGeometry } from "./fuse-geometry";

describe("fuseGeometry", () => {
  it("puts the spark at the share in use, along the cord", () => {
    expect(fuseGeometry(0, 200).sparkX).toBe(FUSE_START_X);
    expect(fuseGeometry(200, 200).sparkX).toBe(FUSE_END_X);
    expect(fuseGeometry(100, 200)).toMatchObject({ percent: 50, sparkX: 179 });
  });

  it("never draws past the bomb", () => {
    expect(fuseGeometry(500, 200)).toMatchObject({ percent: 100, sparkX: FUSE_END_X });
  });

  it("marks the 70 % review line", () => {
    expect(fuseGeometry(0, 200).reviewX).toBeCloseTo(FUSE_START_X + (FUSE_END_X - FUSE_START_X) * 0.7, 1);
  });
});
