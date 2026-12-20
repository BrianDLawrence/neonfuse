import type { ReactNode } from "react";
import { CapacityFuse } from "@/components/admin/CapacityFuse";
import type { CheckState, WebHealthChecks } from "@/lib/health";
import {
  formatMegabytes,
  formatUptime,
  type AdminHealthPayload,
  type MongoHealth,
  type RealtimeHealth
} from "@/lib/ops-health";

type Tone = "good" | "warn" | "bad" | "idle";

const CHECK_WORD: Record<CheckState, string> = {
  ready: "Ready",
  "not-configured": "Not configured",
  unavailable: "Unavailable"
};

const CHECK_TONE: Record<CheckState, Tone> = {
  ready: "good",
  "not-configured": "warn",
  unavailable: "bad"
};

const WEB_CHECK_NAMES: Record<keyof WebHealthChecks, string> = {
  database: "Database",
  authentication: "Discord sign-in",
  discordActivity: "Discord Activity",
  multiplayerAdmission: "Multiplayer tickets"
};

function StatusCard({
  title,
  word,
  tone,
  children
}: Readonly<{ title: string; word: string; tone: Tone; children: ReactNode }>) {
  return (
    <section className="ops-card" data-tone={tone}>
      <header className="ops-card-head">
        <h2>{title}</h2>
        <span className="ops-state" data-tone={tone}>
          {word}
        </span>
      </header>
      {children}
    </section>
  );
}

function WebCard({ web }: Readonly<{ web: AdminHealthPayload["web"] }>) {
  return (
    <StatusCard title="Web app" tone={web.ok ? "good" : "bad"} word={web.ok ? "Ready" : "Unready"}>
      <dl className="ops-facts">
        {(Object.keys(WEB_CHECK_NAMES) as Array<keyof WebHealthChecks>).map((key) => (
          <div key={key}>
            <dt>{WEB_CHECK_NAMES[key]}</dt>
            <dd data-tone={CHECK_TONE[web.checks[key]]}>{CHECK_WORD[web.checks[key]]}</dd>
          </div>
        ))}
      </dl>
    </StatusCard>
  );
}

const REALTIME_STATUS: Record<
  Extract<RealtimeHealth, { state: "reachable" }>["status"],
  { word: string; tone: Tone }
> = {
  ready: { word: "Ready", tone: "good" },
  degraded: { word: "Degraded", tone: "warn" },
  unready: { word: "Unready", tone: "bad" },
  draining: { word: "Draining", tone: "warn" }
};

const PERSISTENCE_WORD = {
  connected: { word: "Saving results", tone: "good" },
  "not-configured": { word: "Not saving results", tone: "warn" },
  unavailable: { word: "Database unreachable", tone: "bad" }
} as const satisfies Record<string, { word: string; tone: Tone }>;

function RealtimeCard({ realtime }: Readonly<{ realtime: RealtimeHealth }>) {
  if (realtime.state === "not-configured") {
    return (
      <StatusCard title="Realtime server" tone="idle" word="Not configured">
        <p className="ops-note">
          Set ADMIN_REALTIME_HEALTH_URL, or NEXT_PUBLIC_MULTIPLAYER_URL, to an https address.
        </p>
      </StatusCard>
    );
  }

  if (realtime.state === "unreachable") {
    return (
      <StatusCard title="Realtime server" tone="bad" word="Unreachable">
        <p className="ops-note">
          No valid answer from its health check within 4 seconds. Check the service on Render.
        </p>
      </StatusCard>
    );
  }

  const status = REALTIME_STATUS[realtime.status];
  const persistence = PERSISTENCE_WORD[realtime.persistence];

  return (
    <StatusCard title="Realtime server" tone={status.tone} word={status.word}>
      <dl className="ops-facts">
        <div>
          <dt>Results</dt>
          <dd data-tone={persistence.tone}>{persistence.word}</dd>
        </div>
        <div>
          <dt>Waiting to save</dt>
          <dd data-tone={realtime.capacity.pendingResults > 0 ? "warn" : "good"}>
            {realtime.capacity.pendingResults.toLocaleString("en-US")}
          </dd>
        </div>
        <div>
          <dt>Up for</dt>
          <dd>{formatUptime(realtime.uptimeSeconds)}</dd>
        </div>
      </dl>
    </StatusCard>
  );
}

