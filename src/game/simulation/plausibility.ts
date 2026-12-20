import type { GameMode } from "../modes";
import { createArena, createInitialArena, type ArenaGrid } from "./arena";
import { getCampaignStage } from "./campaign";
import { getDailyChallenge } from "./daily";
import { REMOTE_ARM_MS } from "./remote";
import { calculateRoundScore, type ScoreWinner } from "./scoring";

/**
 * Plausibility bounds for client-reported round results. The browser reports
 * a round's winner, duration and cleared blocks, and the server cannot replay
 * it, so these rules reject facts the game itself could never produce. They
 * shrink the lie a forger can tell; they do not verify honest play.
 */

/** Modes whose rounds may reach the public leaderboard. Campaign and Daily Fuse are personal. */
export const RANKED_MODES = ["player-vs-bot", "bot-skirmish"] as const satisfies readonly GameMode[];

/**
 * Nothing on the board can explode before the fastest detonation: a remote
 * bomb's arming delay, which is shorter than any normal fuse. A round that
 * cleared blocks or ended with a winner in less than this is impossible.
 */
export const MIN_FIRST_BLAST_MS = REMOTE_ARM_MS;

export type RoundClaim = {
  mode: GameMode;
  winner: ScoreWinner;
  durationMs: number;
  blocksCleared: number;
  stageId?: string;
  dateKey?: string;
};

export type Implausibility = "unknown-board" | "blocks-exceed-board" | "decided-before-first-blast";

export function isRankedMode(mode: string): mode is (typeof RANKED_MODES)[number] {
  return (RANKED_MODES as readonly string[]).includes(mode);
}

function countSoftBlocks(arena: ArenaGrid) {
  return arena.reduce((total, row) => total + row.filter((cell) => cell === "soft").length, 0);
}

/** Soft blocks on the standard board that every Versus and Skirmish round uses. */
export const RANKED_BLOCK_LIMIT = countSoftBlocks(createInitialArena());

/**
 * How many soft blocks the round's board starts with, or null when the board
 * cannot be identified. Counted from the real arena rules, so a change to the
 * board changes the bound with it. A block is cleared at most once.
 */
export function softBlockCapacity({ mode, stageId, dateKey }: Pick<RoundClaim, "mode" | "stageId" | "dateKey">) {
  if (mode === "campaign") {
    const stage = getCampaignStage(stageId);
    return stage ? countSoftBlocks(createArena(stage.arena)) : null;
  }

  if (mode === "daily") {
    const challenge = getDailyChallenge(dateKey);
    return challenge ? countSoftBlocks(createArena(challenge.arena, challenge.arenaSeed)) : null;
  }

  return RANKED_BLOCK_LIMIT;
}

/** Why a reported round could not have happened, or null when it could have. */
export function findImplausibility(claim: RoundClaim): Implausibility | null {
  const capacity = softBlockCapacity(claim);

  if (capacity === null) {
    return "unknown-board";
  }

  if (claim.blocksCleared > capacity) {
    return "blocks-exceed-board";
  }

  if ((claim.winner !== "draw" || claim.blocksCleared > 0) && claim.durationMs < MIN_FIRST_BLAST_MS) {
    return "decided-before-first-blast";
  }

  return null;
}

/** Whether a round may appear on the leaderboard. */
export function isRankable(claim: RoundClaim): boolean {
  return (
    isRankedMode(claim.mode) &&
    claim.durationMs >= MIN_FIRST_BLAST_MS &&
    findImplausibility(claim) === null &&
    // A stored winner the scoring rule does not know would score NaN.
    Number.isFinite(calculateRoundScore(claim))
  );
}
