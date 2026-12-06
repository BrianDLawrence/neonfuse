import * as Phaser from "phaser";
import { AudioDirector } from "@/audio";
import { ArenaScene } from "./scenes/ArenaScene";
import { BootScene } from "./scenes/BootScene";
import { PreloadScene } from "./scenes/PreloadScene";
import { DEFAULT_GAME_MODE, type GameMode } from "./modes";
import type { Direction } from "./simulation/arena";
import type { BotId, BotSelection } from "./simulation/bots";
import type { CampaignStageId } from "./simulation/campaign";
import type { MeasuredBands } from "./simulation/layout";
import type { PlayerLoadout, PowerupDropRates, SpecialPowerupType } from "./simulation/powerups";
import type { ScoreWinner } from "./simulation/scoring";

export type TouchInputState = {
  dir: Direction | null;
};

export type TouchControlsLayoutState = {
  enabled: boolean;
  /** The HUD and touch-control bands as laid out by the page; see MeasuredBands. */
  measured?: MeasuredBands;
};

export type BotHudState = {
  id: BotId;
  name: string;
  alive: boolean;
  bombs: number;
  blast: number;
  speed: number;
  /** Perks the bot holds, in display order. */
  perks: SpecialPowerupType[];
};

export type RoundCompletePayload = {
  mode: GameMode;
  winner: ScoreWinner;
  durationMs: number;
  blocksCleared: number;
  /** Present when mode === "campaign". */
  stageId?: CampaignStageId;
  /** Present when mode === "daily": the UTC day the round was played for. */
  dateKey?: string;
};

export type GameEvents = {
  onRoundStatusChange?: (status: string) => void;
  onLoadoutChange?: (loadout: PlayerLoadout) => void;
  onBotHudChange?: (bots: BotHudState[]) => void;
  onMatchStatsChange?: (stats: { wins: number; losses: number }) => void;
  onRoundComplete?: (payload: RoundCompletePayload) => void;
  getPowerupDropRates?: () => PowerupDropRates;
  getBotSelection?: () => BotSelection;
  /** Read when a round starts; Phaser resolves the stage from the pure campaign table. */
  getCampaignStage?: () => CampaignStageId | null;
  /** Read when a Daily Fuse round starts; Phaser builds the challenge from the pure daily rules. */
  getDailyDateKey?: () => string | null;
  /** Read when a Versus round starts: fight slot A's bot as its Overclocked variant. */
  getVersusOverclock?: () => boolean;
  /** The "Show blast zones" setting: draw every blast zone even without the Vision perk. */
  getShowBlastZones?: () => boolean;
};

type CreateGameOptions = {
  parent: HTMLElement;
  initialMode?: GameMode;
  touchControlsEnabled?: boolean;
  /** Whether the pause screen is already open when the game boots. */
  paused?: boolean;
  events?: GameEvents;
};

export function createGame({
  parent,
  initialMode = DEFAULT_GAME_MODE,
  touchControlsEnabled = false,
  paused = false,
  events
}: CreateGameOptions) {
  const audio = new AudioDirector();
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: "#07080d",
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: parent.clientWidth,
      height: parent.clientHeight
    },
    physics: {
      default: "arcade",
      arcade: {
        debug: false
      }
    },
    scene: [BootScene, PreloadScene, ArenaScene]
  });

  game.registry.set("events", events);
  game.registry.set("gameMode", initialMode);
  game.registry.set("audio", audio);
  // Shared, mutable-in-place touch input state. React writes `.dir` on the same
  // object; ArenaScene polls it each frame (mirrors how it polls the keyboard).
  game.registry.set("touchInput", { dir: null } satisfies TouchInputState);
  game.registry.set("touchControlsLayout", {
    enabled: touchControlsEnabled
  } satisfies TouchControlsLayoutState);
  // React's pause screen sets this; ArenaScene freezes the round while it is true.
  game.registry.set("paused", paused);

  return game;
}
