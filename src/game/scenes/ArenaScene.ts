import * as Phaser from "phaser";
import type { AudioDirector, AudioEventName, MusicIntensity } from "@/audio";
import type { GameEvents, TouchControlsLayoutState, TouchInputState } from "../createGame";
import { DEFAULT_GAME_MODE, hasHumanPlayer, type GameMode } from "../modes";
import {
  BombView,
  DangerOverlay,
  drawArenaBlocks,
  drawArenaFloor,
  shatterBlock
} from "../presentation/arenaViews";
import { playExplosionEffect } from "../presentation/explosionEffect";
import { FusebotView, rowDepth } from "../presentation/fusebotView";
import {
  ArenaMinimap,
  OffscreenIndicators,
  visibleWorldRect,
  type BoardRect,
  type ScreenInsets
} from "../presentation/megagridView";
import { prefersReducedMotion } from "../presentation/motionPreference";
import {
  ARENA_COLS,
  ARENA_ROWS,
  CELL_SIZE,
  createArena,
  createInitialArena,
  getArenaSize,
  getSpawnPoints,
  type Direction,
  directionToDelta,
  type GridPoint,
  isWalkable
} from "../simulation/arena";
import { computeFollowCamera, type ArenaCameraPlan } from "../simulation/layout";
import { resolveBlast, tileListIncludes, type BlastResult } from "../simulation/blast";
import {
  BOT_PROFILES,
  DEFAULT_BOT_SELECTION,
  chooseBotTurn,
  type BotActorState,
  type BotId,
  type BotPowerupTarget,
  type BotProfile
} from "../simulation/bots";
import {
  DEFAULT_BOT_FUSE_MS,
  getCampaignStage,
  resolveStageBot,
  resolveStageModifiers,
  resolveStagePlayer,
  type CampaignStage
} from "../simulation/campaign";
import { getDailyChallenge, resolveDailyModifiers, type DailyChallenge } from "../simulation/daily";
import type { BombThreat } from "../simulation/danger";
import {
  applyPowerup,
  choosePowerupDrop,
  createInitialLoadout,
  type ActorLoadout,
  heldPerks,
  type PickupType,
  type PowerupDropRates,
  type SpecialDropRates
} from "../simulation/powerups";
import { perkDropRatesFor } from "../simulation/perks";
import { KICK_STEP_MS, slideAwareThreats, slideOnce, tryKick, type BombSlide } from "../simulation/kick";
import { chooseBotDetonation, chooseDetonation, plantFuseMs } from "../simulation/remote";
import { resolveShieldHit } from "../simulation/shield";
import { canSeeBlastZones, visibleDangerTiles } from "../simulation/vision";
import { resolveRoundWinner } from "../simulation/round";
import { resolveVersusOpponent } from "../simulation/versus";

const PLAYER_FUSE_MS = 1400;
const BOT_AI_TICK_MS = 120;
const BASE_BOT_MOVE_MS = 560;
const BOT_MOVE_JITTER_MS = 90;
const COUNTDOWN_LABELS = ["3", "2", "1", "Fuse!"];
// Auto-repeat cadence for a held touch D-pad direction. Kept just above the
// player move tween so steps don't queue ahead of the animation.
const TOUCH_STEP_MS = 140;
// How quickly the follow camera catches up with the player (1 = locked on).
const FOLLOW_LERP = 0.14;

type ActorId = "player" | BotId;

type ActiveBomb = {
  id: number;
  owner: ActorId;
  tile: GridPoint;
  range: number;
  view: BombView;
  timer: Phaser.Time.TimerEvent;
  urgentTimer: Phaser.Time.TimerEvent;
  urgent: boolean;
  /** Planted while its owner held Remote: a long fuse its owner can cut short. */
  remote: boolean;
  plantedAt: number;
  /** Set while a kicked bomb slides, with the timer that steps it. */
  slide?: BombSlide;
  slideTimer?: Phaser.Time.TimerEvent;
};

type CombatActor = {
  id: ActorId;
  kind: "player" | "bot";
  tile: GridPoint;
  view: FusebotView;
  alive: boolean;
  loadout: ActorLoadout;
  profile?: BotProfile;
  nextMoveAt: number;
  turn: number;
  /** A broken shield protects until this scene time. */
  guardUntil: number;
};

type ActivePowerup = {
  tile: GridPoint;
  type: PickupType;
  sprite: Phaser.GameObjects.Image;
};

type RoundWinner = ActorId | "bot" | "draw";

export class ArenaScene extends Phaser.Scene {
  private arena = createInitialArena();
  private cursors?: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd?: Record<string, Phaser.Input.Keyboard.Key>;
  private touchInput?: TouchInputState;
  private touchBombQueued = false;
  private keyboardBombQueued = false;
  private detonateQueued = false;
  private lastTouchStepAt = Number.NEGATIVE_INFINITY;
  private actors = new Map<ActorId, CombatActor>();
  private botMoveEvent?: Phaser.Time.TimerEvent;
  private countdownEvents: Phaser.Time.TimerEvent[] = [];
  private activeBombs: ActiveBomb[] = [];
  private nextBombId = 1;
  private activePowerups = new Map<string, ActivePowerup>();
  private shellEvents?: GameEvents;
  private audio?: AudioDirector;
  private boardOrigin = { x: 0, y: 0 };
  private boardLayer?: Phaser.GameObjects.Container;
  private fxLayer?: Phaser.GameObjects.Container;
  private dangerOverlay?: DangerOverlay;
  private minimap?: ArenaMinimap;
  private indicators?: OffscreenIndicators;
  private cameraPlan?: ArenaCameraPlan;
  private blockSprites = new Map<string, Phaser.GameObjects.Image>();
  private currentMode: GameMode = DEFAULT_GAME_MODE;
  private currentStage: CampaignStage | null = null;
  private currentDaily: DailyChallenge | null = null;
  // Campaign stage and Daily Fuse modifiers; the defaults reproduce local and skirmish rounds.
  private botFuseMs = DEFAULT_BOT_FUSE_MS;
  private botMoveScale = 1;
  private stageDropRates: PowerupDropRates | null = null;
  private specialDropRates: SpecialDropRates | null = null;
  private roundOver = false;
  private roundActive = false;
  private matchStartedAt = 0;
  private wins = 0;
  private losses = 0;
  private blocksCleared = 0;
  private roundSeed = 0;
  /** Whether the blast-zone overlay was drawn at the last refresh. */
  private blastZonesVisible = false;
  /** Game-loop time when the pause screen froze the round; null while running. */
  private pausedAt: number | null = null;

