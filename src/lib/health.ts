import { isAuthConfigured } from "@/lib/auth";
import { tryGetMongoDb } from "@/lib/mongodb";
import { reportOperationalError } from "@/lib/server-observability";

export type CheckState = "ready" | "not-configured" | "unavailable";

export type WebHealthChecks = {
  database: CheckState;
  authentication: CheckState;
  discordActivity: CheckState;
  multiplayerAdmission: CheckState;
};

export type WebHealth = {
  ok: boolean;
  checks: WebHealthChecks;
};

function configured(values: Array<string | undefined>): CheckState {
  return values.every(Boolean) ? "ready" : "not-configured";
}

async function databaseState(): Promise<CheckState> {
  const { db, mongo, error } = await tryGetMongoDb();

  if (!db) {
    if (mongo === "unavailable") {
      reportOperationalError(
        {
          service: "web",
          event: "health.database.failed",
          summary: "The application database connection health probe failed",
          fields: { stage: "connect" }
        },
        error
      );
    }
    return mongo === "unavailable" ? "unavailable" : "not-configured";
  }

  try {
    await db.command({ ping: 1 });
    return "ready";
  } catch (error) {
    reportOperationalError(
      {
        service: "web",
        event: "health.database.failed",
        summary: "The application database ping health probe failed",
        fields: { stage: "ping" }
      },
      error
    );
    return "unavailable";
  }
}

/**
 * The web deployment's dependency checks, shared by the public /api/health probe
 * and the owner-only admin health panel. Returns states only, never driver errors.
 */
export async function getWebHealth(): Promise<WebHealth> {
  const checks: WebHealthChecks = {
    database: await databaseState(),
    authentication: isAuthConfigured() ? "ready" : "not-configured",
    discordActivity: configured([
      process.env.DISCORD_CLIENT_ID,
      process.env.DISCORD_CLIENT_SECRET,
      process.env.NEXT_PUBLIC_DISCORD_CLIENT_ID
    ]),
    multiplayerAdmission: configured([
      process.env.MULTIPLAYER_SECRET && process.env.MULTIPLAYER_SECRET.length >= 32
        ? process.env.MULTIPLAYER_SECRET
        : undefined,
      process.env.DISCORD_BOT_TOKEN
    ])
  };

  return {
    ok: Object.values(checks).every((state) => state === "ready"),
    checks
  };
}
