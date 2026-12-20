import { describe, expect, it } from "vitest";
import { createInitialArena } from "./arena";
import { CAMPAIGN_STAGES, CAMPAIGN_STAGE_IDS } from "./campaign";
import {
  MIN_FIRST_BLAST_MS,
  RANKED_BLOCK_LIMIT,
  findImplausibility,
  isRankable,
  isRankedMode,
  softBlockCapacity,
  type RoundClaim
} from "./plausibility";
import { calculateRoundScore } from "./scoring";

const versusWin: RoundClaim = { mode: "player-vs-bot", winner: "player", durationMs: 40_000, blocksCleared: 9 };

describe("softBlockCapacity", () => {
  it("counts the soft blocks of the standard board for ranked modes", () => {
    const soft = createInitialArena().flat().filter((cell) => cell === "soft").length;

    expect(soft).toBeGreaterThan(0);
    expect(RANKED_BLOCK_LIMIT).toBe(soft);
    expect(softBlockCapacity({ mode: "player-vs-bot" })).toBe(soft);
    expect(softBlockCapacity({ mode: "bot-skirmish" })).toBe(soft);
  });

  it("reads each campaign stage's own board, which always has room for its block target", () => {
    for (const stage of CAMPAIGN_STAGES) {
      expect(softBlockCapacity({ mode: "campaign", stageId: stage.id })).toBeGreaterThanOrEqual(stage.blockTarget);
    }

    expect(CAMPAIGN_STAGES).toHaveLength(CAMPAIGN_STAGE_IDS.length);
  });

  it("reads the daily board for a date and is null for unknown boards", () => {
    expect(softBlockCapacity({ mode: "daily", dateKey: "2026-11-01" })).toBeGreaterThan(0);
    expect(softBlockCapacity({ mode: "daily", dateKey: "not-a-date" })).toBeNull();
    expect(softBlockCapacity({ mode: "daily" })).toBeNull();
    expect(softBlockCapacity({ mode: "campaign", stageId: "9-9" })).toBeNull();
    expect(softBlockCapacity({ mode: "campaign" })).toBeNull();
  });
});

describe("findImplausibility", () => {
  it("accepts an honest round", () => {
    expect(findImplausibility(versusWin)).toBeNull();
  });

  it("allows exactly the board's soft blocks and no more", () => {
    expect(findImplausibility({ ...versusWin, blocksCleared: RANKED_BLOCK_LIMIT })).toBeNull();
    expect(findImplausibility({ ...versusWin, blocksCleared: RANKED_BLOCK_LIMIT + 1 })).toBe("blocks-exceed-board");
  });

  it("rejects a decided or block-clearing round faster than the first possible blast", () => {
    expect(findImplausibility({ ...versusWin, durationMs: MIN_FIRST_BLAST_MS })).toBeNull();
    expect(findImplausibility({ ...versusWin, durationMs: MIN_FIRST_BLAST_MS - 1 })).toBe("decided-before-first-blast");
    expect(findImplausibility({ ...versusWin, winner: "draw", durationMs: 0 })).toBe("decided-before-first-blast");
    expect(findImplausibility({ ...versusWin, winner: "draw", durationMs: 0, blocksCleared: 0 })).toBeNull();
  });

  it("bounds campaign and daily rounds by their own boards", () => {
    const stage = CAMPAIGN_STAGES[0];
    const capacity = softBlockCapacity({ mode: "campaign", stageId: stage.id }) ?? 0;
    const campaign: RoundClaim = { ...versusWin, mode: "campaign", stageId: stage.id };

    expect(findImplausibility({ ...campaign, blocksCleared: capacity })).toBeNull();
    expect(findImplausibility({ ...campaign, blocksCleared: capacity + 1 })).toBe("blocks-exceed-board");
    expect(findImplausibility({ ...campaign, stageId: undefined })).toBe("unknown-board");
    expect(findImplausibility({ ...versusWin, mode: "daily", dateKey: "2026-11-01", blocksCleared: 500 })).toBe(
      "blocks-exceed-board"
    );
  });

  it("rejects the forged payload that scored 68,660 before bounds existed", () => {
    const forged: RoundClaim = { mode: "player-vs-bot", winner: "player", durationMs: 0, blocksCleared: 500 };

    expect(calculateRoundScore(forged)).toBe(68_660);
    expect(findImplausibility(forged)).not.toBeNull();
    expect(isRankable(forged)).toBe(false);
  });

  it("caps the best claim a forger can still make near an honest perfect round", () => {
    const bestClaim = { ...versusWin, durationMs: MIN_FIRST_BLAST_MS, blocksCleared: RANKED_BLOCK_LIMIT };

    expect(isRankable(bestClaim)).toBe(true);
    expect(calculateRoundScore(bestClaim)).toBeLessThan(12_000);
  });
});

describe("isRankable", () => {
  it("ranks Versus and Skirmish rounds only", () => {
    expect(isRankedMode("player-vs-bot")).toBe(true);
    expect(isRankedMode("bot-skirmish")).toBe(true);
    expect(isRankedMode("campaign")).toBe(false);
    expect(isRankedMode("daily")).toBe(false);
    expect(isRankable(versusWin)).toBe(true);
    expect(isRankable({ ...versusWin, mode: "bot-skirmish", winner: "bot-a" })).toBe(true);
    expect(isRankable({ ...versusWin, mode: "campaign", stageId: "1-1" })).toBe(false);
    expect(isRankable({ ...versusWin, mode: "daily", dateKey: "2026-11-01" })).toBe(false);
  });

  it("will not rank a round shorter than the first possible blast, even a draw", () => {
    expect(isRankable({ ...versusWin, winner: "draw", durationMs: 0, blocksCleared: 0 })).toBe(false);
  });

  it("will not rank a stored winner the scoring rule does not know", () => {
    expect(isRankable({ ...versusWin, winner: "ghost" as never })).toBe(false);
  });
});
