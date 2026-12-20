import { NextResponse } from "next/server";
import { isStageUnlocked } from "@/game/simulation/campaign";
import { isDailyKeyInWindow } from "@/game/simulation/daily";
import { findImplausibility, isRankable } from "@/game/simulation/plausibility";
import { calculateRoundScore } from "@/game/simulation/scoring";
import { fetchHighScores, wouldQualifyForLeaderboard } from "@/lib/leaderboard";
import { tryGetMongoDb } from "@/lib/mongodb";
import { ensureGameIndexes } from "@/lib/mongoIndexes";
import { loadCampaignProgress } from "@/lib/player-career";
import { getAuthenticatedPlayer } from "@/lib/player-identity";
import { matchResultSchema } from "@/lib/schemas/match";
import { enforceRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "matchWrite");

  if (limited) {
    return limited;
  }

  const player = await getAuthenticatedPlayer(request);

  if (!player) {
    return NextResponse.json({ ok: false, error: "Authentication required" }, { status: 401 });
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid JSON payload"
      },
      { status: 400 }
    );
  }

  const parsed = matchResultSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid match result payload"
      },
      { status: 400 }
    );
  }

  const payload = parsed.data;

  // Daily Fuse days are UTC dates; one day either side tolerates local clocks.
  if (payload.mode === "daily" && payload.dateKey && !isDailyKeyInWindow(payload.dateKey, Date.now())) {
    return NextResponse.json(
      { ok: false, error: "Daily Fuse date is outside the current window" },
      { status: 400 }
    );
  }

  // Facts the game cannot produce (more blocks than the board holds, a result
  // before any bomb could explode) are refused before anything is stored.
  if (findImplausibility(payload)) {
    return NextResponse.json({ ok: false, error: "Match result is not possible" }, { status: 400 });
  }

  const score = calculateRoundScore(payload);
  // Only Versus and Skirmish rounds can reach the leaderboard; Campaign and
  // Daily Fuse are personal and unranked.
  const ranked = isRankable(payload);

  const match = {
    accountId: player.id,
    // Server-set from the authenticated session, never from the request body.
    source: player.source,
    visitorId: payload.visitorId,
    mode: payload.mode,
    winner: payload.winner,
    durationMs: payload.durationMs,
    blocksCleared: payload.blocksCleared,
    ...(payload.stageId ? { stageId: payload.stageId } : {}),
    ...(payload.dateKey ? { dateKey: payload.dateKey } : {}),
    score,
    createdAt: new Date()
  };

  const { db, mongo } = await tryGetMongoDb();

  if (!db) {
    return NextResponse.json({
      ok: true,
      stored: false,
      mongo,
      match,
      score,
      qualifiesForLeaderboard: ranked,
      topScores: []
    });
  }

  await ensureGameIndexes(db);

  // Re-derive progress from stored rounds; a result for a stage the player has
  // not reached yet is rejected before anything is written.
  if (payload.mode === "campaign" && payload.stageId) {
    const progress = await loadCampaignProgress(db, player);

    if (!isStageUnlocked(progress, payload.stageId)) {
      return NextResponse.json({ ok: false, error: "Stage is not unlocked" }, { status: 403 });
    }
  }

  const result = await db.collection("matches").insertOne(match);
  await db.collection("visitors").updateOne(
    { visitorId: payload.visitorId },
    {
      $set: { lastSeenAt: new Date() },
      $setOnInsert: {
        visitorId: payload.visitorId,
        createdAt: new Date()
      },
      $inc: { matchesPlayed: 1 },
      $max: { bestScore: score }
    },
    { upsert: true }
  );

  const topScores = ranked ? await fetchHighScores(db, "all", 10) : [];
  const qualifiesForLeaderboard = ranked && (await wouldQualifyForLeaderboard(db, "all", score, 10));

  return NextResponse.json({
    ok: true,
    stored: true,
    matchId: result.insertedId.toString(),
    score,
    qualifiesForLeaderboard,
    topScores
  });
}
