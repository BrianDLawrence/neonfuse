import { after } from "next/server";
import { reportOperationalWarning } from "@/lib/server-observability";

type AfterResponseFailure = {
  /** Operational event name, e.g. "usage.rollup.failed". Must not contain identifiers. */
  event: string;
  summary: string;
};

/** One warning per event per minute per instance, so a Mongo outage cannot flood the logs. */
export const AFTER_RESPONSE_WARNING_INTERVAL_MS = 60_000;

const lastWarnedAt = new Map<string, number>();
const suppressedSinceWarning = new Map<string, number>();

function reportFailure(failure: AfterResponseFailure, nowMs: number): void {
  const last = lastWarnedAt.get(failure.event);

  if (last !== undefined && nowMs - last < AFTER_RESPONSE_WARNING_INTERVAL_MS) {
    suppressedSinceWarning.set(failure.event, (suppressedSinceWarning.get(failure.event) ?? 0) + 1);
    return;
  }

  const suppressed = suppressedSinceWarning.get(failure.event) ?? 0;
  lastWarnedAt.set(failure.event, nowMs);
  suppressedSinceWarning.set(failure.event, 0);
  reportOperationalWarning({
    service: "web",
    event: failure.event,
    summary: failure.summary,
    fields: { suppressed }
  });
}

/** Test hook: forget throttling state between cases. */
export function resetAfterResponseWarnings(): void {
  lastWarnedAt.clear();
  suppressedSinceWarning.clear();
}

/**
 * Run best-effort work once the response has been sent. Inside a Next request this
 * uses `after()`; outside one (unit tests, scripts) the task runs as a detached
 * promise. Either way the task's failure is caught, reported as a throttled warning
 * without the error text, and never reaches the caller or its response.
 */
export function runAfterResponse(
  task: () => Promise<void>,
  failure: AfterResponseFailure
): Promise<void> {
  const guarded = async () => {
    try {
      await task();
    } catch {
      reportFailure(failure, Date.now());
    }
  };

  try {
    after(guarded);
    return Promise.resolve();
  } catch {
    // `after` throws outside a request scope; fall back to a detached promise.
    return guarded();
  }
}
