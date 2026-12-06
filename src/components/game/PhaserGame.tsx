"use client";

import { useEffect, useRef } from "react";
import type * as Phaser from "phaser";
import type { MusicTrack } from "@/audio";
import type {
  BotHudState,
  RoundCompletePayload,
  TouchControlsLayoutState,
  TouchInputState
} from "@/game/createGame";
import type { GameMode } from "@/game/modes";
import type { Direction } from "@/game/simulation/arena";
import type { BotSelection } from "@/game/simulation/bots";
import type { CampaignStageId } from "@/game/simulation/campaign";
import type { MeasuredBands } from "@/game/simulation/layout";
import type { PlayerLoadout, PowerupDropRates } from "@/game/simulation/powerups";

type Loadout = PlayerLoadout;

// Imperative handle handed to the React HUD so its touch buttons can drive the
// game without GameShell ever touching a Phaser instance (keeps the boundary).
export type TouchControlsApi = {
  setDirection: (direction: Direction | null) => void;
  setMusicEnabled: (enabled: boolean, volume: number) => void;
  setMusicVolume: (volume: number) => void;
  setSfxVolume: (volume: number) => void;
  setMusicTrack: (track: MusicTrack | null) => void;
  previewMusicTrack: (track: MusicTrack | null) => void;
  tapBomb: () => void;
  tapDetonate: () => void;
  requestReset: () => void;
};

type PhaserGameProps = {
  modeCommand: {
    mode: GameMode;
    stageId?: CampaignStageId;
    dateKey?: string;
    sequence: number;
  };
  botSelection: BotSelection;
  versusOverclocked?: boolean;
  showBlastZones?: boolean;
  powerupDropRates: PowerupDropRates;
  touchControlsEnabled?: boolean;
  /** The HUD and touch-control bands the shell measured, so the board fits between them. */
  measuredBands?: MeasuredBands;
  /** The pause screen is open: freeze the round until it closes. */
  paused?: boolean;
  onRoundStatusChange?: (status: string) => void;
  onLoadoutChange?: (loadout: Loadout) => void;
  onBotHudChange?: (bots: BotHudState[]) => void;
  onMatchStatsChange?: (stats: { wins: number; losses: number }) => void;
  onRoundComplete?: (payload: RoundCompletePayload) => void;
  onRegisterTouchControls?: (api: TouchControlsApi | null) => void;
};

