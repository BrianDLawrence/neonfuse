"use client";

import { useEffect, useRef } from "react";
import { LegalLinks } from "@/components/legal/LegalPage";
import { ProfileAvatar } from "./ProfileScreen";

type PauseLink = { label: string; onSelect: () => void; opensDialog?: boolean };

/**
 * Everything that isn't the round itself. Opening it freezes a local round
 * (ArenaScene pauses); Resume, Escape or a click outside picks it back up.
 * Menus, modes and account links live here and on the title screen, so the
 * arena keeps only the stat strip and the pause button.
 */
export function PauseScreen({
  context,
  goal,
  holdsRemote,
  musicEnabled,
  partyLabel,
  playerOnBoard,
  profileAvatarUrl,
  profileName,
  showBlastZones,
  showKeys,
  onBots,
  onHighScores,
  onHowToPlay,
  onMainMenu,
  onParty,
  onProfile,
  onRestart,
  onResume,
  onSettings,
  onSignOut,
  onToggleBlastZones,
  onToggleMusic,
  onTracks
}: Readonly<{
  /** What is being played: "Campaign stage 1-1", "Versus Volt Warden". */
  context: string;
  goal: string;
  holdsRemote: boolean;
  musicEnabled: boolean;
  partyLabel?: string;
  playerOnBoard: boolean;
  profileAvatarUrl?: string | null;
  profileName: string;
  showBlastZones: boolean;
  /** Keyboard players get the key list; touch players already see their controls. */
  showKeys: boolean;
  onBots: () => void;
  onHighScores: () => void;
  onHowToPlay: () => void;
  onMainMenu: () => void;
  onParty?: () => void;
  onProfile: () => void;
  onRestart: () => void;
  onResume: () => void;
  onSettings: () => void;
  onSignOut: () => void;
  onToggleBlastZones: () => void;
  onToggleMusic: () => void;
  onTracks: () => void;
}>) {
  const resumeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    resumeRef.current?.focus();
  }, []);

  const links: PauseLink[] = [
    { label: "Tracks", onSelect: onTracks, opensDialog: true },
    { label: "High Scores", onSelect: onHighScores, opensDialog: true },
    { label: "Bots", onSelect: onBots, opensDialog: true },
    { label: "How to play", onSelect: onHowToPlay, opensDialog: true },
    { label: "Settings", onSelect: onSettings, opensDialog: true },
    ...(partyLabel && onParty ? [{ label: "Discord party", onSelect: onParty, opensDialog: true }] : [])
  ];

  return (
    <div className="admin-dialog-backdrop pause-backdrop" onClick={onResume}>
      <section
        aria-describedby="pause-goal"
        aria-labelledby="pause-title"
        aria-modal="true"
        className="admin-dialog pause-dialog"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <header className="pause-head">
          <p className="pause-context">{context}</p>
          <h2 id="pause-title">Paused</h2>
          <p className="pause-goal" id="pause-goal">
            {goal}
          </p>
        </header>

        <div className="pause-actions">
          <button className="command-button pause-resume" onClick={onResume} ref={resumeRef} type="button">
            Resume
          </button>
          <button className="command-button secondary" onClick={onRestart} type="button">
            Restart round
          </button>
          <button className="command-button secondary" onClick={onMainMenu} type="button">
            Main menu
          </button>
        </div>

        <div className="pause-body dialog-scroll-region">
          <section aria-labelledby="pause-options-title" className="pause-section">
            <h3 id="pause-options-title">Options</h3>
            <div className="pause-list">
              <button aria-pressed={musicEnabled} className="shell-menu-item" onClick={onToggleMusic} type="button">
                Music
                <span className="shell-menu-state">{musicEnabled ? "On" : "Off"}</span>
              </button>
              <button
                aria-pressed={showBlastZones}
                className="shell-menu-item"
                onClick={onToggleBlastZones}
                type="button"
              >
                Show blast zones
                <span className="shell-menu-state">{showBlastZones ? "On" : "Off"}</span>
              </button>
              {links.map((link) => (
                <button
                  aria-haspopup={link.opensDialog ? "dialog" : undefined}
                  className="shell-menu-item"
                  key={link.label}
                  onClick={link.onSelect}
                  type="button"
                >
                  {link.label}
                </button>
              ))}
              <button aria-haspopup="dialog" className="shell-menu-item pause-profile" onClick={onProfile} type="button">
                <span className="pause-profile-name">
                  <ProfileAvatar avatarUrl={profileAvatarUrl} name={profileName} size="small" />
                  <span>{profileName}</span>
                </span>
                <span className="shell-menu-state">Profile</span>
              </button>
            </div>
          </section>

          {showKeys ? (
            <section aria-labelledby="pause-keys-title" className="pause-section pause-keys-section">
              <h3 id="pause-keys-title">Controls</h3>
              <dl className="pause-keys">
                {playerOnBoard ? (
                  <>
                    <div>
                      <dt>Move</dt>
                      <dd>
                        <kbd>Arrows</kbd>
                        <kbd>WASD</kbd>
                      </dd>
                    </div>
                    <div>
                      <dt>Bomb</dt>
                      <dd>
                        <kbd>Space</kbd>
                      </dd>
                    </div>
                    {holdsRemote ? (
                      <div>
                        <dt>Detonate</dt>
                        <dd>
                          <kbd>E</kbd>
                          <kbd>Shift</kbd>
                        </dd>
                      </div>
                    ) : null}
                  </>
                ) : null}
                <div>
                  <dt>Reset round</dt>
                  <dd>
                    <kbd>R</kbd>
                  </dd>
                </div>
                <div>
                  <dt>Pause</dt>
                  <dd>
                    <kbd>Esc</kbd>
                  </dd>
                </div>
              </dl>
            </section>
          ) : null}
        </div>

        <footer className="pause-foot">
          <LegalLinks className="pause-legal" linkClassName="pause-legal-link" />
          <button className="pause-signout" onClick={onSignOut} type="button">
            Sign out
          </button>
        </footer>
      </section>
    </div>
  );
}
