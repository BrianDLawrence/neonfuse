"use client";

import { useEffect, useState, type ReactNode } from "react";
import { UsageChart, type ChartSeries } from "@/components/admin/UsageChart";
import {
  formatCount,
  formatDay,
  retentionCellView,
  retentionSummaryView,
  usageFailureMessage,
  type RetentionCellView
} from "@/components/admin/usage-view";
import {
  DEFAULT_USAGE_RANGE,
  ROUND_MODES,
  ROUND_MODE_LABELS,
  USAGE_RANGE_DAYS,
  USAGE_RANGES,
  type AdminUsagePayload,
  type RetentionTable,
  type UsageRange
} from "@/lib/admin-usage-types";

const USAGE_REFRESH_MS = 5 * 60_000;

type LoadState =
  | { kind: "loading" }
  | { kind: "live" }
  | { kind: "offline"; message: string };

const SYNC_STATUS: Record<LoadState["kind"], "loading" | "saved" | "offline"> = {
  loading: "loading",
  live: "saved",
  offline: "offline"
};

function utcTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

function UsageCard({
  title,
  unavailable = false,
  children,
  wide = false
}: Readonly<{ title: string; unavailable?: boolean; children: ReactNode; wide?: boolean }>) {
  return (
    <section className="ops-card ops-usage-card" data-tone={unavailable ? "warn" : undefined} data-wide={wide ? "true" : undefined}>
      <header className="ops-card-head">
        <h3>{title}</h3>
        {unavailable ? (
          <span className="ops-state" data-tone="warn">
            Unavailable
          </span>
        ) : null}
      </header>
      {unavailable ? <p className="ops-note">This part could not be read. Refresh to try again.</p> : children}
    </section>
  );
}

