import { describe, expect, it, vi } from "vitest";
import { MIN_FIRST_BLAST_MS, RANKED_BLOCK_LIMIT } from "@/game/simulation/plausibility";
import { fetchHighScores, leaderboardQuery, toHighScoreEntry } from "./leaderboard";

const storedScore = {
  matchId: "match-1",
  visitorId: "visitor-1",
  score: 4200,
  mode: "player-vs-bot",
  winner: "player",
  durationMs: 30_000,
  blocksCleared: 8,
  createdAt: new Date("2026-09-11T10:00:00.000Z")
};

describe("toHighScoreEntry", () => {
  it("uses the authenticated player name for new leaderboard rows", () => {
    const entry = toHighScoreEntry({ ...storedScore, playerName: "NeonPilot" }, 0);

    expect(entry.playerName).toBe("NeonPilot");
    expect(entry.rank).toBe(1);
  });

  it("keeps historical initials readable", () => {
    const entry = toHighScoreEntry({ ...storedScore, initials: "NFX" }, 3);

    expect(entry.playerName).toBe("NFX");
    expect(entry.rank).toBe(4);
  });
});

describe("leaderboardQuery", () => {
  it("shows only ranked modes whose facts fit the board", () => {
    expect(leaderboardQuery("all")).toEqual({
      mode: { $in: ["player-vs-bot", "bot-skirmish"] },
      blocksCleared: { $lte: RANKED_BLOCK_LIMIT },
      durationMs: { $gte: MIN_FIRST_BLAST_MS }
    });
    expect(leaderboardQuery("bot-skirmish").mode).toBe("bot-skirmish");
  });

  it("applies the bounds when reading the board", async () => {
    const toArray = vi.fn().mockResolvedValue([]);
    const find = vi.fn(() => ({ sort: () => ({ limit: () => ({ toArray }) }) }));
    const db = { collection: () => ({ find }) };

    await fetchHighScores(db as never, "all", 10);

    expect(find).toHaveBeenCalledWith(leaderboardQuery("all"), expect.anything());
  });
});
