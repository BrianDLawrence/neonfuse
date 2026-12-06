"use client";

import { useId, type ReactNode } from "react";
import { FusebotLineup } from "./FusebotPortrait";

type TitleMode = {
  id: string;
  label: string;
  copy: string;
  status?: string;
  onSelect: () => void;
  /** Opens a dialog first (Versus, Campaign, Daily Fuse) rather than starting a round. */
  opensDialog?: boolean;
};

/**
 * The first screen after sign-in. Nothing runs behind it: the arena only
 * mounts once a player picks a mode, so nobody is dropped into a countdown.
 */
export function TitleScreen({
  dailyStatus,
  inDiscord,
  menu,
  partyLabel,
  playerName,
  quickMatchOpponent,
  onCampaign,
  onDaily,
  onHowToPlay,
  onParty,
  onPartyBrawl,
  onPlayFriend,
  onProfile,
  onQuickMatch,
  onSettings,
  onSkirmish,
  onVersus
}: Readonly<{
  dailyStatus: string;
  inDiscord: boolean;
  /** The overflow menu: music, tracks, scores, legal links and sign out. */
  menu?: ReactNode;
  partyLabel?: string;
  playerName: string;
  quickMatchOpponent: string;
  onCampaign: () => void;
  onDaily: () => void;
  onHowToPlay: () => void;
  onParty?: () => void;
  onPartyBrawl: () => void;
  onPlayFriend: () => void;
  onProfile: () => void;
  onQuickMatch: () => void;
  onSettings: () => void;
  onSkirmish: () => void;
  onVersus: () => void;
}>) {
  const idPrefix = useId();
  const friendModes: TitleMode[] = [
    {
      id: "friend",
      label: "Play with a friend",
      copy: inDiscord
        ? "A one-on-one duel with someone in this Activity."
        : "A one-on-one duel. Launch Neon Fuse in Discord with a friend.",
      onSelect: onPlayFriend
    },
    {
      id: "brawl",
      label: "Party Brawl",
      copy: "Up to four fighters, best of three. Bots fill the empty seats.",
      onSelect: onPartyBrawl
    }
  ];
  const soloModes: TitleMode[] = [
    { id: "quick", label: "Quick match", copy: `One round against ${quickMatchOpponent}.`, onSelect: onQuickMatch },
    { id: "versus", label: "Versus", copy: "Pick the bot you fight.", onSelect: onVersus, opensDialog: true },
    { id: "campaign", label: "Campaign", copy: "Clear stages to unlock tougher acts.", onSelect: onCampaign, opensDialog: true },
    {
      id: "daily",
      label: "Daily Fuse",
      copy: "Today's challenge, the same for everyone.",
      status: dailyStatus,
      onSelect: onDaily,
      opensDialog: true
    },
    { id: "skirmish", label: "Bot Skirmish", copy: "Sit back and watch the bots fight.", onSelect: onSkirmish }
  ];

  const renderMode = (mode: TitleMode, variant: "feature" | "row") => {
    const nameId = `${idPrefix}-${mode.id}-name`;
    const copyId = `${idPrefix}-${mode.id}-copy`;

    return (
      <li key={mode.id}>
        <button
          aria-describedby={copyId}
          aria-haspopup={mode.opensDialog ? "dialog" : undefined}
          aria-labelledby={nameId}
          className="title-mode"
          data-variant={variant}
          onClick={mode.onSelect}
          type="button"
        >
          <span className="title-mode-name" id={nameId}>
            {mode.label}
          </span>
          <span className="title-mode-copy" id={copyId}>
            {mode.copy}
          </span>
          {mode.status ? <span className="title-mode-status">{mode.status}</span> : null}
        </button>
      </li>
    );
  };

  return (
    <section aria-labelledby={`${idPrefix}-title`} className="title-screen">
      <div className="title-inner">
        <header className="title-hero">
          <FusebotLineup className="title-lineup" />
          <h1 id={`${idPrefix}-title`}>Neon Fuse</h1>
          <p>Ready when you are, {playerName}. Pick a fight.</p>
        </header>

        <div className="title-modes">
          <section aria-labelledby={`${idPrefix}-friends`} className="title-group" data-group="friends">
            <h2 id={`${idPrefix}-friends`}>With friends</h2>
            <ul>{friendModes.map((mode) => renderMode(mode, "feature"))}</ul>
          </section>
          <section aria-labelledby={`${idPrefix}-solo`} className="title-group" data-group="solo">
            <h2 id={`${idPrefix}-solo`}>Solo</h2>
            <ul>{soloModes.map((mode) => renderMode(mode, "row"))}</ul>
          </section>
        </div>

        <nav aria-label="Title screen links" className="title-links">
          <button onClick={onHowToPlay} type="button">
            How to play
          </button>
          <button onClick={onProfile} type="button">
            Profile
          </button>
          {partyLabel && onParty ? (
            <button onClick={onParty} type="button">
              {partyLabel}
            </button>
          ) : null}
          <button onClick={onSettings} type="button">
            Settings
          </button>
          {menu}
        </nav>
      </div>
    </section>
  );
}