  constructor() {
    super("ArenaScene");
  }

  create() {
    this.shellEvents = this.registry.get("events") as GameEvents | undefined;
    this.audio = this.registry.get("audio") as AudioDirector | undefined;
    this.touchInput = this.registry.get("touchInput") as TouchInputState | undefined;
    this.cursors = this.input.keyboard?.createCursorKeys();
    this.wasd = this.input.keyboard?.addKeys("W,A,S,D,SPACE,R") as Record<
      string,
      Phaser.Input.Keyboard.Key
    >;

    this.boardLayer = this.add.container(0, 0).setDepth(0);
    this.fxLayer = this.add.container(0, 0).setDepth(2);
    this.dangerOverlay = new DangerOverlay(this);
    this.minimap = new ArenaMinimap(this);
    this.indicators = new OffscreenIndicators(this);
    this.applyCameraFx();

    this.game.events.on("mode-change", this.handleModeChange, this);
    this.game.events.on("touch-bomb", this.handleTouchBomb, this);
    this.game.events.on("touch-detonate", this.queueDetonate, this);
    this.game.events.on("touch-reset", this.resetRound, this);
    this.input.keyboard?.on("keydown", this.unlockAudio, this);
    this.input.keyboard?.on("keydown-SPACE", this.handleBombKey, this);
    this.input.keyboard?.on("keydown-E", this.handleDetonateKey, this);
    this.input.keyboard?.on("keydown-SHIFT", this.handleDetonateKey, this);
    this.input.on("pointerdown", this.unlockAudio, this);
    this.scale.on("resize", this.handleResize, this);
    this.registry.events.on("changedata-paused", this.handlePausedChange, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.registry.events.off("changedata-paused", this.handlePausedChange, this);
      this.game.events.off("mode-change", this.handleModeChange, this);
      this.game.events.off("touch-bomb", this.handleTouchBomb, this);
      this.game.events.off("touch-detonate", this.queueDetonate, this);
      this.game.events.off("touch-reset", this.resetRound, this);
      this.input.keyboard?.off("keydown", this.unlockAudio, this);
      this.input.keyboard?.off("keydown-SPACE", this.handleBombKey, this);
      this.input.keyboard?.off("keydown-E", this.handleDetonateKey, this);
      this.input.keyboard?.off("keydown-SHIFT", this.handleDetonateKey, this);
      this.input.off("pointerdown", this.unlockAudio, this);
      this.scale.off("resize", this.handleResize, this);
      this.indicators?.destroy();
      this.minimap?.destroy();
    });

    const mode = (this.registry.get("gameMode") as GameMode | undefined) ?? DEFAULT_GAME_MODE;
    this.startMode(mode);
    this.shellEvents?.onMatchStatsChange?.({ wins: this.wins, losses: this.losses });

