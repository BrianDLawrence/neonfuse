import type { Db } from "mongodb";

let indexPromise: Promise<void> | undefined;

export function ensureGameIndexes(db: Db) {
  if (!indexPromise) {
    indexPromise = Promise.all([
      db.collection("visitors").createIndex({ visitorId: 1 }, { unique: true }),
      db.collection("visitors").createIndex({ accountId: 1 }),
      db.collection("matches").createIndex({ visitorId: 1 }),
      db.collection("matches").createIndex({ accountId: 1 }),
      db.collection("matches").createIndex({ accountId: 1, mode: 1, createdAt: -1 }),
      db.collection("matches").createIndex({ score: -1 }),
      db.collection("matches").createIndex({ mode: 1, score: -1 }),
      db.collection("high-scores").createIndex({ visitorId: 1 }),
      db.collection("high-scores").createIndex({ accountId: 1 }),
      db.collection("high-scores").createIndex({ matchId: 1 }, { unique: true }),
      db.collection("high-scores").createIndex({ score: -1 }),
      db.collection("high-scores").createIndex({ mode: 1, score: -1 }),
      db.collection("player_profiles").createIndex({ playerId: 1 }, { unique: true }),
      db.collection("duel_results").createIndex({ players: 1, createdAt: -1 }),
      db.collection("party_series").createIndex({ players: 1 }),
      db.collection("party_series").createIndex({ "winner.playerId": 1 })
    ]).then(() => undefined);
  }

  return indexPromise;
}

let adminIndexPromise: Promise<void> | undefined;

/**
 * Read indexes for the owner usage screen (GET /api/admin/usage). Kept apart
 * from ensureGameIndexes so player-facing routes never wait for these builds,
 * and retried on the next request if a build fails.
 */
export function ensureAdminReadIndexes(db: Db) {
  if (!adminIndexPromise) {
    const promise = Promise.all([
      db.collection("matches").createIndex({ createdAt: 1, mode: 1, accountId: 1 }),
      db.collection("duel_results").createIndex({ createdAt: 1, mode: 1 }),
      db.collection("party_series").createIndex({ createdAt: 1 }),
      db.collection("player_profiles").createIndex({ createdAt: 1 }),
      db.collection("player_profiles").createIndex({ lastSeenAt: 1 })
    ]).then(() => undefined);

    adminIndexPromise = promise;
    promise.catch(() => {
      if (adminIndexPromise === promise) adminIndexPromise = undefined;
    });
  }

  return adminIndexPromise;
}