function storageUsed(mongo: Extract<MongoHealth, { state: "connected" }>): number | null {
  if (mongo.storageSize === null) return null;
  return mongo.storageSize + (mongo.indexSize ?? 0);
}

function DatabaseCard({ mongo }: Readonly<{ mongo: MongoHealth }>) {
  if (mongo.state !== "connected") {
    return (
      <StatusCard
        title="Database"
        tone={mongo.state === "unavailable" ? "bad" : "idle"}
        word={mongo.state === "unavailable" ? "Unavailable" : "Not configured"}
      >
        <p className="ops-note">
          {mongo.state === "unavailable"
            ? "MongoDB did not answer. Check the cluster in Atlas."
            : "MONGODB_URI is not set for this deployment."}
        </p>
      </StatusCard>
    );
  }

  const size = (bytes: number | null) => (bytes === null ? "Unavailable" : formatMegabytes(bytes));

  return (
    <StatusCard title="Database" tone="good" word="Connected">
      <dl className="ops-facts">
        <div>
          <dt>Data</dt>
          <dd>{size(mongo.dataSize)}</dd>
        </div>
        <div>
          <dt>On disk</dt>
          <dd>{size(mongo.storageSize)}</dd>
        </div>
        <div>
          <dt>Indexes</dt>
          <dd>{size(mongo.indexSize)}</dd>
        </div>
      </dl>
      <details className="ops-details">
        <summary>Documents per collection</summary>
        <div aria-label="Documents per collection" className="ops-table-scroll" role="region" tabIndex={0}>
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Collection</th>
                <th scope="col">Documents</th>
              </tr>
            </thead>
            <tbody>
              {mongo.collections.map((collection) => (
                <tr key={collection.name}>
                  <th scope="row">{collection.name}</th>
                  <td>
                    {collection.documents === null
                      ? "Unavailable"
                      : collection.documents.toLocaleString("en-US")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </StatusCard>
  );
}

function CapacityRow({ health }: Readonly<{ health: AdminHealthPayload }>) {
  const { realtime, mongo } = health;
  const used = mongo.state === "connected" ? storageUsed(mongo) : null;
  const limit = mongo.state === "connected" ? mongo.storageLimitBytes : null;
  const showStorage = used !== null && limit !== null;

  if (realtime.state !== "reachable" && !showStorage) {
    return null;
  }

  return (
    <section aria-labelledby="ops-capacity-title" className="ops-capacity">
      <h2 id="ops-capacity-title">Capacity</h2>
      <p className="ops-note">
        Review at 70 percent, critical at 90. A full Party Brawl takes 4 connections, so
        connections run out before rooms do.
      </p>
      <div className="ops-fuses">
        {realtime.state === "reachable" ? (
          <>
            <CapacityFuse
              label="Connections"
              max={realtime.capacity.maxConnections}
              unit="connections"
              used={realtime.capacity.connections}
            />
            <CapacityFuse
              label="Rooms"
              max={realtime.capacity.maxRooms}
              unit="rooms"
              used={realtime.capacity.rooms}
            />
          </>
        ) : null}
        {showStorage ? (
          <CapacityFuse
            formatValue={formatMegabytes}
            label="Database storage"
            max={limit}
            unit="of storage"
            used={used}
          />
        ) : null}
      </div>
    </section>
  );
}

export function HealthStrip({ health }: Readonly<{ health: AdminHealthPayload }>) {
  return (
    <>
      <div className="ops-health">
        <WebCard web={health.web} />
        <RealtimeCard realtime={health.realtime} />
        <DatabaseCard mongo={health.mongo} />
      </div>
      <CapacityRow health={health} />
    </>
  );
}
