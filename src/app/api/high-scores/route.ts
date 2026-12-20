import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { isRankable, isRankedMode } from "@/game/simulation/plausibility";
import { calculateRoundScore, type ScoreWinner } from "@/game/simulation/scoring";
import { fetchHighScores, wouldQualifyForLeaderboard } from "@/lib/leaderboard";
import { tryGetMongoDb } from "@/lib/mongodb";
import { ensureGameIndexes } from "@/lib/mongoIndexes";
import { getAuthenticatedPlayer } from "@/lib/player-identity";
import { highScoreModeSchema, highScoreSubmitSchema } from "@/lib/schemas/high-score";
import { enforceRateLimit } from "@/lib/rate-limit";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function readLimit(searchParams: URLSearchParams) {
  const value = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);

  if (!Number.isFinite(value)) {
    return DEFAULT_LIMIT;
  }

  return Math.min(MAX_LIMIT, Math.max(1, Math.round(value)));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = highScoreModeSchema.safeParse(url.searchParams.get("mode") ?? "all");

  if (!mode.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid high-score mode"
      },
      { status: 400 }
    );
  }

  const { db, mongo } = await tryGetMongoDb();

  if (!db) {
    return NextResponse.json({
      ok: true,
      stored: false,
      mongo,
      mode: mode.data,
      scores: []
    });
  }

  await ensureGameIndexes(db);
  const scores = await fetchHighScores(db, mode.data, readLimit(url.searchParams));

  return NextResponse.json({
    ok: true,
    stored: true,
    mode: mode.data,
    scores
  });
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "highScoreWrite");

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

  const parsed = highScoreSubmitSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid high-score payload"
      },
      { status: 400 }
    );
  }

  if (!ObjectId.isValid(parsed.data.matchId)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unknown match"
      },
      { status: 404 }
    );
  }

  const { db, mongo } = await tryGetMongoDb();

  if (!db) {
    return NextResponse.json({
      ok: true,
      stored: false,
      mongo,
      entry: {
        matchId: parsed.data.matchId,
        playerName: player.displayName
      },
      scores: []
    });
  }

  await ensureGameIndexes(db);

  const match = await db.collection("matches").findOne({
    _id: new ObjectId(parsed.data.matchId),
    accountId: player.legacyId ? { $in: [player.id, player.legacyId] } : player.id
  });

  if (!match) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unknown match"
      },
      { status: 404 }
    );
  }

  // Daily Fuse results are personal and unranked.
  if (match.mode === "daily") {
    return NextResponse.json(
      { ok: false, error: "Daily Fuse rounds are not on the leaderboard" },
      { status: 403 }
    );
  }

  // Campaign results are personal and unranked too.
  if (!isRankedMode(String(match.mode))) {
    return NextResponse.json(
      { ok: false, error: "This match is not on the leaderboard" },
      { status: 403 }
    );
  }

  // The stored facts are client-reported, so check them again here: this also
  // covers matches saved before the plausibility bounds existed.
  const facts = {
    mode: match.mode,
    winner: match.winner as ScoreWinner,
    durationMs: Number(match.durationMs),
    blocksCleared: Number(match.blocksCleared)
  };

  if (!isRankable(facts)) {
    return NextResponse.json(
      { ok: false, error: "Score is not eligible for the leaderboard" },
      { status: 422 }
    );
  }

  const entry = {
    accountId: player.id,
    matchId: parsed.data.matchId,
    visitorId: String(match.visitorId),
    playerName: player.displayName,
    // Recomputed from the checked facts rather than trusting the stored score.
    score: calculateRoundScore(facts),
    mode: facts.mode,
    winner: facts.winner,
    durationMs: facts.durationMs,
    blocksCleared: facts.blocksCleared,
    createdAt: match.createdAt instanceof Date ? match.createdAt : new Date()
  };

  // One row per match: a resubmission can refresh the display name but never
  // rewrite the recorded facts.
  const { playerName, ...recordedFacts } = entry;

  await db.collection("high-scores").updateOne(
    { matchId: parsed.data.matchId },
    {
      $set: { playerName },
      $setOnInsert: recordedFacts
    },
    { upsert: true }
  );
  await db.collection("visitors").updateOne(
    { visitorId: String(match.visitorId) },
    {
      $set: { lastSeenAt: new Date() },
      $max: { bestScore: entry.score }
    }
  );

  const scores = await fetchHighScores(db, "all", DEFAULT_LIMIT);
  const qualifiesForLeaderboard = await wouldQualifyForLeaderboard(db, "all", entry.score, DEFAULT_LIMIT);

  return NextResponse.json({
    ok: true,
    stored: true,
    entry,
    qualifiesForLeaderboard,
    scores
  });
}