    // The pause screen may already be open when the arena finishes loading.
    if (this.registry.get("paused") === true) {
      this.setPaused(true);
    }
  }

  private handlePausedChange(_parent: unknown, paused: unknown) {
    this.setPaused(paused === true);
  }

  /**
   * Freezes the round behind the pause screen. Pausing the scene stops its
   * update, timers and tweens, but the scene clock's `now` keeps following the
   * game loop, so on resume every stored timestamp moves forward by the pause:
   * the round clock (par time), bot move times, shield grace, remote arming
   * and kick slides pick up exactly where they stopped.
   */
  private setPaused(paused: boolean) {
    if (paused) {
      if (this.pausedAt !== null) {
        return;
      }

      this.pausedAt = this.game.loop.time;
      if (this.touchInput) {
        this.touchInput.dir = null;
      }
      this.scene.pause();
      return;
    }

    if (this.pausedAt === null) {
      return;
    }

    this.shiftStoredTimes(this.game.loop.time - this.pausedAt);
    this.pausedAt = null;
    // Keys released while paused never reached the scene; don't keep walking.
    this.input.keyboard?.resetKeys();
    this.keyboardBombQueued = false;
    this.touchBombQueued = false;
    this.detonateQueued = false;
    this.scene.resume();
  }

  private shiftStoredTimes(pauseMs: number) {
    if (pauseMs <= 0) {
      return;
    }

    this.matchStartedAt += pauseMs;
    this.lastTouchStepAt += pauseMs;

    for (const actor of this.actors.values()) {
      actor.nextMoveAt += pauseMs;
      if (actor.guardUntil > 0) {
        actor.guardUntil += pauseMs;
      }
    }

    for (const bomb of this.activeBombs) {
      bomb.plantedAt += pauseMs;
      if (bomb.slide) {
        bomb.slide = { ...bomb.slide, nextStepAt: bomb.slide.nextStepAt + pauseMs };
      }
    }
  }

  update(time: number) {
    this.updateCameraAids(time);

    // The "Show blast zones" setting can change mid-round; redraw when it does.
    if (canSeeBlastZones(this.getBlastZoneViewer()) !== this.blastZonesVisible) {
      this.refreshDangerTiles();
    }

    if (!this.cursors || !this.wasd) {
      return;
    }

    // Taken every frame, so a press while the round is not live is dropped, not replayed later.
    const bombPressed = this.keyboardBombQueued;
    this.keyboardBombQueued = false;
    const detonatePressed = this.detonateQueued;
    this.detonateQueued = false;

    if (Phaser.Input.Keyboard.JustDown(this.wasd.R)) {
      this.resetRound();
      return;
    }

    if (this.roundOver || !this.roundActive || !hasHumanPlayer(this.currentMode)) {
      return;
    }

    const player = this.actors.get("player");

    if (!player?.alive) {
      return;
    }

    // Keyboard takes priority; a held touch direction auto-repeats on a cadence.
    const direction = this.getKeyboardDirection() ?? this.getTouchStepDirection(time);

    if (direction) {
      this.tryMovePlayer(player, directionToDelta(direction));
    }

    if (bombPressed || this.consumeTouchBomb()) {
      this.plantPlayerBomb(player);
    }

    if (detonatePressed) {
      this.detonateRemote(player);
    }
  }

  private queueDetonate() {
    this.detonateQueued = true;
  }

  private handleDetonateKey(event: KeyboardEvent) {
    if (!event.repeat) {
      this.detonateQueued = true;
    }
  }

  /** Sets off the actor's oldest armed remote bomb, if it has one. */
  private detonateRemote(actor: CombatActor) {
    const id = chooseDetonation(this.activeBombs, actor.id, this.time.now);
    const bomb = this.activeBombs.find((candidate) => candidate.id === id);

    if (bomb) {
      this.detonateBomb(bomb);
    }
  }

  private handleModeChange(mode: GameMode) {
    this.emitAudio("ui.confirm");
    this.startMode(mode);
  }

  private startMode(requestedMode: GameMode) {
    // A campaign or Daily Fuse round needs a known stage or day; without one it
    // plays as a local match.
    const stage =
      requestedMode === "campaign"
        ? getCampaignStage(this.shellEvents?.getCampaignStage?.() ?? null)
        : null;
    const daily =
      requestedMode === "daily"
        ? getDailyChallenge(this.shellEvents?.getDailyDateKey?.() ?? null)
        : null;
    const mode =
      (requestedMode === "campaign" && !stage) || (requestedMode === "daily" && !daily)
        ? "player-vs-bot"
        : requestedMode;

    this.setMusicIntensity("calm");
    this.currentMode = mode;
    this.currentStage = stage;
    this.currentDaily = daily;
    this.clearRoundObjects();
    this.arena = stage
      ? createArena(stage.arena)
      : daily
        ? createArena(daily.arena, daily.arenaSeed)
        : createInitialArena();

    const botSelection = this.shellEvents?.getBotSelection?.() ?? DEFAULT_BOT_SELECTION;
    // Versus fights slot A's bot, as its Overclocked variant when the shell asks.
    const versusOpponent =
      mode === "player-vs-bot"
        ? resolveVersusOpponent(botSelection["bot-a"], this.shellEvents?.getVersusOverclock?.() ?? false)
        : null;
    const modifiers = stage
      ? resolveStageModifiers(stage)
      : daily
        ? resolveDailyModifiers(daily)
        : (versusOpponent?.modifiers ?? null);
    this.botFuseMs = modifiers?.botFuseMs ?? DEFAULT_BOT_FUSE_MS;
    this.botMoveScale = modifiers?.botMoveScale ?? 1;
    this.stageDropRates = modifiers?.powerupDropRates ?? null;
    // A stage or day can set its own perks; otherwise the mode decides.
    this.specialDropRates = modifiers?.specialDropRates ?? perkDropRatesFor(mode);
    this.roundOver = false;
    this.roundActive = false;
    this.blocksCleared = 0;
    // A Daily Fuse day seeds the bots' decisions too, so every retry faces the same day.
    this.roundSeed = daily ? (daily.seed % 1_000_000) + 1 : Phaser.Math.Between(1, 1_000_000);
    this.touchBombQueued = false;
    this.lastTouchStepAt = Number.NEGATIVE_INFINITY;
    this.drawArena();

    const botAProfile = BOT_PROFILES[botSelection["bot-a"]];
    const botBProfile = BOT_PROFILES[botSelection["bot-b"]];

    const spawns = getSpawnPoints(this.arena);

    const scriptedBots = stage?.bots ?? daily?.bots ?? null;

    if (scriptedBots) {
      // The stage or day picks the opponents (two for a gauntlet) and their tuning.
      this.spawnActor("player", spawns[0], undefined, stage ? resolveStagePlayer(stage) : undefined);
      scriptedBots.forEach((spec, index) => {
        const { profile, loadout } = resolveStageBot(spec);
        this.spawnActor(index === 0 ? "bot-a" : "bot-b", spawns[index + 1], profile, loadout);
      });
    } else if (versusOpponent) {
      this.spawnActor("player", spawns[0]);
      this.spawnActor("bot-a", spawns[1], versusOpponent.profile, versusOpponent.loadout);
    } else {
      this.spawnActor("bot-a", spawns[0], botAProfile);
      this.spawnActor("bot-b", spawns[1], botBProfile);
    }

    // Re-frame now the player exists, so a follow camera has its target.
    this.applyCamera();
    this.emitLoadout();
    this.emitBotHud();
    this.startRoundCountdown();
  }

  private resetRound() {
    this.emitAudio("ui.confirm");
    this.startMode(this.currentMode);
  }

  private getKeyboardDirection(): Direction | null {
    if (!this.cursors || !this.wasd) {
      return null;
    }

    if (Phaser.Input.Keyboard.JustDown(this.cursors.left) || Phaser.Input.Keyboard.JustDown(this.wasd.A)) {
      return "left";
    }

    if (Phaser.Input.Keyboard.JustDown(this.cursors.right) || Phaser.Input.Keyboard.JustDown(this.wasd.D)) {
      return "right";
    }

    if (Phaser.Input.Keyboard.JustDown(this.cursors.up) || Phaser.Input.Keyboard.JustDown(this.wasd.W)) {
      return "up";
    }

    if (Phaser.Input.Keyboard.JustDown(this.cursors.down) || Phaser.Input.Keyboard.JustDown(this.wasd.S)) {
      return "down";
    }

    return null;
  }

  private getTouchStepDirection(time: number): Direction | null {
    const direction = this.touchInput?.dir ?? null;

    if (!direction) {
      this.lastTouchStepAt = Number.NEGATIVE_INFINITY;
      return null;
    }

    // Step immediately on press, then repeat every TOUCH_STEP_MS while held.
    if (time - this.lastTouchStepAt >= TOUCH_STEP_MS) {
      this.lastTouchStepAt = time;
      return direction;
    }

    return null;
  }

  private handleTouchBomb() {
    this.touchBombQueued = true;
  }

  // Phaser drains key events once per frame, and a keyup in the same frame clears
  // JustDown, so a quick tap would be lost. The keydown event itself always fires.
  private handleBombKey(event: KeyboardEvent) {
    if (!event.repeat) {
      this.keyboardBombQueued = true;
    }
  }

  private consumeTouchBomb(): boolean {
    if (!this.touchBombQueued) {
      return false;
    }

    this.touchBombQueued = false;
    return true;
  }

  private tryMovePlayer(player: CombatActor, delta: GridPoint) {
    const nextTile = {
      x: player.tile.x + delta.x,
      y: player.tile.y + delta.y
    };

    if (this.tryKickBomb(player, nextTile)) {
      return;
    }

    if (!this.canActorMoveTo(player, nextTile)) {
      player.view.bump(delta.x, delta.y);
      this.emitAudio("ui.error");
      return;
    }

    this.moveActorTo(player, nextTile, this.getPlayerMoveDuration(player));
    this.emitAudio("ui.move");
  }

  private plantPlayerBomb(player: CombatActor) {
    if (
      this.activeBombCount(player.id) >= player.loadout.bombs ||
      this.roundOver ||
      !this.roundActive ||
      !player.alive
    ) {
      return;
    }

    const remote = player.loadout.remote >= 1;
    this.plantBombAt(player.id, { ...player.tile }, player.loadout.blast, plantFuseMs(remote, PLAYER_FUSE_MS), remote);
    player.view.plant();
    this.emitAudio("weapon.charge.start");
    this.shellEvents?.onRoundStatusChange?.("Fuse");
  }

  private plantBombAt(owner: ActorId, tile: GridPoint, range: number, fuseMs: number, remote = false) {
    const world = this.tileToWorld(tile);
    const view = new BombView(this, world.x, world.y, tile.y, owner === "player");

    if (remote) {
      view.setRemote();
    }

    const bomb: ActiveBomb = {
      id: this.nextBombId++,
      owner,
      tile,
      range,
      view,
      timer: this.time.delayedCall(fuseMs, () => this.detonateBomb(bomb)),
      urgentTimer: this.time.delayedCall(fuseMs * 0.62, () => {
        bomb.urgent = true;
        view.setUrgent();
      }),
      urgent: false,
      remote,
      plantedAt: this.time.now
    };

    this.activeBombs.push(bomb);
    this.refreshDangerTiles();

    if (owner !== "player") {
      this.emitAudio("weapon.enemy.fire");
    }

    return bomb;
  }

  private detonateBomb(bomb: ActiveBomb) {
    if (!this.activeBombs.includes(bomb)) {
      return;
    }

    this.activeBombs = this.activeBombs.filter((activeBomb) => activeBomb !== bomb);
    bomb.view.destroy();
    bomb.timer.destroy();
    bomb.slideTimer?.remove(false);
    bomb.urgentTimer.remove(false);
    this.shellEvents?.onRoundStatusChange?.("Blast");

    const blast = resolveBlast(this.arena, bomb.tile, bomb.range);
    this.blocksCleared += blast.clearedBlocks.length;
    this.emitAudio(this.getExplosionAudioEvent(blast));
    playExplosionEffect(this, blast, (tile) => this.tileToWorld(tile));
    this.refreshDangerTiles();
    this.time.delayedCall(220, () => {
      this.clearDestroyedBlocks(blast.clearedBlocks);
      this.spawnPowerups(blast.clearedBlocks);
    });
    this.time.delayedCall(140, () => this.evaluateBlastHits(blast));

    this.time.delayedCall(720, () => {
      if (!this.roundOver && this.activeBombs.length === 0) {
        this.shellEvents?.onRoundStatusChange?.("Live");
      }
    });
  }

  private getBoardRect(): BoardRect {
    const { cols, rows } = getArenaSize(this.arena);

    return {
      left: this.boardOrigin.x,
      top: this.boardOrigin.y,
      width: cols * CELL_SIZE,
      height: rows * CELL_SIZE
    };
  }

  private drawArena() {
    this.boardLayer?.removeAll(true);

    const { cols, rows } = getArenaSize(this.arena);
    const boardWidth = cols * CELL_SIZE;
    const boardHeight = rows * CELL_SIZE;

    this.boardOrigin = {
      x: (this.scale.width - boardWidth) / 2,
      y: (this.scale.height - boardHeight) / 2 + 22
    };

    if (this.boardLayer) {
      drawArenaFloor(this, this.boardLayer, this.boardOrigin.x, this.boardOrigin.y, cols, rows);
    }

    this.redrawBlocks();
    this.applyCamera();
  }

  // Frames the board. Boards that fit at a readable size keep the fit path: on
  // desktop (fits natively, no reserved band) the camera stays at its default;
  // otherwise it zooms to fit and re-centres, which preserves tileToWorld math.
  // Boards too big for that (Act 3 on phones) follow the player instead, with a
  // minimap and edge arrows for whatever is off screen.
  private applyCamera() {
    const camera = this.cameras.main;

    if (!camera) {
      return;
    }

    const board = this.getBoardRect();
    const { cols, rows } = getArenaSize(this.arena);
    const plan = computeFollowCamera(this.scale.width, this.scale.height, board.width, board.height, {
      cellSize: CELL_SIZE,
      touchControlsVisible: this.getTouchControlsVisible(),
      measured: this.getMeasuredBands(),
      reserveDesktopHud: cols > ARENA_COLS || rows > ARENA_ROWS
    });
    this.cameraPlan = plan;

    if (plan.mode === "follow") {
      this.applyFollowCamera(plan, board);
      return;
    }

    camera.stopFollow();
    camera.removeBounds();
    this.minimap?.setVisible(false);
    this.indicators?.hide();

    if (
      plan.zoom >= 1 &&
      plan.reservedSides === 0 &&
      plan.reservedTop + plan.reservedBottom === 0
    ) {
      camera.setZoom(1);
      camera.setScroll(0, 0);
      return;
    }

    camera.setZoom(plan.zoom);

    const boardCenterX = board.left + board.width / 2;
    const boardCenterY = board.top + board.height / 2;
    // Center the board in the region between the reserved top/bottom bands. A
    // larger top band pushes it down; a larger bottom band pushes it up. Side
    // bands are symmetric, so no horizontal shift is needed.
    const verticalNudge = (plan.reservedBottom - plan.reservedTop) / (2 * plan.zoom);
    camera.centerOn(boardCenterX, boardCenterY + verticalNudge);
  }

  private applyFollowCamera(plan: ArenaCameraPlan, board: BoardRect) {
    const camera = this.cameras.main;
    const zoom = plan.zoom;
    const insets = this.getScreenInsets();
    // Let the board edge scroll clear of the HUD and touch bands, plus the frame.
    const pad = CELL_SIZE / 2;

    camera.setZoom(zoom);
    camera.setBounds(
      board.left - pad - insets.sides / 2 / zoom,
      board.top - pad - insets.top / zoom,
      board.width + pad * 2 + insets.sides / zoom,
      board.height + pad * 2 + (insets.top + insets.bottom) / zoom
    );

    const player = this.actors.get("player");
    // Phaser centres the camera on (target - followOffset). Aiming below the
    // player by half the extra bottom band keeps them centred in the open area
    // between the HUD and the touch controls (same nudge as the fit path).
    const offsetY = (insets.top - insets.bottom) / (2 * zoom);

    if (player) {
      const lerp = prefersReducedMotion() ? 1 : FOLLOW_LERP;
      camera.startFollow(player.view.root, false, lerp, lerp, 0, offsetY);
      // Snap on (re)framing so a new round never opens mid-pan.
      camera.centerOn(player.view.root.x, player.view.root.y - offsetY);
    } else {
      camera.stopFollow();
      camera.centerOn(board.left + board.width / 2, board.top + board.height / 2);
    }

    this.minimap?.layout(board, this.scale.width, insets);
    this.minimap?.setVisible(true);
  }

  private getScreenInsets(): ScreenInsets {
    return {
      top: this.cameraPlan?.reservedTop ?? 0,
      bottom: this.cameraPlan?.reservedBottom ?? 0,
      sides: this.cameraPlan?.reservedSides ?? 0
    };
  }

  private updateCameraAids(time: number) {
    if (this.cameraPlan?.mode !== "follow" || !this.minimap || !this.indicators) {
      return;
    }

    const camera = this.cameras.main;
    const insets = this.getScreenInsets();
    const bots = this.getLiveBots();
    const colorOf = (actor: CombatActor) =>
      Phaser.Display.Color.HexStringToColor(actor.profile?.accent ?? "#f43f5e").color;

    this.indicators.update(
      camera,
      insets,
      [
        ...bots.map((bot) => ({ x: bot.view.root.x, y: bot.view.root.y, color: colorOf(bot) })),
        ...this.activeBombs
          .filter((bomb) => bomb.urgent)
          .map((bomb) => ({ ...this.tileToWorld(bomb.tile), color: 0xf59e0b, urgent: true }))
      ],
      time,
      (arrow) => this.minimap?.ignore(arrow)
    );

    const player = this.actors.get("player");
    this.minimap.update(visibleWorldRect(camera, insets), [
      ...bots.map((bot) => ({ x: bot.view.root.x, y: bot.view.root.y, color: colorOf(bot) })),
      ...(player?.alive ? [{ x: player.view.root.x, y: player.view.root.y, color: 0x22d3ee, isPlayer: true }] : [])
    ]);
  }

  private getTouchControlsVisible() {
    const layout = this.registry.get("touchControlsLayout") as TouchControlsLayoutState | undefined;
    return layout?.enabled ?? false;
  }

  private getMeasuredBands() {
    const layout = this.registry.get("touchControlsLayout") as TouchControlsLayoutState | undefined;
    return layout?.measured;
  }

  private redrawBlocks() {
    this.blockSprites.forEach((block) => block.destroy());
    this.blockSprites = drawArenaBlocks(this, this.arena, (tile) => this.tileToWorld(tile));
  }

  private clearDestroyedBlocks(blocks: GridPoint[]) {
    blocks.forEach((blockTile) => {
      const key = this.tileKey(blockTile);
      const block = this.blockSprites.get(key);

      if (!block) {
        return;
      }

      this.blockSprites.delete(key);
      shatterBlock(this, block, () => block.destroy());
    });
  }

  private spawnPowerups(blocks: GridPoint[]) {
    blocks.forEach((blockTile) => {
      const powerup = choosePowerupDrop(
        blockTile,
        this.stageDropRates ?? this.shellEvents?.getPowerupDropRates?.(),
        this.specialDropRates
      );

      if (!powerup) {
        return;
      }

      const key = this.tileKey(blockTile);

      if (this.activePowerups.has(key)) {
        return;
      }

      const world = this.tileToWorld(blockTile);
      const sprite = this.add.image(world.x, world.y, this.getPowerupTexture(powerup));
      sprite.setDepth(rowDepth(blockTile.y, "actor") - 0.6).setScale(0.3);
      this.tweens.add({ targets: sprite, scale: 1, duration: 220, ease: "Back.easeOut" });
      this.tweens.add({
        targets: sprite,
        y: world.y - 5,
        yoyo: true,
        repeat: -1,
        duration: 640,
        ease: "Sine.easeInOut"
      });

      this.activePowerups.set(key, {
        tile: blockTile,
        type: powerup,
        sprite
      });
    });
  }

  private collectPowerupAt(tile: GridPoint, actorId: ActorId) {
    const key = this.tileKey(tile);
    const powerup = this.activePowerups.get(key);
    const actor = this.actors.get(actorId);

    if (!powerup || !actor) {
      return;
    }

    const hadVision = actor.loadout.vision >= 1;
    actor.loadout = applyPowerup(actor.loadout, powerup.type);
    this.refreshShieldVisual(actor);

    if (actor.kind === "player" && powerup.type === "vision" && !hadVision) {
      this.refreshDangerTiles();
      this.dangerOverlay?.reveal();
      this.shellEvents?.onRoundStatusChange?.("Vision on");
    }
    powerup.sprite.destroy();
    this.activePowerups.delete(key);
    this.emitAudio("pickup.powerup");
    this.emitLoadout();
    this.emitBotHud();
  }

  private evaluateBlastHits(blast: BlastResult) {
    if (this.roundOver) {
      return;
    }

    const now = this.time.now;
    const hitActors: CombatActor[] = [];

    this.actors.forEach((actor) => {
      if (!actor.alive || !tileListIncludes(blast.tiles, actor.tile)) {
        return;
      }

      const hit = resolveShieldHit({ alive: true, shield: actor.loadout.shield, guardUntil: actor.guardUntil }, now);

      if (hit.absorbed) {
        this.breakShield(actor, hit.guardUntil);
      } else if (!hit.alive) {
        hitActors.push(actor);
      }
    });

    hitActors.forEach((actor) => {
      actor.alive = false;
      this.emitAudio(actor.kind === "player" ? "player.damage" : "enemy.destroyed");
      actor.view.knockout();
    });

    if (hitActors.length === 0) {
      return;
    }

    this.emitBotHud();

    const outcome = resolveRoundWinner(
      Array.from(this.actors.values()).map((actor) => ({ id: actor.id, alive: actor.alive }))
    );

    if (outcome) {
      this.completeRound(outcome);
    }
  }

  private breakShield(actor: CombatActor, guardUntil: number) {
    actor.loadout = { ...actor.loadout, shield: 0 };
    actor.guardUntil = guardUntil;
    this.refreshShieldVisual(actor);
    this.emitAudio("player.shield.break");
    // A reset may have replaced this actor (and destroyed its view) before the grace ends.
    this.time.delayedCall(Math.max(0, guardUntil - this.time.now), () => {
      if (this.actors.get(actor.id) === actor) {
        this.refreshShieldVisual(actor);
      }
    });

    if (actor.kind === "player") {
      this.shellEvents?.onRoundStatusChange?.("Shield broke");
    }

    this.emitLoadout();
    this.emitBotHud();
  }

  private refreshShieldVisual(actor: CombatActor) {
    if (!actor.alive) {
      return;
    }

    actor.view.setShield(actor.loadout.shield >= 1 ? "up" : this.time.now < actor.guardUntil ? "grace" : "none");
  }

  private completeRound(winner: RoundWinner) {
    if (this.roundOver) {
      return;
    }

    this.roundOver = true;
    this.roundActive = false;
    this.botMoveEvent?.remove(false);

    if (hasHumanPlayer(this.currentMode)) {
      if (winner === "player") {
        this.wins += 1;
        this.shellEvents?.onRoundStatusChange?.("Win");
        this.emitAudio("game.victory");
      } else if (winner === "bot") {
        this.losses += 1;
        this.shellEvents?.onRoundStatusChange?.("Down");
        this.emitAudio("game.over");
      } else {
        this.shellEvents?.onRoundStatusChange?.("Draw");
        this.emitAudio("wave.completed");
      }

      this.shellEvents?.onMatchStatsChange?.({ wins: this.wins, losses: this.losses });
    } else if (winner === "draw") {
      this.shellEvents?.onRoundStatusChange?.("Draw");
      this.emitAudio("wave.completed");
    } else if (winner === "bot-a" || winner === "bot-b") {
      const winnerName = this.actors.get(winner)?.profile?.name ?? "Bot";
      this.shellEvents?.onRoundStatusChange?.(`${winnerName} Wins`);
      this.emitAudio("game.victory");
    } else {
      this.shellEvents?.onRoundStatusChange?.("Draw");
      this.emitAudio("wave.completed");
    }

    this.shellEvents?.onRoundComplete?.({
      mode: this.currentMode,
      winner,
      durationMs: Math.round(this.time.now - this.matchStartedAt),
      blocksCleared: this.blocksCleared,
      ...(this.currentStage ? { stageId: this.currentStage.id } : {}),
      ...(this.currentDaily ? { dateKey: this.currentDaily.dateKey } : {})
    });
  }

  private spawnActor(
    id: ActorId,
    tile: GridPoint,
    profile?: BotProfile,
    loadout: ActorLoadout = createInitialLoadout()
  ) {
    const world = this.tileToWorld(tile);
    const kind = id === "player" ? "player" : "bot";
    const character = kind === "player" ? "spark" : profile?.id ?? DEFAULT_BOT_SELECTION["bot-a"];
    const view = new FusebotView(this, character, world.x, world.y, {
      marker: kind === "player" ? "P1" : undefined,
      row: tile.y
    });

    this.actors.set(id, {
      id,
      kind,
      tile,
      view,
      alive: true,
      loadout,
      profile,
      nextMoveAt: this.time.now + 280,
      turn: 0,
      guardUntil: 0
    });
  }

  private startBotAi() {
    this.botMoveEvent?.remove(false);
    this.botMoveEvent = this.time.addEvent({
      delay: BOT_AI_TICK_MS,
      loop: true,
      callback: () => this.moveBots()
    });
  }

  /** A bot sets off its remote bomb once it is clear and a rival is caught, or after its usual fuse. */
  private tryBotDetonation(bot: CombatActor) {
    if (bot.loadout.remote < 1 && !this.activeBombs.some((bomb) => bomb.owner === bot.id && bomb.remote)) {
      return;
    }

    const rivals = Array.from(this.actors.values())
      .filter((actor) => actor.id !== bot.id && actor.alive)
      .map((actor) => actor.tile);
    const id = chooseBotDetonation({
      arena: this.arena,
      owner: bot.id,
      actorTile: bot.tile,
      rivals,
      bombs: this.activeBombs,
      time: this.time.now,
      holdMs: this.botFuseMs
    });
    const bomb = this.activeBombs.find((candidate) => candidate.id === id);

    if (bomb) {
      this.detonateBomb(bomb);
    }
  }

  private moveBots() {
    if (this.roundOver || !this.roundActive) {
      return;
    }

    this.getLiveBots().forEach((bot) => {
      this.tryBotDetonation(bot);

      if (this.time.now < bot.nextMoveAt) {
        return;
      }

      this.executeBotTurn(bot);
      bot.nextMoveAt = this.time.now + this.getBotNextMoveDelay(bot);
    });
  }

  private executeBotTurn(bot: CombatActor) {
    const opponent = this.findOpponentFor(bot);

    if (!opponent || !bot.profile) {
      return;
    }

    const intent = chooseBotTurn({
      arena: this.arena,
      actor: this.toBotActorState(bot),
      opponentTile: opponent.tile,
      bombs: this.getBombThreats(),
      activeBombCount: this.activeBombCount(bot.id),
      blockedTiles: this.getBlockedTiles(bot.id),
      powerups: this.getBotPowerupTargets(),
      decisionSeed: this.getBotDecisionSeed(bot)
    });

    bot.turn += 1;

    if (intent.type === "wait") {
      return;
    }

    if (intent.type === "plant-bomb") {
      const remote = bot.loadout.remote >= 1;
      this.plantBombAt(bot.id, { ...bot.tile }, bot.loadout.blast, plantFuseMs(remote, this.botFuseMs), remote);
      this.shellEvents?.onRoundStatusChange?.("Danger");

      if (intent.moveTo && this.canActorMoveTo(bot, intent.moveTo)) {
        this.moveActorTo(bot, intent.moveTo, this.getBotTweenDuration(bot));
      }

      return;
    }

    if (this.canActorMoveTo(bot, intent.tile)) {
      this.moveActorTo(bot, intent.tile, this.getBotTweenDuration(bot));
    }
  }

  private moveActorTo(actor: CombatActor, tile: GridPoint, duration: number) {
    const from = actor.tile;
    actor.tile = tile;
    const world = this.tileToWorld(tile);
    this.collectPowerupAt(tile, actor.id);
    actor.view.moveTo(world.x, world.y, duration, from.y, tile.y, directionBetween(from, tile));
  }

  private canActorMoveTo(actor: CombatActor, tile: GridPoint) {
    return (
      isWalkable(this.arena, tile) &&
      !this.activeBombAt(tile) &&
      !Array.from(this.actors.values()).some(
        (otherActor) => otherActor.id !== actor.id && otherActor.alive && this.sameTile(otherActor.tile, tile)
      )
    );
  }

  private handleResize() {
    this.drawArena();

    this.actors.forEach((actor) => {
      const world = this.tileToWorld(actor.tile);
      actor.view.setPosition(world.x, world.y, actor.tile.y);
    });

    this.activeBombs.forEach((bomb) => {
      const world = this.tileToWorld(bomb.tile);
      bomb.view.setPosition(world.x, world.y);
    });

    this.dangerOverlay?.clear();
    this.refreshDangerTiles();

    this.activePowerups.forEach((powerup) => {
      const world = this.tileToWorld(powerup.tile);
      powerup.sprite.setPosition(world.x, world.y);
    });
  }

  private activeBombAt(tile: GridPoint) {
    return this.activeBombs.some((bomb) => this.sameTile(bomb.tile, tile));
  }

  private clearRoundObjects() {
    this.botMoveEvent?.remove(false);
    this.clearCountdownEvents();
    this.activeBombs.forEach((bomb) => {
      bomb.timer.destroy();
      bomb.urgentTimer.remove(false);
      bomb.slideTimer?.remove(false);
      bomb.view.destroy();
    });
    this.activeBombs = [];
    this.dangerOverlay?.clear();
    this.activePowerups.forEach((powerup) => powerup.sprite.destroy());
    this.activePowerups.clear();
    this.actors.forEach((actor) => actor.view.destroy());
    this.actors.clear();
    this.fxLayer?.removeAll(true);
  }

  private tileToWorld(tile: GridPoint) {
    return {
      x: this.boardOrigin.x + tile.x * CELL_SIZE + CELL_SIZE / 2,
      y: this.boardOrigin.y + tile.y * CELL_SIZE + CELL_SIZE / 2
    };
  }

  private tileKey(tile: GridPoint) {
    return `${tile.x}:${tile.y}`;
  }

  private activeBombCount(owner: ActorId) {
    return this.activeBombs.filter((bomb) => bomb.owner === owner).length;
  }

  private getBlockedTiles(actorId: ActorId) {
    const actorTiles = Array.from(this.actors.values())
      .filter((actor) => actor.id !== actorId && actor.alive)
      .map((actor) => actor.tile);

    return [...this.activeBombs.map((bomb) => bomb.tile), ...actorTiles];
  }

  // A kicked bomb threatens where it will stop as well as where it is.
  private getBombThreats(): BombThreat[] {
    return slideAwareThreats({ arena: this.arena, fighters: this.getLivingTiles() }, this.activeBombs);
  }

  private getLivingTiles() {
    return Array.from(this.actors.values()).filter((actor) => actor.alive).map((actor) => actor.tile);
  }

  private getSlideBoard() {
    return { arena: this.arena, bombs: this.activeBombs, fighters: this.getLivingTiles() };
  }

  /** A player holding Kick who walks into a bomb sends it sliding and stays put. */
  private tryKickBomb(actor: CombatActor, tile: GridPoint) {
    if (actor.loadout.kick < 1 || !this.activeBombAt(tile)) {
      return false;
    }

    const direction = directionBetween(actor.tile, tile);
    const kick = direction ? tryKick(this.getSlideBoard(), actor.tile, direction, this.time.now) : null;
    const bomb = kick ? this.activeBombs.find((candidate) => candidate.id === kick.bombId) : undefined;

    if (!kick || !bomb) {
      return false;
    }

    bomb.slide = kick.slide;
    bomb.slideTimer = this.time.addEvent({ delay: KICK_STEP_MS, loop: true, callback: () => this.stepBombSlide(bomb) });
    actor.view.bump(tile.x - actor.tile.x, tile.y - actor.tile.y);
    this.emitAudio("weapon.player.fire");
    return true;
  }

  private stepBombSlide(bomb: ActiveBomb) {
    if (!bomb.slide || !this.activeBombs.includes(bomb)) {
      bomb.slideTimer?.remove(false);
      return;
    }

    const moved = slideOnce(this.getSlideBoard(), { ...bomb, slide: bomb.slide });
    const from = bomb.tile;
    bomb.tile = moved.tile;

    if (from.x !== moved.tile.x || from.y !== moved.tile.y) {
      const world = this.tileToWorld(moved.tile);
      bomb.view.slideTo(world.x, world.y, moved.tile.y, KICK_STEP_MS);
    }

    if (moved.stopped) {
      bomb.slide = undefined;
      bomb.slideTimer?.remove(false);
      bomb.slideTimer = undefined;
    }

    this.refreshDangerTiles();
  }

  // Blast zones are hidden by default; the Vision perk, the setting, or watching shows them.
  private refreshDangerTiles() {
    const viewer = this.getBlastZoneViewer();
    this.blastZonesVisible = canSeeBlastZones(viewer);
    this.dangerOverlay?.update(
      visibleDangerTiles({ arena: this.arena, bombs: this.getBombThreats(), ...viewer }),
      (tile) => this.tileToWorld(tile)
    );
  }

  private getBlastZoneViewer() {
    const player = this.actors.get("player");
    const watching = !hasHumanPlayer(this.currentMode) || !player?.alive;

    return {
      viewer: watching ? null : player.loadout,
      alwaysShow: this.shellEvents?.getShowBlastZones?.() ?? false
    };
  }

  // Subtle lens vignette; WebGL only, the Canvas renderer simply skips it.
  private applyCameraFx() {
    const camera = this.cameras.main;

    if (this.game.renderer.type !== Phaser.WEBGL || !camera.postFX) {
      return;
    }

    camera.postFX.clear();
    camera.postFX.addVignette(0.5, 0.5, 0.92, 0.32);
  }

  private getBotPowerupTargets(): BotPowerupTarget[] {
    return Array.from(this.activePowerups.values()).map((powerup) => ({
      tile: powerup.tile,
      type: powerup.type
    }));
  }

  private startRoundCountdown() {
    this.roundActive = false;
    this.botMoveEvent?.remove(false);
    this.clearCountdownEvents();

    COUNTDOWN_LABELS.forEach((label, index) => {
      const event = this.time.delayedCall(index * 650, () => {
        if (this.roundOver) {
          return;
        }

        this.shellEvents?.onRoundStatusChange?.(label);
        this.emitAudio("wave.countdown.tick");
      });

      this.countdownEvents.push(event);
    });

    const startEvent = this.time.delayedCall(COUNTDOWN_LABELS.length * 650, () => {
      if (this.roundOver) {
        return;
      }

      this.roundActive = true;
      this.matchStartedAt = this.time.now;
      this.shellEvents?.onRoundStatusChange?.("Live");
      this.emitAudio("wave.started");
      this.startBotAi();
    });

    this.countdownEvents.push(startEvent);
  }

  private emitLoadout() {
    const player = this.actors.get("player");
    this.shellEvents?.onLoadoutChange?.(player?.loadout ?? createInitialLoadout());
  }

  private emitBotHud() {
    this.shellEvents?.onBotHudChange?.(
      this.getBots().map((bot) => ({
        id: bot.id as BotId,
        name: bot.profile?.name ?? "Bot",
        alive: bot.alive,
        bombs: bot.loadout.bombs,
        blast: bot.loadout.blast,
        speed: bot.loadout.speed,
        perks: heldPerks(bot.loadout)
      }))
    );
  }

  private getPlayerMoveDuration(player: CombatActor) {
    return Math.max(54, 104 - player.loadout.speed * 14);
  }

  private getBotMoveDelay(bot: CombatActor) {
    return Math.round(Math.max(260, BASE_BOT_MOVE_MS - bot.loadout.speed * 70) * this.botMoveScale);
  }

  private getBotNextMoveDelay(bot: CombatActor) {
    return Math.max(
      220,
      this.getBotMoveDelay(bot) + Phaser.Math.Between(-BOT_MOVE_JITTER_MS, BOT_MOVE_JITTER_MS)
    );
  }

  private getBotTweenDuration(bot: CombatActor) {
    return Math.max(90, 180 - bot.loadout.speed * 22);
  }

  private getBotDecisionSeed(bot: CombatActor) {
    return this.roundSeed + bot.turn * 101 + (bot.id === "bot-b" ? 9_973 : 0);
  }

  private getPowerupTexture(powerup: PickupType) {
    return `powerup-${powerup}`;
  }

  private clearCountdownEvents() {
    this.countdownEvents.forEach((event) => event.remove(false));
    this.countdownEvents = [];
  }

  private getBots() {
    return Array.from(this.actors.values()).filter((actor) => actor.kind === "bot");
  }

  private getLiveBots() {
    return this.getBots().filter((bot) => bot.alive);
  }

  private findOpponentFor(actor: CombatActor) {
    if (hasHumanPlayer(this.currentMode)) {
      return actor.kind === "bot" ? this.actors.get("player") : this.getLiveBots()[0];
    }

    return this.getLiveBots().find((bot) => bot.id !== actor.id);
  }

  private toBotActorState(bot: CombatActor): BotActorState {
    return {
      id: bot.id as BotId,
      tile: bot.tile,
      alive: bot.alive,
      loadout: bot.loadout,
      profile: bot.profile ?? BOT_PROFILES[DEFAULT_BOT_SELECTION["bot-a"]],
      turn: bot.turn
    };
  }

  private sameTile(a: GridPoint, b: GridPoint) {
    return a.x === b.x && a.y === b.y;
  }

  private getExplosionAudioEvent(blast: BlastResult): AudioEventName {
    if (blast.clearedBlocks.length >= 2 || blast.tiles.length >= 6) {
      return "explosion.large";
    }

    if (blast.clearedBlocks.length > 0 || blast.tiles.length >= 4) {
      return "explosion.medium";
    }

    return "explosion.small";
  }

  private unlockAudio() {
    void this.audio?.unlock().catch(() => undefined);
  }

  private emitAudio(eventName: AudioEventName) {
    void this.audio?.emit(eventName).catch(() => undefined);
  }

  private setMusicIntensity(intensity: MusicIntensity) {
    void this.audio?.setMusicIntensity(intensity).catch(() => undefined);
  }
}

function directionBetween(from: GridPoint, to: GridPoint): Direction | undefined {
  if (to.x < from.x) {
    return "left";
  }

  if (to.x > from.x) {
    return "right";
  }

  if (to.y < from.y) {
    return "up";
  }

  if (to.y > from.y) {
    return "down";
  }

  return undefined;
}
