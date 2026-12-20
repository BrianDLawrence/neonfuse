import type { Db, Document } from "mongodb";
import { MIN_FIRST_BLAST_MS, RANKED_BLOCK_LIMIT, RANKED_MODES } from "@/game/simulation/plausibility";
import type { HighScoreMode } from "./schemas/high-score";

export type HighScoreEntry = {
  rank: number;
  matchId: string;
  visitorId: string;
  playerName: string;
  score: number;
  mode: "player-vs-bot" | "bot-skirmish" | "campaign";
  winner: "player" | "bot" | "bot-a" | "bot-b" | "draw";
  durationMs: number;
  blocksCleared: number;
  createdAt: string;
};

const SCORE_PROJECTION = {
  _id: 0,
  matchId: 1,
  visitorId: 1,
  playerName: 1,
  initials: 1,
  score: 1,
  mode: 1,
  winner: 1,
  durationMs: 1,
  blocksCleared: 1,
  createdAt: 1
};

export function toHighScoreEntry(score: Document, index: number): HighScoreEntry {
  const createdAt = score.createdAt instanceof Date ? score.createdAt.toISOString() : String(score.createdAt);
  const playerName = String(score.playerName || score.initials || "Unknown Player");

  return {
    rank: index + 1,
    matchId: String(score.matchId),
    visitorId: String(score.visitorId),
    playerName,
    score: Number(score.score),
    mode: score.mode === "bot-skirmish" ? "bot-skirmish" : "player-vs-bot",
    winner: ["player", "bot", "bot-a", "bot-b", "draw"].includes(String(score.winner))
      ? (score.winner as HighScoreEntry["winner"])
      : "draw",
    durationMs: Number(score.durationMs),
    blocksCleared: Number(score.blocksCleared),
    createdAt
  };
}

/**
 * The rows the board will show: ranked modes whose facts pass the same bounds
 * as `isRankable`. Rows written before those bounds existed are hidden here,
 * not deleted.
 */
export function leaderboardQuery(mode: HighScoreMode) {
  return {
    mode: mode === "all" ? { $in: [...RANKED_MODES] } : mode,
    blocksCleared: { $lte: RANKED_BLOCK_LIMIT },
    durationMs: { $gte: MIN_FIRST_BLAST_MS }
  };
}

export async function fetchHighScores(db: Db, mode: HighScoreMode, limit: number) {
  const query = leaderboardQuery(mode);
  const scores = await db
    .collection("high-scores")
    .find(query, { projection: SCORE_PROJECTION })
    .sort({ score: -1, createdAt: 1 })
    .limit(limit)
    .toArray();

  return scores.map(toHighScoreEntry);
}

export async function wouldQualifyForLeaderboard(db: Db, mode: HighScoreMode, score: number, limit: number) {
  const scores = await fetchHighScores(db, mode, limit);
  const lowestScore = scores.at(-1)?.score ?? 0;

  return scores.length < limit || score >= lowestScore;
}