function CountingNote({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  if (payload.rollupStartedOn === null) {
    return (
      <p className="ops-note">
        Nothing counted yet. Opens and daily active players start counting with the next game load.
      </p>
    );
  }

  return payload.rollupStartedOn > payload.days[0] ? (
    <p className="ops-note">
      Opens and daily active players are counted from {formatDay(payload.rollupStartedOn)}. Earlier days show
      as not counted, not as zero.
    </p>
  ) : null;
}

function PlayersCard({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  const series: ChartSeries[] = [];

  if (payload.newPlayers) {
    series.push({ id: "new", label: "New players", kind: "bar", tone: "bar", values: payload.newPlayers });
  }
  if (payload.activity) {
    series.push({ id: "active", label: "Active", kind: "line", tone: "text", values: payload.activity.activeAll });
  }
  if (payload.roundPlayers) {
    series.push({
      id: "played",
      label: "Played a round",
      kind: "line",
      tone: "muted",
      dashed: true,
      values: payload.roundPlayers
    });
  }

  return (
    <UsageCard title="Players" wide>
      <div className="ops-usage-split">
        {payload.players ? (
          <dl className="ops-facts ops-usage-facts">
            <div>
              <dt>All players</dt>
              <dd>{formatCount(payload.players.total)}</dd>
            </div>
            <div>
              <dt>Active, last 24 hours</dt>
              <dd>{formatCount(payload.players.active24h)}</dd>
            </div>
            <div>
              <dt>Active, last 7 days</dt>
              <dd>{formatCount(payload.players.active7d)}</dd>
            </div>
            <div>
              <dt>Active, last 30 days</dt>
              <dd>{formatCount(payload.players.active30d)}</dd>
            </div>
          </dl>
        ) : (
          <p className="ops-note">Player totals could not be read.</p>
        )}
        {series.length > 0 ? (
          <UsageChart countingFrom={payload.rollupStartedOn} days={payload.days} series={series} title="Players per day" />
        ) : (
          <p className="ops-note">Daily player counts could not be read.</p>
        )}
      </div>
      <p className="ops-note">
        New players are profiles created that day. Active players opened the game that day. Played a round
        counts people with at least one finished round. The last-24-hours figures also include players who only
        changed a setting.
      </p>
      <CountingNote payload={payload} />
    </UsageCard>
  );
}

function SurfaceCard({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  const [metric, setMetric] = useState<"players" | "opens">("players");
  const activity = payload.activity;

  if (!activity) {
    return <UsageCard title="Web and Discord" unavailable>{null}</UsageCard>;
  }

  const series: ChartSeries[] =
    metric === "players"
      ? [
          { id: "activity", label: "Discord", kind: "line", tone: "cyan", values: activity.activeActivity },
          { id: "web", label: "Web", kind: "line", tone: "amber", values: activity.activeWeb }
        ]
      : [
          { id: "activity", label: "Discord", kind: "line", tone: "cyan", values: activity.opensActivity },
          { id: "web", label: "Web", kind: "line", tone: "amber", values: activity.opensWeb }
        ];

  return (
    <UsageCard title="Web and Discord">
      <div aria-label="Measure" className="ops-segmented" role="group">
        {(["players", "opens"] as const).map((option) => (
          <button
            aria-pressed={metric === option}
            className="command-button"
            key={option}
            onClick={() => setMetric(option)}
            type="button"
          >
            {option === "players" ? "Active players" : "Opens"}
          </button>
        ))}
      </div>
      <UsageChart
        countingFrom={payload.rollupStartedOn}
        days={payload.days}
        series={series}
        title={metric === "players" ? "Active players by surface per day" : "Game opens by surface per day"}
      />
      <p className="ops-note">
        {metric === "players"
          ? "A person who plays on both counts once in each line."
          : "Every load counts, reloads included."}
      </p>
    </UsageCard>
  );
}

function RoundsCard({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  const rounds = payload.rounds;

  if (!rounds) {
    return <UsageCard title="Rounds" unavailable>{null}</UsageCard>;
  }

  const perDay = payload.days.map((_, index) => ROUND_MODES.reduce((sum, mode) => sum + rounds.perDay[mode][index], 0));
  const total = perDay.reduce((sum, value) => sum + value, 0);
  const largest = Math.max(1, ...ROUND_MODES.map((mode) => rounds.totals[mode]));

  return (
    <UsageCard title="Rounds">
      <UsageChart
        days={payload.days}
        series={[{ id: "rounds", label: "Rounds", kind: "bar", tone: "bar", values: perDay }]}
        title="Finished rounds per day"
      />
      <div aria-label="Rounds by mode" className="ops-table-scroll" role="region" tabIndex={0}>
        <table className="ops-table ops-mode-table">
          <thead>
            <tr>
              <th scope="col">Mode</th>
              <th scope="col">Rounds</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {ROUND_MODES.map((mode) => (
              <tr key={mode}>
                <th scope="row">{ROUND_MODE_LABELS[mode]}</th>
                <td>{formatCount(rounds.totals[mode])}</td>
                <td>
                  <span className="ops-share">
                    <span aria-hidden="true" className="ops-share-track">
                      <span className="ops-share-bar" style={{ width: `${(rounds.totals[mode] / largest) * 100}%` }} />
                    </span>
                    <span>{total > 0 ? `${Math.round((rounds.totals[mode] / total) * 100)}%` : "0%"}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ops-facts">
        <div>
          <dt>Party Brawl series finished</dt>
          <dd>{rounds.partySeries === null ? "Unavailable" : formatCount(rounds.partySeries)}</dd>
        </div>
      </dl>
      <p className="ops-note">
        Solo rounds are reported by the game; Discord duels and Party Brawl rounds are recorded by the realtime
        server.
      </p>
    </UsageCard>
  );
}

function DailyFuseCard({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  if (!payload.dailyFuse) {
    return <UsageCard title="Daily Fuse" unavailable>{null}</UsageCard>;
  }

  return (
    <UsageCard title="Daily Fuse">
      {payload.dailyFuse.length === 0 ? (
        <p className="ops-note">No Daily Fuse rounds in this range.</p>
      ) : (
        <div aria-label="Daily Fuse by date" className="ops-table-scroll ops-table-tall" role="region" tabIndex={0}>
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Puzzle</th>
                <th scope="col">Players</th>
                <th scope="col">Rounds</th>
                <th scope="col">Wins</th>
              </tr>
            </thead>
            <tbody>
              {payload.dailyFuse.map((row) => (
                <tr key={row.dateKey}>
                  <th scope="row">{formatDay(row.dateKey)}</th>
                  <td>{formatCount(row.players)}</td>
                  <td>{formatCount(row.rounds)}</td>
                  <td>{formatCount(row.wins)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </UsageCard>
  );
}

function CampaignCard({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  if (!payload.campaign) {
    return <UsageCard title="Campaign" unavailable>{null}</UsageCard>;
  }

  return (
    <UsageCard title="Campaign">
      {payload.campaign.length === 0 ? (
        <p className="ops-note">No campaign rounds in this range.</p>
      ) : (
        <div aria-label="Campaign stages" className="ops-table-scroll ops-table-tall" role="region" tabIndex={0}>
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col">Played</th>
                <th scope="col">Cleared</th>
              </tr>
            </thead>
            <tbody>
              {payload.campaign.map((row) => (
                <tr key={row.stageId}>
                  <th scope="row">{row.stageId}</th>
                  <td>{formatCount(row.tried)}</td>
                  <td>{formatCount(row.cleared)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="ops-note">Players with at least one round of the stage in this range, and how many won it.</p>
    </UsageCard>
  );
}

function RetentionValue({ view }: Readonly<{ view: RetentionCellView }>) {
  return (
    <span className="ops-retention-cell" data-tone={view.tone}>
      <strong>{view.main}</strong>
      {view.detail ? <small>{view.detail}</small> : null}
    </span>
  );
}

function RetentionCard({ payload }: Readonly<{ payload: AdminUsagePayload }>) {
  const retention: RetentionTable | null = payload.retention;

  if (!retention) {
    return <UsageCard title="Coming back" unavailable>{null}</UsageCard>;
  }

  const anyValue = retention.rows.some((row) => row.cells.some((cell) => cell.state === "value"));

  return (
    <UsageCard title="Coming back" wide>
      <p className="ops-note">
        Of the players who joined on a day, the share who opened the game again exactly 1, 7, 14 or 30 days
        later. Days are UTC. A value for today is still counting.
      </p>
      {retention.rows.length === 0 ? (
        <p className="ops-note">No new players in this range.</p>
      ) : (
        <>
          {anyValue ? null : (
            <p className="ops-note">
              No return rates yet. The first one is for players who joined the day before counting began, and
              it is final once that next day ends.
            </p>
          )}
          <div aria-label="Return rates by join day" className="ops-table-scroll ops-table-tall" role="region" tabIndex={0}>
            <table className="ops-table ops-retention">
              <thead>
                <tr>
                  <th scope="col">Joined</th>
                  <th scope="col">New</th>
                  {retention.offsets.map((offset) => (
                    <th key={offset} scope="col">
                      Day {offset}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="ops-retention-summary">
                  <th scope="row">All days</th>
                  <td>{formatCount(retention.rows.reduce((sum, row) => sum + row.cohort, 0))}</td>
                  {retention.summary.map((cell, column) => (
                    <td key={retention.offsets[column]}>
                      <RetentionValue view={retentionSummaryView(cell)} />
                    </td>
                  ))}
                </tr>
                {retention.rows.map((row) => (
                  <tr key={row.day}>
                    <th scope="row">{formatDay(row.day)}</th>
                    <td>{formatCount(row.cohort)}</td>
                    {row.cells.map((cell, column) => (
                      <td key={retention.offsets[column]}>
                        <RetentionValue view={retentionCellView(cell)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ops-note">
            All days sums only finished days. Not counted means the return day came before counting began; not
            yet means it has not happened. Days with no new players are left out.
          </p>
        </>
      )}
    </UsageCard>
  );
}

function SkeletonCards() {
  return (
    <div aria-hidden="true" className="ops-usage-grid">
      <div className="ops-card ops-usage-card ops-skeleton" data-wide="true" />
      <div className="ops-card ops-usage-card ops-skeleton" />
      <div className="ops-card ops-usage-card ops-skeleton" />
    </div>
  );
}

/**
 * Usage section of the owner screen. Reads /api/admin/usage for the chosen range
 * when opened, when the range or the header's Refresh changes, and every five
 * minutes while the tab is visible.
 */
export function UsagePanel({ refreshSignal }: Readonly<{ refreshSignal: number }>) {
  const [range, setRange] = useState<UsageRange>(DEFAULT_USAGE_RANGE);
  const [payload, setPayload] = useState<AdminUsagePayload | null>(null);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setTick((value) => value + 1);
    }, USAGE_REFRESH_MS);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });

    fetch(`/api/admin/usage?range=${range}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          setState({ kind: "offline", message: usageFailureMessage(response.status) });
          return;
        }

        setPayload((await response.json()) as AdminUsagePayload);
        setState({ kind: "live" });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ kind: "offline", message: usageFailureMessage(0) });
        }
      });

    return () => controller.abort();
  }, [range, refreshSignal, tick]);

  // Never show one range's numbers under another range's button.
  const current = payload?.range === range ? payload : null;

  const freshness =
    state.kind === "offline"
      ? state.message
      : state.kind === "loading"
        ? "Reading usage…"
        : current
          ? `Read at ${utcTime(current.generatedAt)} UTC. Figures can be up to a minute old.`
          : "";

  return (
    <section aria-busy={state.kind === "loading"} aria-labelledby="ops-usage-title" className="ops-usage">
      <div className="ops-toolbar">
        <div className="ops-toolbar-title">
          <h2 id="ops-usage-title">Usage</h2>
          <p aria-live="polite" className="profile-sync-status ops-freshness" data-status={SYNC_STATUS[state.kind]}>
            {freshness}
          </p>
        </div>
        <div aria-label="Range" className="ops-segmented" role="group">
          {USAGE_RANGES.map((option) => (
            <button
              aria-pressed={range === option}
              className="command-button"
              key={option}
              onClick={() => setRange(option)}
              type="button"
            >
              {USAGE_RANGE_DAYS[option]} days
            </button>
          ))}
        </div>
      </div>

      {current ? (
        <div className="ops-usage-grid">
          <PlayersCard payload={current} />
          <SurfaceCard payload={current} />
          <RoundsCard payload={current} />
          <DailyFuseCard payload={current} />
          <CampaignCard payload={current} />
          <RetentionCard payload={current} />
        </div>
      ) : state.kind === "loading" ? (
        <SkeletonCards />
      ) : null}
    </section>
  );
}
