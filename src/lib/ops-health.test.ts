import { describe, expect, it } from "vitest";
import { capacityLevel, capacityPercent, formatMegabytes, formatUptime } from "./ops-health";

describe("capacityLevel", () => {
  it("is ok below 70 %, review from 70 %, critical from 90 %", () => {
    expect(capacityLevel(69, 100)).toBe("ok");
    expect(capacityLevel(70, 100)).toBe("review");
    expect(capacityLevel(89, 100)).toBe("review");
    expect(capacityLevel(90, 100)).toBe("critical");
    expect(capacityLevel(100, 100)).toBe("critical");
    expect(capacityLevel(120, 100)).toBe("critical");
  });

  it("matches the runbook's ceilings exactly (140 of 200 connections, 70 of 100 rooms)", () => {
    expect(capacityLevel(139, 200)).toBe("ok");
    expect(capacityLevel(140, 200)).toBe("review");
    expect(capacityLevel(180, 200)).toBe("critical");
    expect(capacityLevel(70, 100)).toBe("review");
  });

  it("treats a missing ceiling as critical rather than fine", () => {
    expect(capacityLevel(0, 0)).toBe("critical");
    expect(capacityLevel(Number.NaN, 100)).toBe("critical");
  });
});

describe("capacityPercent", () => {
  it("rounds and clamps for drawing", () => {
    expect(capacityPercent(112, 200)).toBe(56);
    expect(capacityPercent(300, 200)).toBe(100);
    expect(capacityPercent(-1, 200)).toBe(0);
    expect(capacityPercent(5, 0)).toBe(0);
  });
});

describe("formatters", () => {
  it("formats uptime at a glance", () => {
    expect(formatUptime(45)).toBe("45 s");
    expect(formatUptime(125)).toBe("2 m");
    expect(formatUptime(7_500)).toBe("2 h 5 m");
    expect(formatUptime(3 * 86_400 + 4 * 3_600)).toBe("3 d 4 h");
  });

  it("formats megabytes", () => {
    expect(formatMegabytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatMegabytes(2048 * 1024 * 1024)).toBe("2,048 MB");
  });
});
