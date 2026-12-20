import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AFTER_RESPONSE_WARNING_INTERVAL_MS,
  resetAfterResponseWarnings,
  runAfterResponse
} from "@/lib/after-response";

const failure = { event: "usage.rollup.failed", summary: "Daily usage counters were not updated." };

describe("runAfterResponse", () => {
  beforeEach(() => {
    resetAfterResponseWarnings();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("runs the task as a detached promise outside a request scope", async () => {
    const task = vi.fn().mockResolvedValue(undefined);

    await runAfterResponse(task, failure);

    expect(task).toHaveBeenCalledOnce();
  });

  it("never rejects and logs no error text when the task fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(
      runAfterResponse(async () => {
        throw new Error("connection to mongodb+srv://user:pass@cluster failed");
      }, failure)
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledOnce();
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(JSON.parse(logged)).toMatchObject({
      level: "warn",
      service: "web",
      event: "usage.rollup.failed",
      fields: { suppressed: 0 }
    });
    expect(logged).not.toContain("pass");
    expect(logged).not.toContain("mongodb");
  });

  it("throttles repeated failures to one warning per interval and reports the skipped count", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = async () => {
      throw new Error("boom");
    };

    await runAfterResponse(failing, failure);
    await runAfterResponse(failing, failure);
    await runAfterResponse(failing, failure);
    expect(warn).toHaveBeenCalledOnce();

    vi.setSystemTime(Date.now() + AFTER_RESPONSE_WARNING_INTERVAL_MS);
    await runAfterResponse(failing, failure);

    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(warn.mock.calls[1]?.[0])).fields).toEqual({ suppressed: 2 });
  });
});
