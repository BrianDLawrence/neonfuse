import { DEFAULT_BOT_SELECTION, type BotSelection } from "@/game/simulation/bots";
import type { PlayerProgression } from "@/game/simulation/progression";

export type ProfilePreferences = {
  musicEnabled: boolean;
  musicVolume: number;
  sfxVolume: number;
  selectedTrackId: string | null;
  botSelection: BotSelection;
};

export type ProfileMatchStats = {
  played: number;
  wins: number;
  losses: number;
  draws: number;
};

export type PlayerCareerStats = {
  local: ProfileMatchStats;
  duel: ProfileMatchStats;
  /** Party Brawl rounds, from verified server results; kept apart from duels. */
  party: ProfileMatchStats;
  partySeriesWins: number;
  bestScore: number;
  bestWinStreak: number;
};

export type PlayerCareerMatch = {
  id: string;
  kind: "local" | "duel" | "party";
  result: "win" | "loss" | "draw";
  opponentName: string;
  durationMs: number;
  score: number | null;
  reason: string | null;
  playedAt: string;
};

export type DiscordPartyMember = {
  displayName: string;
  avatarUrl: string | null;
  title: string;
  level: number;
  duel: ProfileMatchStats;
  isCurrentPlayer: boolean;
  profileReady: boolean;
};

export type DiscordPartyRoster = {
  connectedCount: number;
  members: DiscordPartyMember[];
};

/** Where the player opened the game: a web browser or the Discord Activity. */
export type ProfileSurface = "web" | "discord-activity";

export type PlayerProfile = {
  playerId: string;
  identity: {
    displayName: string;
    avatarUrl: string | null;
    source: ProfileSurface;
    refreshedAt: string;
  };
  preferences: ProfilePreferences;
  progression: PlayerProgression;
  stats: PlayerCareerStats;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
};

export const DEFAULT_PROFILE_PREFERENCES: ProfilePreferences = {
  musicEnabled: true,
  musicVolume: 8,
  sfxVolume: 9,
  selectedTrackId: null,
  botSelection: { ...DEFAULT_BOT_SELECTION }
};

export const EMPTY_PROFILE_MATCH_STATS: ProfileMatchStats = {
  played: 0,
  wins: 0,
  losses: 0,
  draws: 0
};
