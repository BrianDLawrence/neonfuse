"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import {
  CampaignResultPanel,
  CampaignScreen,
  formatClock,
  type CampaignRoundResult
} from "./CampaignScreen";
import { DailyResultPanel, DailyScreen, dailyOpponentLabel, type DailyRoundResult } from "./DailyScreen";
import { DuelGame } from "./DuelGame";
import { VersusScreen } from "./VersusScreen";
import { FusebotPortrait } from "./FusebotPortrait";
import { RoundBanner } from "./RoundBanner";
import { ShellMenu } from "./ShellMenu";
import { DiscordPartyScreen } from "./DiscordPartyScreen";
import { PhaserGame, type TouchControlsApi } from "./PhaserGame";
import { HighScoresScreen, type RoundScoreResult } from "./HighScoresScreen";
import { HowToPlayScreen } from "./HowToPlayScreen";
import { TitleScreen } from "./TitleScreen";
import { MusicScreen } from "./MusicScreen";
import {
  ProfileAvatar,
  ProfileScreen,
  type ProfileSyncStatus
} from "./ProfileScreen";
import type { PlayerTitleId } from "@/game/simulation/progression";
import { BUILTIN_MUSIC_TRACKS } from "@/audio/musicTracks";
import type { MusicTrack } from "@/audio/types";
import type { BotHudState, RoundCompletePayload } from "@/game/createGame";
import { DEFAULT_GAME_MODE, hasHumanPlayer, type GameMode } from "@/game/modes";
import type { MeasuredBands } from "@/game/simulation/layout";
import {
  EMPTY_CAMPAIGN_PROGRESS,
  applyStageResult,
  getCampaignStage,
  getStageOpponents,
  sanitizeCampaignProgress,
  type CampaignProgress,
  type CampaignStageId
} from "@/game/simulation/campaign";
import {
  EMPTY_DAILY_PROGRESS,
  applyDailyWin,
  getCurrentStreak,
  getDailyChallenge,
  isDailyCleared,
  sanitizeDailyProgress,
  utcDateKey,
  type DailyProgress
} from "@/game/simulation/daily";
import { selectVersusOpponent } from "@/game/simulation/versus";
import { calculateRoundScore } from "@/game/simulation/scoring";
import { fetchWithActivityRenewal, type ActivityAuth } from "@/lib/activity-session-renewal";
import { authenticatedHeaders } from "@/lib/authenticated-headers";
import {
  CAMPAIGN_PROGRESS_STORAGE_KEY,
  DAILY_PROGRESS_STORAGE_KEY,
  MUSIC_TRACK_STORAGE_KEY,
  VISITOR_STORAGE_KEY,
  readHowToPlaySeen,
  readShowBlastZones,
  writeHowToPlaySeen,
  writeShowBlastZones
} from "@/lib/client-storage";
import type { HighScoreEntry } from "@/lib/leaderboard";
import {
  DEFAULT_PROFILE_PREFERENCES,
  type PlayerProfile,
  type ProfilePreferences
} from "@/lib/player-profile-types";
import type { Direction } from "@/game/simulation/arena";
import {
  BOT_PROFILE_ORDER,
  BOT_PROFILES,
  DEFAULT_BOT_SELECTION,
  type BotId,
  type BotProfile,
  type BotProfileId,
  type BotSelection
} from "@/game/simulation/bots";
import {
  DEFAULT_POWERUP_DROP_RATES,
  heldPerks,
  type PlayerLoadout,
  type PowerupDropRates,
  type PowerupType,
  type SpecialPowerupType
} from "@/game/simulation/powerups";
import { PerkIcons, PerksChip } from "./PerksChip";

const POWERUP_CONTROLS: Array<{
  type: PowerupType;
  label: string;
  iconClass: string;
}> = [
  { type: "bomb", label: "Bomb", iconClass: "stat-icon-bomb" },
  { type: "blast", label: "Blast", iconClass: "stat-icon-blast" },
  { type: "speed", label: "Speed", iconClass: "stat-icon-speed" }
];

// Let the KO / Knocked out banner land before the results dialog covers the arena.
const RESULTS_DIALOG_DELAY_MS = 1400;

const BOT_SLOTS: Array<{ id: BotId; label: string }> = [
  { id: "bot-a", label: "Slot A" },
  { id: "bot-b", label: "Slot B" }
];

const TOUCH_DIRECTIONS: Array<{ dir: Direction; label: string; glyph: string }> = [
  { dir: "up", label: "Move up", glyph: "▲" },
  { dir: "left", label: "Move left", glyph: "◀" },
  { dir: "right", label: "Move right", glyph: "▶" },
  { dir: "down", label: "Move down", glyph: "▼" }
];

const AUDIO_CONTROLS: Array<{
  type: "music" | "sfx";
  label: string;
  iconClass: string;
}> = [
  { type: "music", label: "Music", iconClass: "stat-icon-music" },
  { type: "sfx", label: "SFX", iconClass: "stat-icon-sfx" }
];

function readStoredMusicTrack(): MusicTrack | null {
  try {
    const stored = window.localStorage.getItem(MUSIC_TRACK_STORAGE_KEY);
    return stored ? (JSON.parse(stored) as MusicTrack) : null;
  } catch {
    return null;
  }
}

function readStoredCampaignProgress(): CampaignProgress {
  try {
    const stored = window.localStorage.getItem(CAMPAIGN_PROGRESS_STORAGE_KEY);
    return stored ? sanitizeCampaignProgress(JSON.parse(stored)) : EMPTY_CAMPAIGN_PROGRESS;
  } catch {
    return EMPTY_CAMPAIGN_PROGRESS;
  }
}

// Mirror for offline and Mongo-less play; the server-derived value wins when it loads.
function writeStoredCampaignProgress(progress: CampaignProgress) {
  try {
    window.localStorage.setItem(CAMPAIGN_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Progress still applies for this session when storage is unavailable.
  }
}

function readStoredDailyProgress(): DailyProgress {
  try {
    const stored = window.localStorage.getItem(DAILY_PROGRESS_STORAGE_KEY);
    return stored ? sanitizeDailyProgress(JSON.parse(stored)) : EMPTY_DAILY_PROGRESS;
  } catch {
    return EMPTY_DAILY_PROGRESS;
  }
}

// Same mirror as campaign progress: the server-derived streak wins when it loads.
function writeStoredDailyProgress(progress: DailyProgress) {
  try {
    window.localStorage.setItem(DAILY_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // The streak still applies for this session when storage is unavailable.
  }
}

/** Today's Daily Fuse day. The day is UTC so every player shares one challenge. */
function readTodayKey() {
  return utcDateKey(new Date());
}

function createVisitorId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }

  const tail = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.slice(0, 12).padEnd(12, "0");
  return `00000000-0000-4000-8000-${tail}`;
}

function readOrCreateVisitorId() {
  try {
    const stored = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    if (stored) {
      return stored;
    }

    const visitorId = createVisitorId();
    window.localStorage.setItem(VISITOR_STORAGE_KEY, visitorId);
    return visitorId;
  } catch {
    return createVisitorId();
  }
}

function useTouchControlsEnabled() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia?.("(hover: none) and (pointer: coarse)");

    if (!mediaQuery) {
      return;
    }

    const syncTouchControls = () => setEnabled(mediaQuery.matches);
    syncTouchControls();

    mediaQuery.addEventListener("change", syncTouchControls);
    return () => mediaQuery.removeEventListener("change", syncTouchControls);
  }, []);

  return enabled;
}