export function PhaserGame({
  modeCommand,
  botSelection,
  versusOverclocked = false,
  showBlastZones = false,
  powerupDropRates,
  touchControlsEnabled = false,
  measuredBands,
  paused = false,
  onRoundStatusChange,
  onLoadoutChange,
  onBotHudChange,
  onMatchStatsChange,
  onRoundComplete,
  onRegisterTouchControls
}: PhaserGameProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<Phaser.Game | null>(null);
  const initialModeRef = useRef(modeCommand.mode);
  const campaignStageRef = useRef<CampaignStageId | null>(modeCommand.stageId ?? null);
  const dailyDateKeyRef = useRef<string | null>(modeCommand.dateKey ?? null);
  const roundStatusChangeRef = useRef(onRoundStatusChange);
  const loadoutChangeRef = useRef(onLoadoutChange);
  const botHudChangeRef = useRef(onBotHudChange);
  const matchStatsChangeRef = useRef(onMatchStatsChange);
  const roundCompleteRef = useRef(onRoundComplete);
  const registerTouchControlsRef = useRef(onRegisterTouchControls);
  const powerupDropRatesRef = useRef(powerupDropRates);
  const botSelectionRef = useRef(botSelection);
  const versusOverclockedRef = useRef(versusOverclocked);
  const showBlastZonesRef = useRef(showBlastZones);
  const touchControlsEnabledRef = useRef(touchControlsEnabled);
  const pausedRef = useRef(paused);
  // Bands are usually measured before the async Phaser import finishes, so the
  // game reads the latest value when it is created rather than waiting for a change.
  const measuredBandsRef = useRef(measuredBands);

  useEffect(() => {
    botSelectionRef.current = botSelection;
    versusOverclockedRef.current = versusOverclocked;
    showBlastZonesRef.current = showBlastZones;
    powerupDropRatesRef.current = powerupDropRates;
    touchControlsEnabledRef.current = touchControlsEnabled;
    roundStatusChangeRef.current = onRoundStatusChange;
    loadoutChangeRef.current = onLoadoutChange;
    botHudChangeRef.current = onBotHudChange;
    matchStatsChangeRef.current = onMatchStatsChange;
    roundCompleteRef.current = onRoundComplete;
    registerTouchControlsRef.current = onRegisterTouchControls;
  }, [
    botSelection,
    onBotHudChange,
    onLoadoutChange,
    onMatchStatsChange,
    onRoundComplete,
    onRegisterTouchControls,
    onRoundStatusChange,
    powerupDropRates,
    showBlastZones,
    touchControlsEnabled,
    versusOverclocked
  ]);

  // Declared before the mode-change effect so a restart from the pause screen
  // resumes the scene first and the new round starts on a running clock.
  useEffect(() => {
    pausedRef.current = paused;
    gameRef.current?.registry.set("paused", paused);
  }, [paused]);

  useEffect(() => {
    // Set before the emit: ArenaScene pulls the stage or day when the new round starts.
    campaignStageRef.current = modeCommand.stageId ?? null;
    dailyDateKeyRef.current = modeCommand.dateKey ?? null;

    if (!gameRef.current) {
      return;
    }

    gameRef.current.registry.set("gameMode", modeCommand.mode);
    gameRef.current.events.emit("mode-change", modeCommand.mode);
  }, [modeCommand.mode, modeCommand.sequence, modeCommand.stageId, modeCommand.dateKey]);

  useEffect(() => {
    let isMounted = true;

    async function mountGame() {
      const { createGame } = await import("@/game/createGame");

      if (!hostRef.current || !isMounted || gameRef.current) {
        return;
      }

      const game = createGame({
        parent: hostRef.current,
        initialMode: initialModeRef.current,
        touchControlsEnabled: touchControlsEnabledRef.current,
        paused: pausedRef.current,
        events: {
          onRoundStatusChange: (status) => roundStatusChangeRef.current?.(status),
          onLoadoutChange: (loadout) => loadoutChangeRef.current?.(loadout),
          onBotHudChange: (bots) => botHudChangeRef.current?.(bots),
          onMatchStatsChange: (stats) => matchStatsChangeRef.current?.(stats),
          onRoundComplete: (payload) => roundCompleteRef.current?.(payload),
          getPowerupDropRates: () => powerupDropRatesRef.current,
          getBotSelection: () => botSelectionRef.current,
          getCampaignStage: () => campaignStageRef.current,
          getDailyDateKey: () => dailyDateKeyRef.current,
          getVersusOverclock: () => versusOverclockedRef.current,
          getShowBlastZones: () => showBlastZonesRef.current
        }
      });
      gameRef.current = game;
      const layout = game.registry.get("touchControlsLayout") as TouchControlsLayoutState | undefined;
      if (layout) {
        layout.measured = measuredBandsRef.current;
      }

      registerTouchControlsRef.current?.({
        setDirection: (direction) => {
          const touchInput = game.registry.get("touchInput") as TouchInputState | undefined;
          if (touchInput) {
            touchInput.dir = direction;
          }
        },
        setMusicEnabled: (enabled, volume) => {
          const audio = game.registry.get("audio") as {
            setMusicEnabled?: (nextEnabled: boolean, nextVolume: number) => void;
          } | undefined;
          audio?.setMusicEnabled?.(enabled, volume);
        },
        setMusicVolume: (volume) => {
          const audio = game.registry.get("audio") as { setMusicVolume?: (nextVolume: number) => void } | undefined;
          audio?.setMusicVolume?.(volume);
        },
        setSfxVolume: (volume) => {
          const audio = game.registry.get("audio") as { setSfxVolume?: (nextVolume: number) => void } | undefined;
          audio?.setSfxVolume?.(volume);
        },
        setMusicTrack: (track) => {
          const audio = game.registry.get("audio") as
            | { setActiveTrack?: (nextTrack: MusicTrack | null) => void }
            | undefined;
          audio?.setActiveTrack?.(track);
        },
        previewMusicTrack: (track) => {
          const audio = game.registry.get("audio") as
            | { previewTrack?: (nextTrack: MusicTrack) => void; stopPreview?: () => void }
            | undefined;
          if (track) {
            audio?.previewTrack?.(track);
          } else {
            audio?.stopPreview?.();
          }
        },
        tapBomb: () => game.events.emit("touch-bomb"),
        tapDetonate: () => game.events.emit("touch-detonate"),
        requestReset: () => game.events.emit("touch-reset")
      });
    }

    mountGame();

    return () => {
      isMounted = false;
      registerTouchControlsRef.current?.(null);
      const audio = gameRef.current?.registry.get("audio") as { dispose?: () => Promise<void> } | undefined;
      void audio?.dispose?.();
      gameRef.current?.destroy(true);
      gameRef.current = null;
    };
  }, []);

  useEffect(() => {
    measuredBandsRef.current = measuredBands;
    const game = gameRef.current;
    const host = hostRef.current;

    if (!game || !host) {
      return;
    }

    const layout = game.registry.get("touchControlsLayout") as TouchControlsLayoutState | undefined;
    if (layout) {
      layout.enabled = touchControlsEnabled;
      layout.measured = measuredBands;
    } else {
      game.registry.set("touchControlsLayout", {
        enabled: touchControlsEnabled,
        measured: measuredBands
      } satisfies TouchControlsLayoutState);
    }

    // scale.resize fires the RESIZE event ArenaScene re-frames the board on.
    const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
    game.scale.resize(host.clientWidth, visibleHeight);
  }, [touchControlsEnabled, measuredBands]);

  // Keep the layout + Phaser canvas sized to the VISIBLE viewport. iOS Safari's
  // 100vh includes the area behind the dynamic toolbars and does not fire a
  // window "resize" when the toolbar shows/hides — only visualViewport does — so
  // we sync an --app-height var (consumed by .app-frame) and force Phaser to
  // re-fit. scale.resize dispatches the RESIZE event ArenaScene.handleResize uses.
  useEffect(() => {
    let frame = 0;

    const syncViewport = () => {
      const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
      document.documentElement.style.setProperty("--app-height", `${visibleHeight}px`);

      const game = gameRef.current;
      const host = hostRef.current;
      if (game && host) {
        game.scale.resize(host.clientWidth, visibleHeight);
      }
    };

    const onViewportChange = () => {
      // Coalesce rapid toolbar/scroll events into one re-fit per frame.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncViewport);
    };

    syncViewport();

    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", onViewportChange);
    viewport?.addEventListener("scroll", onViewportChange);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("orientationchange", onViewportChange);

    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", onViewportChange);
      viewport?.removeEventListener("scroll", onViewportChange);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("orientationchange", onViewportChange);
    };
  }, []);

  return <div ref={hostRef} className="game-canvas-host" />;
}
