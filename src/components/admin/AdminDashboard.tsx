"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { HealthStrip } from "@/components/admin/HealthStrip";
import { UsagePanel } from "@/components/admin/UsagePanel";
import type { AdminHealthPayload } from "@/lib/ops-health";

const HEALTH_REFRESH_MS = 30_000;

type FetchState =
  | { kind: "loading" }
  | { kind: "live" }
  | { kind: "offline"; message: string };

const SYNC_STATUS: Record<FetchState["kind"], "loading" | "saved" | "offline"> = {
  loading: "loading",
  live: "saved",
  offline: "offline"
};

function utcTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "UTC"
  });
}

function failureMessage(status: number): string {
  if (status === 404) {
    return "Your session ended. Sign in again on the title screen, then reload this page.";
  }

  if (status === 429) {
    return "Too many refreshes. Wait a minute, then refresh.";
  }

  return "The health check did not answer. Showing the last reading.";
}

/**
 * The owner-only operations screen. The server page has already checked the
 * allowlist; every reading here still comes from /api/admin/health, which checks
 * it again, so nothing is in the page's HTML.
 */
export function AdminDashboard() {
  const [health, setHealth] = useState<AdminHealthPayload | null>(null);
  const [fetchState, setFetchState] = useState<FetchState>({ kind: "loading" });
  const [usageRefresh, setUsageRefresh] = useState(0);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;

    inFlight.current = true;
    setFetchState({ kind: "loading" });

    try {
      const response = await fetch("/api/admin/health", { cache: "no-store" });

      if (!response.ok) {
        setFetchState({ kind: "offline", message: failureMessage(response.status) });
        return;
      }

      const body = (await response.json()) as AdminHealthPayload;
      setHealth(body);
      setFetchState({ kind: "live" });
    } catch {
      setFetchState({ kind: "offline", message: failureMessage(0) });
    } finally {
      inFlight.current = false;
    }
  }, []);

  // Refresh on open, then every 30 s while the tab is visible, and straight away
  // when it becomes visible again.
  useEffect(() => {
    void refresh();

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, HEALTH_REFRESH_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  const freshness =
    fetchState.kind === "offline"
      ? fetchState.message
      : fetchState.kind === "loading"
        ? "Checking…"
        : health
          ? `Checked ${utcTime(health.checkedAt)} UTC`
          : "";

  return (
    <main className="legal-page ops-page">
      <div className="ops-shell">
        <header className="ops-header">
          <Link aria-label="Return to Neon Fuse" className="legal-brand" href="/">
            <span aria-hidden="true">NF</span>
            <strong>Neon Fuse</strong>
          </Link>
          <div className="ops-title">
            <h1>Operations</h1>
            <p aria-live="polite" className="profile-sync-status ops-freshness" data-status={SYNC_STATUS[fetchState.kind]}>
              {freshness}
            </p>
          </div>
          <button
            className="command-button ops-refresh"
            onClick={() => {
              void refresh();
              setUsageRefresh((value) => value + 1);
            }}
            type="button"
          >
            Refresh
          </button>
        </header>

        {health ? (
          <HealthStrip health={health} />
        ) : fetchState.kind === "loading" ? null : (
          <p className="ops-note">No reading yet.</p>
        )}

        <UsagePanel refreshSignal={usageRefresh} />

        <footer className="ops-footer">
          <p className="ops-note">
            Error events are in the Vercel and Render logs. Filter by the event names listed in
            the operations runbook, docs/OPERATIONS.md.
          </p>
        </footer>
      </div>
    </main>
  );
}