// A little air between the board and the HUD or the D-pad.
const BAND_GAP_PX = 6;

/**
 * Measures how far the HUD reaches down from the top and how far the touch
 * controls reach up from the bottom, so the arena fits the board between them
 * whatever the chips wrap to, the D-pad's size or the phone's safe areas. The
 * D-pad band is remembered while no D-pad shows (Bot Skirmish), so the board
 * keeps its size from mode to mode.
 */
function useMeasuredBands(active: boolean, controlsKey: string) {
  const frameRef = useRef<HTMLElement | null>(null);
  const hudTopRef = useRef<HTMLDivElement | null>(null);
  const matchActionsRef = useRef<HTMLElement | null>(null);
  const touchControlsRef = useRef<HTMLElement | null>(null);
  const lastBottomRef = useRef<number | undefined>(undefined);
  const [bands, setBands] = useState<MeasuredBands | undefined>(undefined);

  useEffect(() => {
    const frame = frameRef.current;

    if (!active || !frame || typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const measure = () => {
      const frameRect = frame.getBoundingClientRect();
      const visible = (element: Element | null) => {
        const rect = element?.getBoundingClientRect();
        return rect && rect.width > 0 && rect.height > 0 ? rect : null;
      };
      // The HUD band ends at the lowest top-anchored element: the chips, or the
      // menu corner when it sits at the top (phones).
      const topEdges = [visible(hudTopRef.current), visible(matchActionsRef.current)]
        .filter((rect): rect is DOMRect => rect !== null && rect.top - frameRect.top < frameRect.height / 2)
        .map((rect) => rect.bottom - frameRect.top);
      const touchChildren = Array.from(touchControlsRef.current?.children ?? []);
      const pad = visible(touchControlsRef.current?.querySelector(".touch-pad") ?? null);
      const controlTops = touchChildren
        .map((child) => visible(child))
        .filter((rect): rect is DOMRect => rect !== null)
        .map((rect) => frameRect.bottom - rect.top);

      if (pad && controlTops.length > 0) {
        lastBottomRef.current = Math.ceil(Math.max(...controlTops) + BAND_GAP_PX);
      }

      const top = topEdges.length > 0 ? Math.ceil(Math.max(...topEdges) + BAND_GAP_PX) : undefined;
      const bottom = lastBottomRef.current;
      setBands((current) => (current?.top === top && current?.bottom === bottom ? current : { top, bottom }));
    };

    const observer = new ResizeObserver(measure);
    for (const element of [frame, hudTopRef.current, matchActionsRef.current, touchControlsRef.current]) {
      if (element) observer.observe(element);
    }
    for (const child of Array.from(touchControlsRef.current?.children ?? [])) observer.observe(child);
    measure();

    return () => observer.disconnect();
  }, [active, controlsKey]);

  return { bands, frameRef, hudTopRef, matchActionsRef, touchControlsRef };
}

export function GameShell({
  accountName,
  activityAuth,
  activityParticipantCount,
  connectionLabel,
  onInviteFriends,
  onSignOut
}: Readonly<{
  accountName: string;
  activityAuth?: ActivityAuth;
  activityParticipantCount?: number;
  connectionLabel?: string;
  onInviteFriends?: () => Promise<void>;
  onSignOut: () => Promise<void>;
}>) {
  // A friend match replaces the shell: the two-seat duel or the four-fighter Party Brawl.
  const [friendMatch, setFriendMatch] = useState<"duel" | "party" | null>(null);
  // The title screen shows until a mode is picked; only then does the arena mount and a round start.
  const [inArena, setInArena] = useState(false);
  const [roundStatus, setRoundStatus] = useState("Warmup");
  const [bombs, setBombs] = useState(1);
  const [blast, setBlast] = useState(2);
  const [speed, setSpeed] = useState(1);
  const [perks, setPerks] = useState<SpecialPowerupType[]>([]);
  const [wins, setWins] = useState(0);
  const [losses, setLosses] = useState(0);
  const [botHud, setBotHud] = useState<BotHudState[]>([]);
  const [modeCommand, setModeCommand] = useState<{
    mode: GameMode;
    stageId?: CampaignStageId;
    dateKey?: string;
    sequence: number;
  }>({
    mode: DEFAULT_GAME_MODE,
    sequence: 0
  });
  const [powerupDropRates, setPowerupDropRates] = useState<PowerupDropRates>(DEFAULT_POWERUP_DROP_RATES);
  const [botSelection, setBotSelection] = useState<BotSelection>(DEFAULT_BOT_SELECTION);
  const [selectedBotInfo, setSelectedBotInfo] = useState<BotProfileId>(DEFAULT_BOT_SELECTION["bot-a"]);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  // "first-visit" opens by itself over the title screen.
  const [howToPlay, setHowToPlay] = useState<"closed" | "first-visit" | "menu">("closed");
  const [isBotLabOpen, setIsBotLabOpen] = useState(false);
  const [isMusicOpen, setIsMusicOpen] = useState(false);
  const [isHighScoresOpen, setIsHighScoresOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isPartyOpen, setIsPartyOpen] = useState(false);
  const [isCampaignOpen, setIsCampaignOpen] = useState(false);
  const [isVersusOpen, setIsVersusOpen] = useState(false);
  // Session-only: the stored preference stays the plain slot A bot.
  const [versusOverclocked, setVersusOverclocked] = useState(false);
  const [showBlastZones, setShowBlastZones] = useState(false);
  const [campaignProgress, setCampaignProgress] = useState<CampaignProgress>(EMPTY_CAMPAIGN_PROGRESS);
  const [campaignResult, setCampaignResult] = useState<CampaignRoundResult | null>(null);
  const [isDailyOpen, setIsDailyOpen] = useState(false);
  const [todayKey, setTodayKey] = useState<string | null>(null);
  const [dailyProgress, setDailyProgress] = useState<DailyProgress>(EMPTY_DAILY_PROGRESS);
  const [dailyResult, setDailyResult] = useState<DailyRoundResult | null>(null);
  const [visitorId, setVisitorId] = useState<string | null>(null);
  const [scoreResult, setScoreResult] = useState<RoundScoreResult | null>(null);
  const [playerProfile, setPlayerProfile] = useState<PlayerProfile | null>(null);
  const [profileSyncStatus, setProfileSyncStatus] = useState<ProfileSyncStatus>("loading");
  const [musicEnabled, setMusicEnabled] = useState(DEFAULT_PROFILE_PREFERENCES.musicEnabled);
  const [musicVolume, setMusicVolume] = useState(DEFAULT_PROFILE_PREFERENCES.musicVolume);
  const [sfxVolume, setSfxVolume] = useState(DEFAULT_PROFILE_PREFERENCES.sfxVolume);
  const [selectedTrack, setSelectedTrack] = useState<MusicTrack | null>(null);
  const touchApiRef = useRef<TouchControlsApi | null>(null);
  const resultsTimerRef = useRef<number | null>(null);
  const musicEnabledRef = useRef(musicEnabled);
  const musicVolumeRef = useRef(musicVolume);
  const sfxVolumeRef = useRef(sfxVolume);
  const selectedTrackRef = useRef(selectedTrack);
  const visitorIdRef = useRef<string | null>(null);
  const campaignProgressRef = useRef<CampaignProgress>(EMPTY_CAMPAIGN_PROGRESS);
  const dailyProgressRef = useRef<DailyProgress>(EMPTY_DAILY_PROGRESS);
  const profileSaveSequenceRef = useRef(0);
  const selectedBotProfile = BOT_PROFILES[selectedBotInfo];
  const touchControlsEnabled = useTouchControlsEnabled();
  // Re-measure when the touch controls change shape: the D-pad comes and goes
  // with the player, and Remote adds a Detonate button.
  const { bands: measuredBands, frameRef, hudTopRef, matchActionsRef, touchControlsRef } = useMeasuredBands(
    inArena,
    `${hasHumanPlayer(modeCommand.mode)}:${perks.includes("remote")}`
  );

  useEffect(() => {
    visitorIdRef.current = visitorId;
  }, [visitorId]);

  useEffect(() => {
    musicEnabledRef.current = musicEnabled;
  }, [musicEnabled]);

  useEffect(() => {
    musicVolumeRef.current = musicVolume;
  }, [musicVolume]);

  useEffect(() => {
    sfxVolumeRef.current = sfxVolume;
  }, [sfxVolume]);

  useEffect(() => {
    selectedTrackRef.current = selectedTrack;
  }, [selectedTrack]);

  useEffect(
    () => () => {
      if (resultsTimerRef.current !== null) {
        window.clearTimeout(resultsTimerRef.current);
      }
    },
    []
  );

  // Local storage remains the immediate fallback while the signed-in profile loads.
  useEffect(() => {
    const storedProgress = readStoredCampaignProgress();
    campaignProgressRef.current = storedProgress;
    setCampaignProgress(storedProgress);

    const storedDaily = readStoredDailyProgress();
    dailyProgressRef.current = storedDaily;
    setDailyProgress(storedDaily);
    setTodayKey(readTodayKey());

    setShowBlastZones(readShowBlastZones());

    if (!readHowToPlaySeen()) {
      setHowToPlay("first-visit");
    }

    const stored = readStoredMusicTrack();

    if (stored) {
      setSelectedTrack(stored);
      selectedTrackRef.current = stored;
    }
  }, []);

  const closeHowToPlay = useCallback(() => {
    writeHowToPlaySeen();
    setHowToPlay("closed");
  }, []);

  useEffect(() => {
    if (
      howToPlay === "closed" &&
      !isAdminOpen &&
      !isBotLabOpen &&
      !isHighScoresOpen &&
      !isMusicOpen &&
      !isProfileOpen &&
      !isPartyOpen &&
      !isCampaignOpen &&
      !isVersusOpen &&
      !campaignResult &&
      !isDailyOpen &&
      !dailyResult
    ) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsCampaignOpen(false);
        setIsVersusOpen(false);
        setCampaignResult(null);
        setIsDailyOpen(false);
        setDailyResult(null);
        setIsAdminOpen(false);
        setIsBotLabOpen(false);
        setIsMusicOpen(false);
        setIsHighScoresOpen(false);
        setIsProfileOpen(false);
        setIsPartyOpen(false);

        if (howToPlay !== "closed") {
          closeHowToPlay();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    campaignResult,
    closeHowToPlay,
    dailyResult,
    howToPlay,
    isAdminOpen,
    isBotLabOpen,
    isCampaignOpen,
    isDailyOpen,
    isHighScoresOpen,
    isMusicOpen,
    isPartyOpen,
    isProfileOpen,
    isVersusOpen
  ]);

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      try {
        const response = await fetch("/api/profile", {
          headers: authenticatedHeaders(activityAuth?.getToken())
        });
        const payload = (await response.json()) as {
          ok?: boolean;
          created?: boolean;
          profile?: PlayerProfile;
          campaign?: unknown;
          daily?: unknown;
          error?: string;
        };

        if (!response.ok || !payload.ok || !payload.profile) {
          throw new Error(payload.error ?? "Profile sync unavailable");
        }

        let profile = payload.profile;
        const localTrack = readStoredMusicTrack();

        if (payload.created && !profile.preferences.selectedTrackId && localTrack) {
          const migrationResponse = await fetch("/api/profile", {
            method: "PATCH",
            headers: authenticatedHeaders(activityAuth?.getToken(), { "Content-Type": "application/json" }),
            body: JSON.stringify({ preferences: { selectedTrackId: localTrack.id } })
          });
          const migrationPayload = (await migrationResponse.json()) as {
            ok?: boolean;
            profile?: PlayerProfile;
          };

          if (migrationResponse.ok && migrationPayload.ok && migrationPayload.profile) {
            profile = migrationPayload.profile;
          }
        }

        if (!active) {
          return;
        }

        setPlayerProfile(profile);
        setProfileSyncStatus("saved");

        if (payload.campaign) {
          const serverProgress = sanitizeCampaignProgress(payload.campaign);
          campaignProgressRef.current = serverProgress;
          setCampaignProgress(serverProgress);
          writeStoredCampaignProgress(serverProgress);
        }

        if (payload.daily) {
          const serverDaily = sanitizeDailyProgress(payload.daily);
          dailyProgressRef.current = serverDaily;
          setDailyProgress(serverDaily);
          writeStoredDailyProgress(serverDaily);
        }
        setMusicEnabled(profile.preferences.musicEnabled);
        setMusicVolume(profile.preferences.musicVolume);
        setSfxVolume(profile.preferences.sfxVolume);
        setBotSelection(profile.preferences.botSelection);
        setSelectedBotInfo(profile.preferences.botSelection["bot-a"]);
        musicEnabledRef.current = profile.preferences.musicEnabled;
        musicVolumeRef.current = profile.preferences.musicVolume;
        sfxVolumeRef.current = profile.preferences.sfxVolume;
        touchApiRef.current?.setMusicEnabled(
          profile.preferences.musicEnabled,
          profile.preferences.musicVolume / 10
        );
        touchApiRef.current?.setSfxVolume(profile.preferences.sfxVolume / 10);

        const selectedTrackId = profile.preferences.selectedTrackId;

        if (!selectedTrackId) {
          return;
        }

        let track = localTrack?.id === selectedTrackId ? localTrack : null;
        track ??= BUILTIN_MUSIC_TRACKS.find((candidate) => candidate.id === selectedTrackId) ?? null;

        if (!track) {
          try {
            const tracksResponse = await fetch("/api/music/tracks");
            const tracksPayload = (await tracksResponse.json()) as { tracks?: MusicTrack[] };
            track = tracksPayload.tracks?.find((candidate) => candidate.id === selectedTrackId) ?? null;
          } catch {
            // The profile itself is still synced even if a custom track is unavailable.
          }
        }

        if (active && track) {
          setSelectedTrack(track);
          selectedTrackRef.current = track;
          touchApiRef.current?.setMusicTrack(track);
          try {
            window.localStorage.setItem(MUSIC_TRACK_STORAGE_KEY, JSON.stringify(track));
          } catch {
            // Profile storage remains the source of truth when local storage is unavailable.
          }
        }
      } catch {
        if (active) {
          setProfileSyncStatus("offline");
        }
      }
    }

    void loadProfile();
    return () => {
      active = false;
    };
  }, [activityAuth]);

  useEffect(() => {
    const nextVisitorId = readOrCreateVisitorId();
    setVisitorId(nextVisitorId);
    visitorIdRef.current = nextVisitorId;

    async function registerVisitor() {
      try {
        const response = await fetch("/api/visitors", {
          method: "POST",
          headers: authenticatedHeaders(activityAuth?.getToken(), {
            "Content-Type": "application/json"
          }),
          body: JSON.stringify({ visitorId: nextVisitorId })
        });
        const payload = (await response.json()) as { visitorId?: string };

        if (payload.visitorId && payload.visitorId !== nextVisitorId) {
          setVisitorId(payload.visitorId);
          visitorIdRef.current = payload.visitorId;
          window.localStorage.setItem(VISITOR_STORAGE_KEY, payload.visitorId);
        }
      } catch {
        // Anonymous tracking should never block local play.
      }
    }

    void registerVisitor();
  }, [activityAuth]);

  const persistProfilePreferences = useCallback(
    async (preferences: Partial<ProfilePreferences>) => {
      const sequence = ++profileSaveSequenceRef.current;
      setProfileSyncStatus("saving");
      setPlayerProfile((current) =>
        current
          ? {
              ...current,
              preferences: { ...current.preferences, ...preferences }
            }
          : current
      );

      try {
        const response = await fetch("/api/profile", {
          method: "PATCH",
          headers: authenticatedHeaders(activityAuth?.getToken(), { "Content-Type": "application/json" }),
          body: JSON.stringify({ preferences })
        });
        const payload = (await response.json()) as {
          ok?: boolean;
          profile?: PlayerProfile;
        };
        const savedProfile = payload.profile;

        if (!response.ok || !payload.ok || !savedProfile) {
          throw new Error("Profile sync failed");
        }

        if (profileSaveSequenceRef.current === sequence) {
          setPlayerProfile((current) => ({
            ...savedProfile,
            stats: current?.stats ?? savedProfile.stats
          }));
          setProfileSyncStatus("saved");
        }
      } catch {
        if (profileSaveSequenceRef.current === sequence) {
          setProfileSyncStatus("offline");
        }
      }
    },
    [activityAuth]
  );

  const persistEquippedTitle = useCallback(
    async (equippedTitle: PlayerTitleId) => {
      const sequence = ++profileSaveSequenceRef.current;
      const previousTitle = playerProfile?.progression.equippedTitle;
      setProfileSyncStatus("saving");
      setPlayerProfile((current) =>
        current
          ? {
              ...current,
              progression: { ...current.progression, equippedTitle }
            }
          : current
      );

      try {
        const response = await fetch("/api/profile", {
          method: "PATCH",
          headers: authenticatedHeaders(activityAuth?.getToken(), { "Content-Type": "application/json" }),
          body: JSON.stringify({ equippedTitle })
        });
        const payload = (await response.json()) as { ok?: boolean; profile?: PlayerProfile };

        if (!response.ok || !payload.ok || !payload.profile) {
          throw new Error("Title sync failed");
        }

        if (profileSaveSequenceRef.current === sequence) {
          setPlayerProfile(payload.profile);
          setProfileSyncStatus("saved");
        }
      } catch {
        if (profileSaveSequenceRef.current === sequence) {
          setPlayerProfile((current) =>
            current && previousTitle
              ? {
                  ...current,
                  progression: { ...current.progression, equippedTitle: previousTitle }
                }
              : current
          );
          setProfileSyncStatus("offline");
        }
      }
    },
    [activityAuth, playerProfile?.progression.equippedTitle]
  );

  const handleLoadoutChange = useCallback((loadout: PlayerLoadout) => {
    setBombs(loadout.bombs);
    setBlast(loadout.blast);
    setSpeed(loadout.speed);
    setPerks((current) => {
      const next = heldPerks(loadout);
      return next.join() === current.join() ? current : next;
    });
  }, []);
  const handleMatchStatsChange = useCallback(
    ({ wins: nextWins, losses: nextLosses }: { wins: number; losses: number }) => {
      setWins(nextWins);
      setLosses(nextLosses);
    },
    []
  );
  const handlePowerupRateChange = useCallback((type: PowerupType, value: number) => {
    setPowerupDropRates((currentRates) => ({
      ...currentRates,
      [type]: value
    }));
  }, []);
  const handleBotLabLinkClick = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    setIsBotLabOpen(true);
  }, []);
  const handleMusicLinkClick = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    setIsMusicOpen(true);
  }, []);
  const handleHighScoresLinkClick = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    setIsHighScoresOpen(true);
  }, []);
  const handleBotSelectionChange = useCallback((slot: BotId, profileId: BotProfileId) => {
    setBotSelection((currentSelection) => ({
      ...currentSelection,
      [slot]: profileId
    }));
    const nextSelection = { ...botSelection, [slot]: profileId };
    void persistProfilePreferences({ botSelection: nextSelection });
    setSelectedBotInfo(profileId);
  }, [botSelection, persistProfilePreferences]);
  const handleModeStart = useCallback(
    (mode: GameMode, { stageId, dateKey }: { stageId?: CampaignStageId; dateKey?: string } = {}) => {
      if (resultsTimerRef.current !== null) {
        window.clearTimeout(resultsTimerRef.current);
        resultsTimerRef.current = null;
      }
      setIsCampaignOpen(false);
      setIsVersusOpen(false);
      setCampaignResult(null);
      setIsDailyOpen(false);
      setDailyResult(null);
      setModeCommand((currentCommand) => ({
        mode,
        stageId: mode === "campaign" ? stageId : undefined,
        dateKey: mode === "daily" ? dateKey : undefined,
        sequence: currentCommand.sequence + 1
      }));
      setRoundStatus("Warmup");
      setInArena(true);
    },
    []
  );
  // Unmounting the arena ends the round; nothing plays on behind the title screen.
  const handleReturnToMenu = useCallback(() => {
    if (resultsTimerRef.current !== null) {
      window.clearTimeout(resultsTimerRef.current);
      resultsTimerRef.current = null;
    }
    setCampaignResult(null);
    setDailyResult(null);
    setRoundStatus("Warmup");
    setInArena(false);
  }, []);
  const handleLeaveFriendMatch = useCallback(() => {
    setFriendMatch(null);
    setInArena(false);
  }, []);
  const handleCampaignStageStart = useCallback(
    (stageId: CampaignStageId) => handleModeStart("campaign", { stageId }),
    [handleModeStart]
  );
  const handleDailyStart = useCallback(
    (dateKey: string) => handleModeStart("daily", { dateKey }),
    [handleModeStart]
  );
  const handleOpenDaily = useCallback(() => {
    // Re-read the day on open, so a tab left open past midnight UTC moves on.
    setTodayKey(readTodayKey());
    setDailyResult(null);
    setIsDailyOpen(true);
  }, []);
  const handleVersusFight = useCallback(
    (profileId: BotProfileId, overclocked: boolean) => {
      const nextSelection = selectVersusOpponent(botSelection, profileId);

      if (nextSelection !== botSelection) {
        setBotSelection(nextSelection);
        setSelectedBotInfo(profileId);
        void persistProfilePreferences({ botSelection: nextSelection });
      }

      setVersusOverclocked(overclocked);
      handleModeStart("player-vs-bot");
    },
    [botSelection, handleModeStart, persistProfilePreferences]
  );
  const handleOpenCampaignMap = useCallback(() => {
    setCampaignResult(null);
    setIsCampaignOpen(true);
  }, []);
  const handleRoundComplete = useCallback((payload: RoundCompletePayload) => {
    const nextVisitorId = visitorIdRef.current ?? readOrCreateVisitorId();
    visitorIdRef.current = nextVisitorId;
    setVisitorId(nextVisitorId);

    const localScore = calculateRoundScore(payload);
    setScoreResult({
      ...payload,
      matchId: null,
      score: localScore,
      stored: false,
      qualifiesForLeaderboard: true,
      topScores: [],
      status: "saving"
    });
    if (resultsTimerRef.current !== null) {
      window.clearTimeout(resultsTimerRef.current);
    }

    const { stageId, dateKey } = payload;
    let campaignRound: CampaignRoundResult | null = null;
    let dailyRound: DailyRoundResult | null = null;

    if (payload.mode === "campaign" && stageId) {
      const winner = payload.winner === "player" || payload.winner === "bot" ? payload.winner : "draw";
      const progressBefore = campaignProgressRef.current;
      const round = { winner, durationMs: payload.durationMs, blocksCleared: payload.blocksCleared } as const;
      const progressAfter = applyStageResult(progressBefore, stageId, round);
      campaignRound = { ...round, stageId, progressBefore };
      campaignProgressRef.current = progressAfter;
      setCampaignProgress(progressAfter);
      writeStoredCampaignProgress(progressAfter);
    }

    if (payload.mode === "daily" && dateKey) {
      const winner = payload.winner === "player" || payload.winner === "bot" ? payload.winner : "draw";
      const progressBefore = dailyProgressRef.current;
      dailyRound = { winner, durationMs: payload.durationMs, blocksCleared: payload.blocksCleared, dateKey, progressBefore };

      if (winner === "player") {
        const progressAfter = applyDailyWin(progressBefore, { dateKey, durationMs: payload.durationMs });
        dailyProgressRef.current = progressAfter;
        setDailyProgress(progressAfter);
        writeStoredDailyProgress(progressAfter);
      }
    }

    resultsTimerRef.current = window.setTimeout(() => {
      resultsTimerRef.current = null;

      if (campaignRound) {
        setCampaignResult(campaignRound);
      } else if (dailyRound) {
        // Daily Fuse is unranked, so its results replace the leaderboard dialog.
        setDailyResult(dailyRound);
      } else {
        setIsHighScoresOpen(true);
      }
    }, RESULTS_DIALOG_DELAY_MS);

    async function saveMatch() {
      try {
        const response = await fetchWithActivityRenewal(activityAuth, (token) =>
          fetch("/api/matches", {
            method: "POST",
            headers: authenticatedHeaders(token, {
              "Content-Type": "application/json"
            }),
            body: JSON.stringify({
              ...payload,
              visitorId: nextVisitorId
            })
          })
        );
        const result = (await response.json()) as {
          ok?: boolean;
          stored?: boolean;
          matchId?: string;
          score?: number;
          qualifiesForLeaderboard?: boolean;
          topScores?: HighScoreEntry[];
          error?: string;
        };

        if (!response.ok || !result.ok) {
          throw new Error(result.error ?? "Unable to save match");
        }

        setScoreResult({
          ...payload,
          matchId: result.matchId ?? null,
          score: result.score ?? localScore,
          stored: result.stored ?? false,
          qualifiesForLeaderboard: result.qualifiesForLeaderboard ?? true,
          topScores: result.topScores ?? [],
          status: result.stored === false ? "offline" : "ready"
        });
      } catch (error) {
        setScoreResult({
          ...payload,
          matchId: null,
          score: localScore,
          stored: false,
          qualifiesForLeaderboard: false,
          topScores: [],
          status: "error",
          error: error instanceof Error ? error.message : "Unable to save match"
        });
      }
    }

    void saveMatch();
  }, [activityAuth]);
  const handleRegisterTouchControls = useCallback((api: TouchControlsApi | null) => {
    touchApiRef.current = api;
    api?.setMusicEnabled(musicEnabledRef.current, musicVolumeRef.current / 10);
    api?.setSfxVolume(sfxVolumeRef.current / 10);
    api?.setMusicTrack(selectedTrackRef.current);
  }, []);
  const handleSelectTrack = useCallback((track: MusicTrack) => {
    setSelectedTrack(track);
    selectedTrackRef.current = track;
    touchApiRef.current?.setMusicTrack(track);

    try {
      window.localStorage.setItem(MUSIC_TRACK_STORAGE_KEY, JSON.stringify(track));
    } catch {
      // Storage may be unavailable (private mode); the choice still applies this session.
    }

    void persistProfilePreferences({ selectedTrackId: track.id });
  }, [persistProfilePreferences]);
  const handlePreviewTrack = useCallback((track: MusicTrack) => {
    touchApiRef.current?.previewMusicTrack(track);
  }, []);
  const handleStopPreviewTrack = useCallback(() => {
    touchApiRef.current?.previewMusicTrack(null);
  }, []);
  const handleBlastZonesToggle = useCallback(() => {
    writeShowBlastZones(!showBlastZones);
    setShowBlastZones(!showBlastZones);
  }, [showBlastZones]);
  const handleMusicToggle = useCallback(() => {
    setMusicEnabled((currentEnabled) => {
      const nextEnabled = !currentEnabled;
      touchApiRef.current?.setMusicEnabled(nextEnabled, musicVolumeRef.current / 10);
      void persistProfilePreferences({ musicEnabled: nextEnabled });
      return nextEnabled;
    });
  }, [persistProfilePreferences]);
  const handleAudioVolumeChange = useCallback((type: "music" | "sfx", value: number) => {
    if (type === "music") {
      setMusicVolume(value);

      if (musicEnabledRef.current) {
        touchApiRef.current?.setMusicVolume(value / 10);
      }

      void persistProfilePreferences({ musicVolume: value });

      return;
    }

    setSfxVolume(value);
    touchApiRef.current?.setSfxVolume(value / 10);
    void persistProfilePreferences({ sfxVolume: value });
  }, [persistProfilePreferences]);
  const handleProfilePreferencesChange = useCallback(
    (preferences: Partial<ProfilePreferences>) => {
      if (preferences.musicEnabled !== undefined) {
        setMusicEnabled(preferences.musicEnabled);
        musicEnabledRef.current = preferences.musicEnabled;
        touchApiRef.current?.setMusicEnabled(
          preferences.musicEnabled,
          musicVolumeRef.current / 10
        );
      }

      if (preferences.musicVolume !== undefined) {
        setMusicVolume(preferences.musicVolume);
        musicVolumeRef.current = preferences.musicVolume;
        touchApiRef.current?.setMusicVolume(preferences.musicVolume / 10);
      }

      if (preferences.sfxVolume !== undefined) {
        setSfxVolume(preferences.sfxVolume);
        sfxVolumeRef.current = preferences.sfxVolume;
        touchApiRef.current?.setSfxVolume(preferences.sfxVolume / 10);
      }

      if (preferences.botSelection) {
        setBotSelection(preferences.botSelection);
        setSelectedBotInfo(preferences.botSelection["bot-a"]);
      }

      void persistProfilePreferences(preferences);
    },
    [persistProfilePreferences]
  );
  const handleTouchDirectionStart = useCallback((direction: Direction) => {
    touchApiRef.current?.setDirection(direction);
  }, []);
  const handleTouchDirectionEnd = useCallback(() => {
    touchApiRef.current?.setDirection(null);
  }, []);
  const handleTouchBomb = useCallback(() => {
    touchApiRef.current?.tapBomb();
  }, []);
  const handleTouchDetonate = useCallback(() => {
    touchApiRef.current?.tapDetonate();
  }, []);
  const handleTouchReset = useCallback(() => {
    touchApiRef.current?.requestReset();
  }, []);
  const handleAccountDeleted = useCallback(async () => {
    setPlayerProfile(null);

    try {
      await onSignOut();
    } finally {
      if (!activityAuth) {
        window.location.reload();
      }
    }
  }, [activityAuth, onSignOut]);

  const profilePreferences: ProfilePreferences = {
    musicEnabled,
    musicVolume,
    sfxVolume,
    selectedTrackId: selectedTrack?.id ?? null,
    botSelection
  };
  const profileDisplayName = playerProfile?.identity.displayName ?? accountName;
  const campaignStage = modeCommand.mode === "campaign" ? getCampaignStage(modeCommand.stageId) : null;
  const dailyChallenge = modeCommand.mode === "daily" ? getDailyChallenge(modeCommand.dateKey) : null;
  const opponentProfile = campaignStage
    ? getStageOpponents(campaignStage)[0]
    : dailyChallenge
      ? BOT_PROFILES[dailyChallenge.bots[0].profileId]
      : BOT_PROFILES[botSelection["bot-a"]];
  const scriptedBotCount = campaignStage?.bots.length ?? dailyChallenge?.bots.length ?? 1;
  const dailyStreak = todayKey ? getCurrentStreak(dailyProgress, todayKey) : 0;
  const dailyMenuStatus =
    todayKey && isDailyCleared(dailyProgress, todayKey)
      ? `Streak ${dailyStreak}`
      : "Ready";
  const playerOnBoard = hasHumanPlayer(modeCommand.mode);

  if (friendMatch) return <DuelGame activityAuth={activityAuth} key={friendMatch} mode={friendMatch} onLeave={handleLeaveFriendMatch} />;

  return (
    <main className="app-frame" data-touch-controls={touchControlsEnabled ? "true" : "false"} ref={frameRef}>
      {inArena ? (
        <section className="game-stage" aria-label="Neon Fuse arena">
          <PhaserGame
            botSelection={botSelection}
            versusOverclocked={versusOverclocked}
            showBlastZones={showBlastZones}
            modeCommand={modeCommand}
            powerupDropRates={powerupDropRates}
            touchControlsEnabled={touchControlsEnabled}
            measuredBands={measuredBands}
            onRoundStatusChange={setRoundStatus}
            onLoadoutChange={handleLoadoutChange}
            onBotHudChange={setBotHud}
            onMatchStatsChange={handleMatchStatsChange}
            onRoundComplete={handleRoundComplete}
            onRegisterTouchControls={handleRegisterTouchControls}
          />
        </section>
      ) : null}

      <div className="hud" aria-hidden="false">
        {inArena ? (
          <>
            <div className="hud-top" ref={hudTopRef}>
              <div className="brand-lockup">
                <h1>Neon Fuse</h1>
                <p>Plant. Run. Light up the grid.</p>
              </div>

              <div className="hud-cluster">
                <div className="hud-chip">
                  <span>Status</span>
                  <strong>{roundStatus}</strong>
                </div>
                {modeCommand.mode === "bot-skirmish" ? (
                  botHud.map((bot) => (
                    <div className="hud-chip bot-hud-chip" key={bot.id}>
                      <span>{bot.alive ? bot.name : `${bot.name} Down`}</span>
                      <strong>
                        B{bot.bombs} / R{bot.blast} / S{bot.speed}
                        {bot.perks.length > 0 ? <PerkIcons perks={bot.perks} /> : null}
                      </strong>
                    </div>
                  ))
                ) : (
                  <>
                    <div className="hud-chip">
                      <span className="metric-label">
                        <i className="stat-icon stat-icon-bomb" aria-hidden="true" />
                        <span className="metric-label-text">Bombs</span>
                      </span>
                      <strong>{bombs}</strong>
                    </div>
                    <div className="hud-chip">
                      <span className="metric-label">
                        <i className="stat-icon stat-icon-blast" aria-hidden="true" />
                        <span className="metric-label-text">Blast</span>
                      </span>
                      <strong>{blast}</strong>
                    </div>
                    <div className="hud-chip">
                      <span className="metric-label">
                        <i className="stat-icon stat-icon-speed" aria-hidden="true" />
                        <span className="metric-label-text">Speed</span>
                      </span>
                      <strong>{speed}</strong>
                    </div>
                    <PerksChip perks={perks} />
                    {campaignStage || dailyChallenge ? (
                      <>
                        {campaignStage ? (
                          <div className="hud-chip hud-chip-stage">
                            <span>Stage {campaignStage.id}</span>
                            <strong>{campaignStage.bots.length > 1 ? campaignStage.title : opponentProfile.name}</strong>
                          </div>
                        ) : null}
                        {dailyChallenge ? (
                          <div className="hud-chip hud-chip-stage hud-chip-daily">
                            <span>Daily Fuse</span>
                            <strong>{dailyChallenge.modifier.label}</strong>
                          </div>
                        ) : null}
                        {scriptedBotCount > 1 ? (
                          <div className="hud-chip hud-chip-bots">
                            <span>Bots</span>
                            <strong>
                              {botHud.filter((bot) => bot.alive).length}/{botHud.length}
                            </strong>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="hud-chip hud-chip-record">
                        <span>Record</span>
                        <strong>
                          {wins}-{losses}
                        </strong>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <RoundBanner
              clearedLabel={campaignStage ? `Stage ${campaignStage.id}` : dailyChallenge ? "Daily Fuse" : undefined}
              opponent={opponentProfile}
              status={roundStatus}
            />

            <aside className="match-actions" aria-label="Match actions" ref={matchActionsRef}>
              <div className="command-row" role="group" aria-label="Match mode">
                <button
                  aria-haspopup="dialog"
                  aria-pressed={modeCommand.mode === "campaign"}
                  className="command-button"
                  onClick={() => setIsCampaignOpen(true)}
                  type="button"
                >
                  <span className="label-full">Campaign</span>
                  <span className="label-compact">Campaign</span>
                </button>
                <button
                  aria-haspopup="dialog"
                  aria-pressed={modeCommand.mode === "player-vs-bot"}
                  className="command-button secondary"
                  onClick={() => setIsVersusOpen(true)}
                  type="button"
                >
                  <span className="label-full">Versus</span>
                  <span className="label-compact">Versus</span>
                </button>
                <button
                  aria-pressed={modeCommand.mode === "bot-skirmish"}
                  className="command-button secondary"
                  onClick={() => handleModeStart("bot-skirmish")}
                  type="button"
                >
                  <span className="label-full">Bot Skirmish</span>
                  <span className="label-compact">Skirmish</span>
                </button>
                <button
                  aria-pressed={false}
                  className="command-button secondary command-button-friend"
                  onClick={() => setFriendMatch("duel")}
                  type="button"
                >
                  <span className="label-full">Play with a friend</span>
                  <span className="label-compact">Friend</span>
                </button>
              </div>
              <nav className="match-links" aria-label="Game menu">
                <button
                  aria-pressed={musicEnabled}
                  className="admin-link hud-link-button music-toggle-button match-link-secondary"
                  onClick={handleMusicToggle}
                  type="button"
                >
                  Music {musicEnabled ? "On" : "Off"}
                </button>
                <a className="admin-link match-link-secondary" href="#music" onClick={handleMusicLinkClick}>
                  Tracks
                </a>
                <button
                  aria-haspopup="dialog"
                  className="admin-link hud-link-button daily-link match-link-secondary"
                  data-cleared={todayKey ? isDailyCleared(dailyProgress, todayKey) : false}
                  onClick={handleOpenDaily}
                  type="button"
                >
                  Daily Fuse
                </button>
                <a className="admin-link match-link-secondary" href="#high-scores" onClick={handleHighScoresLinkClick}>
                  High Scores
                </a>
                <a className="admin-link match-link-secondary" href="#bot-lab" onClick={handleBotLabLinkClick}>
                  Bots
                </a>
                {connectionLabel && activityAuth && onInviteFriends ? (
                  <button
                    aria-haspopup="dialog"
                    className="admin-link hud-link-button account-name account-context match-link-secondary"
                    onClick={() => setIsPartyOpen(true)}
                    type="button"
                  >
                    {connectionLabel}
                  </button>
                ) : null}
                <button
                  aria-haspopup="dialog"
                  className="profile-trigger"
                  onClick={() => setIsProfileOpen(true)}
                  title={`Open ${profileDisplayName}'s profile`}
                  type="button"
                >
                  <ProfileAvatar
                    avatarUrl={playerProfile?.identity.avatarUrl}
                    name={profileDisplayName}
                    size="small"
                  />
                  <span>{profileDisplayName}</span>
                </button>
                <ShellMenu
                  items={[
                    { label: "Main menu", onSelect: handleReturnToMenu },
                    { label: "How to play", onSelect: () => setHowToPlay("menu") },
                    { label: "Daily Fuse", onSelect: handleOpenDaily, status: dailyMenuStatus },
                    { label: "Profile", onSelect: () => setIsProfileOpen(true) },
                    { label: "Play with a friend", onSelect: () => setFriendMatch("duel") },
                    { label: "Party Brawl", onSelect: () => setFriendMatch("party") },
                    ...(connectionLabel && activityAuth && onInviteFriends
                      ? [{ label: "Discord party", onSelect: () => setIsPartyOpen(true) }]
                      : []),
                    { label: "Music", onSelect: handleMusicToggle, pressed: musicEnabled },
                    { label: "Show blast zones", onSelect: handleBlastZonesToggle, pressed: showBlastZones },
                    { label: "Tracks", onSelect: () => setIsMusicOpen(true) },
                    { label: "High Scores", onSelect: () => setIsHighScoresOpen(true) },
                    { label: "Bots", onSelect: () => setIsBotLabOpen(true) },
                    { label: "Settings", onSelect: () => setIsAdminOpen(true) }
                  ]}
                  onSignOut={() => void onSignOut()}
                />
              </nav>
            </aside>
          </>
        ) : (
          <TitleScreen
            dailyStatus={dailyMenuStatus}
            inDiscord={Boolean(activityAuth)}
            onCampaign={() => setIsCampaignOpen(true)}
            onDaily={handleOpenDaily}
            onHowToPlay={() => setHowToPlay("menu")}
            onParty={activityAuth && onInviteFriends ? () => setIsPartyOpen(true) : undefined}
            onPartyBrawl={() => setFriendMatch("party")}
            onPlayFriend={() => setFriendMatch("duel")}
            onProfile={() => setIsProfileOpen(true)}
            onQuickMatch={() => handleModeStart("player-vs-bot")}
            onSettings={() => setIsAdminOpen(true)}
            onSkirmish={() => handleModeStart("bot-skirmish")}
            onVersus={() => setIsVersusOpen(true)}
            partyLabel={connectionLabel}
            playerName={profileDisplayName}
            quickMatchOpponent={BOT_PROFILES[botSelection["bot-a"]].name}
          />
        )}

        {isCampaignOpen ? (
          <CampaignScreen
            onClose={() => setIsCampaignOpen(false)}
            onStart={handleCampaignStageStart}
            progress={campaignProgress}
          />
        ) : null}

        {isVersusOpen ? (
          <VersusScreen
            initialOpponent={botSelection["bot-a"]}
            initialOverclocked={versusOverclocked}
            onClose={() => setIsVersusOpen(false)}
            onFight={handleVersusFight}
            progress={campaignProgress}
          />
        ) : null}

        {isDailyOpen && todayKey ? (
          <DailyScreen
            dateKey={todayKey}
            onClose={() => setIsDailyOpen(false)}
            onStart={handleDailyStart}
            progress={dailyProgress}
          />
        ) : null}

        {dailyResult ? (
          <DailyResultPanel
            onClose={() => setDailyResult(null)}
            onOpenBriefing={handleOpenDaily}
            onRetry={handleDailyStart}
            result={dailyResult}
          />
        ) : null}

        {campaignResult ? (
          <CampaignResultPanel
            onClose={() => setCampaignResult(null)}
            onOpenMap={handleOpenCampaignMap}
            onPlayStage={handleCampaignStageStart}
            result={campaignResult}
          />
        ) : null}

        {isProfileOpen ? (
          <ProfileScreen
            activityAuth={activityAuth}
            fallbackName={accountName}
            onClose={() => setIsProfileOpen(false)}
            onEquippedTitleChange={(titleId) => void persistEquippedTitle(titleId)}
            onAccountDeleted={handleAccountDeleted}
            onPreferencesChange={handleProfilePreferencesChange}
            preferences={profilePreferences}
            profile={playerProfile}
            syncStatus={profileSyncStatus}
          />
        ) : null}

        {isPartyOpen && activityAuth && onInviteFriends ? (
          <DiscordPartyScreen
            activityAuth={activityAuth}
            onClose={() => setIsPartyOpen(false)}
            onInviteFriends={onInviteFriends}
            onStartDuel={() => {
              setIsPartyOpen(false);
              setFriendMatch("duel");
            }}
            onStartParty={() => {
              setIsPartyOpen(false);
              setFriendMatch("party");
            }}
            participantCount={activityParticipantCount ?? 1}
          />
        ) : null}

        {isBotLabOpen ? (
          <div className="admin-dialog-backdrop" onClick={() => setIsBotLabOpen(false)}>
            <section
              aria-labelledby="bot-lab-title"
              aria-modal="true"
              className="admin-dialog bot-lab-dialog"
              id="bot-lab"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
            >
              <div className="admin-panel">
                <div className="admin-panel-header">
                  <h3 id="bot-lab-title">Bot Lab</h3>
                  <div className="admin-panel-header-actions">
                    <span>Roster setup</span>
                    <button
                      aria-label="Close Bot Lab"
                      className="dialog-icon-button"
                      onClick={() => setIsBotLabOpen(false)}
                      type="button"
                    >
                      Close
                    </button>
                  </div>
                </div>

                <div className="bot-lab-grid dialog-scroll-region">
                  <section className="bot-setup-panel" aria-label="Bot slot selection">
                    <div className="bot-slot-grid">
                      {BOT_SLOTS.map((slot) => {
                        const otherSlot = slot.id === "bot-a" ? "bot-b" : "bot-a";

                        return (
                          <label className="bot-slot-row" key={slot.id}>
                            <span>{slot.label}</span>
                            <select
                              className="bot-select"
                              value={botSelection[slot.id]}
                              onChange={(event) =>
                                handleBotSelectionChange(slot.id, event.target.value as BotProfileId)
                              }
                            >
                              {BOT_PROFILE_ORDER.map((profileId) => (
                                <option
                                  disabled={botSelection[otherSlot] === profileId}
                                  key={profileId}
                                  value={profileId}
                                >
                                  {BOT_PROFILES[profileId].name}
                                </option>
                              ))}
                            </select>
                          </label>
                        );
                      })}
                    </div>

                    <div className="bot-roster" aria-label="Bot profile info">
                      {BOT_PROFILE_ORDER.map((profileId) => {
                        const profile = BOT_PROFILES[profileId];

                        return (
                          <button
                            aria-pressed={selectedBotInfo === profileId}
                            className="bot-roster-button"
                            key={profileId}
                            onClick={() => setSelectedBotInfo(profileId)}
                            type="button"
                          >
                            <BotProfileIcon profile={profile} />
                            <span>
                              <strong>{profile.name}</strong>
                              <small>{profile.tagline}</small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="bot-detail-panel" aria-live="polite">
                    <div className="bot-detail-title">
                      <BotProfileIcon profile={selectedBotProfile} size="large" />
                      <div>
                        <h4>{selectedBotProfile.name}</h4>
                        <p>{selectedBotProfile.tagline}</p>
                      </div>
                    </div>
                    <p className="bot-summary">{selectedBotProfile.summary}</p>
                    <div className="bot-strengths">
                      {selectedBotProfile.strengths.map((strength) => (
                        <span key={strength}>{strength}</span>
                      ))}
                    </div>
                    <div className="trait-grid" aria-label={`${selectedBotProfile.name} traits`}>
                      {Object.entries(selectedBotProfile.traits).map(([trait, value]) => (
                        <div className="trait-pill" key={trait}>
                          <span>{trait.replace(/([A-Z])/g, " $1")}</span>
                          <strong>{value}</strong>
                        </div>
                      ))}
                    </div>
                    <p className="bot-quirk">{selectedBotProfile.quirk}</p>
                    <p className="bot-persona">
                      <strong>LLM seed:</strong> {selectedBotProfile.llmPersona}
                    </p>
                  </section>
                </div>

                <button
                  className="dialog-close-button"
                  onClick={() => setIsBotLabOpen(false)}
                  type="button"
                >
                  Close
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {isAdminOpen ? (
          <div className="admin-dialog-backdrop" onClick={() => setIsAdminOpen(false)}>
            <section
              aria-labelledby="admin-settings-title"
              aria-modal="true"
              className="admin-dialog"
              id="admin-settings"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
            >
              <div className="admin-panel">
                <div className="admin-panel-header">
                  <h3 id="admin-settings-title">Settings</h3>
                  <span>Sound and pickup drops</span>
                </div>
                {AUDIO_CONTROLS.map((control) => {
                  const value = control.type === "music" ? musicVolume : sfxVolume;

                  return (
                    <label className="slider-row" key={control.type}>
                      <span className="slider-label">
                        <i className={`stat-icon ${control.iconClass}`} aria-hidden="true" />
                        {control.label}
                      </span>
                      <input
                        aria-label={control.label}
                        type="range"
                        min="0"
                        max="10"
                        value={value}
                        onInput={(event) =>
                          handleAudioVolumeChange(control.type, Number(event.currentTarget.value))
                        }
                        onChange={(event) =>
                          handleAudioVolumeChange(control.type, Number(event.target.value))
                        }
                      />
                      <strong>{value}</strong>
                    </label>
                  );
                })}
                {POWERUP_CONTROLS.map((control) => (
                  <label className="slider-row" key={control.type}>
                    <span className="slider-label">
                      <i className={`stat-icon ${control.iconClass}`} aria-hidden="true" />
                      {control.label}
                    </span>
                    <input
                      aria-label={control.label}
                      type="range"
                      min="1"
                      max="10"
                      value={powerupDropRates[control.type]}
                      onChange={(event) =>
                        handlePowerupRateChange(control.type, Number(event.target.value))
                      }
                    />
                    <strong>{powerupDropRates[control.type]}</strong>
                  </label>
                ))}
                <button
                  className="dialog-close-button"
                  onClick={() => setIsAdminOpen(false)}
                  type="button"
                >
                  Close
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {howToPlay !== "closed" ? (
          <HowToPlayScreen firstVisit={howToPlay === "first-visit"} onClose={closeHowToPlay} />
        ) : null}

        {isMusicOpen ? (
          <MusicScreen
            selectedTrackId={selectedTrack?.id ?? null}
            onSelect={handleSelectTrack}
            onPreview={handlePreviewTrack}
            onStopPreview={handleStopPreviewTrack}
            onClose={() => setIsMusicOpen(false)}
          />
        ) : null}

        {isHighScoresOpen ? (
          <HighScoresScreen
            activityAuth={activityAuth}
            playerName={accountName}
            result={scoreResult}
            onClose={() => setIsHighScoresOpen(false)}
          />
        ) : null}

        {inArena ? (
          <>
            <div className="control-strip">
              {playerOnBoard ? (
                <>
                  <span className="key-chip">Arrow Keys / WASD: Move</span>
                  <span className="key-chip">Space: Bomb</span>
                  {perks.includes("remote") ? <span className="key-chip">E / Shift: Detonate</span> : null}
                </>
              ) : (
                <span className="key-chip">Bot Skirmish: Watch only</span>
              )}
              <span className="key-chip">R: Reset</span>
              <span className="key-chip">
                Goal:{" "}
                {campaignStage
                  ? `Clear stage ${campaignStage.id}, par ${formatClock(campaignStage.parTimeMs)}`
                  : dailyChallenge
                    ? `Beat ${dailyOpponentLabel(dailyChallenge)} under ${dailyChallenge.modifier.label}`
                    : modeCommand.mode === "bot-skirmish"
                    ? "Last bot standing"
                    : `Blast ${opponentProfile.name}${versusOverclocked ? " (Overclocked)" : ""}`}
              </span>
              <span className="key-chip">{showBlastZones || !playerOnBoard ? "Pulsing tiles: about to blow" : "Vision shows blast zones"}</span>
            </div>

            <aside className="touch-controls" aria-label="Touch controls" ref={touchControlsRef}>
              {playerOnBoard ? (
                <div className="touch-pad" role="group" aria-label="Move">
                  {TOUCH_DIRECTIONS.map(({ dir, label, glyph }) => (
                    <button
                      aria-label={label}
                      className="touch-pad-button"
                      data-dir={dir}
                      key={dir}
                      onPointerCancel={handleTouchDirectionEnd}
                      onPointerDown={() => handleTouchDirectionStart(dir)}
                      onPointerLeave={handleTouchDirectionEnd}
                      onPointerUp={handleTouchDirectionEnd}
                      type="button"
                    >
                      <span aria-hidden="true">{glyph}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="touch-action-cluster">
                {playerOnBoard ? (
                  <button
                    aria-label="Plant bomb"
                    className="touch-button touch-button-bomb"
                    onPointerDown={handleTouchBomb}
                    type="button"
                  >
                    <span aria-hidden="true">Bomb</span>
                  </button>
                ) : null}
                {playerOnBoard && perks.includes("remote") ? (
                  <button
                    aria-label="Detonate remote bomb"
                    className="touch-button touch-button-detonate"
                    onPointerDown={handleTouchDetonate}
                    type="button"
                  >
                    <span aria-hidden="true">Detonate</span>
                  </button>
                ) : null}
                <button
                  aria-label="Reset round"
                  className="touch-button touch-button-reset"
                  onClick={handleTouchReset}
                  type="button"
                >
                  <span aria-hidden="true">Reset</span>
                </button>
              </div>
            </aside>
          </>
        ) : null}
      </div>
    </main>
  );
}

function BotProfileIcon({ profile, size = "normal" }: { profile: BotProfile; size?: "normal" | "large" }) {
  const className = size === "large" ? "bot-profile-icon bot-profile-icon-large" : "bot-profile-icon";

  return <FusebotPortrait character={profile.id} className={className} />;
}
