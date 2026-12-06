"use client";

import { useEffect, useRef, useState } from "react";
import type { Direction } from "@/game/simulation/arena";
import { hasPerk, heldPerks } from "@/game/simulation/powerups";
import { readShowBlastZones } from "@/lib/client-storage";
import type { ActivityAuth } from "@/lib/activity-session-renewal";
import { PartyLobby, PartyScoreboard } from "./PartyBrawl";
import { PERK_LABELS } from "./PerksChip";
import { useDuelConnection } from "./useDuelConnection";

const DIRECTIONS = [{ dir: "up", glyph: "▲" }, { dir: "left", glyph: "◀" }, { dir: "right", glyph: "▶" }, { dir: "down", glyph: "▼" }] as const;

type DuelGameProps = { activityAuth?: ActivityAuth; mode?: "duel" | "party"; onLeave: () => void };

export function DuelGame({ activityAuth, mode = "duel", onLeave }: DuelGameProps) {
  const connection = useDuelConnection(activityAuth, mode);
  const { snapshot, snapshotRef, input, status, error, notice } = connection;
  const host = useRef<HTMLDivElement>(null);
  const direction = useRef<Direction | null>(null);
  const [loaded, setLoaded] = useState(false);
  const phase = snapshot?.phase ?? "waiting";
  const player = snapshot?.players[snapshot.seat];
  const loadout = snapshot?.duel?.players[snapshot.seat].loadout;
  // Rounds with perks list them; a classic duel's help line reads as it always did.
  const holdsRemote = hasPerk(loadout, "remote");
  const perkText = snapshot?.duel?.rules
    ? ` · Perks ${heldPerks(loadout).map((perk) => PERK_LABELS[perk]).join(", ") || "none"}`
    : "";
  const canPlay = status === "connected" && phase === "playing";
  const party = snapshot?.mode === "party" ? snapshot : null;
  const isParty = mode === "party";
  const knockedOut = Boolean(party && phase === "playing" && party.duel && !party.duel.players[party.seat]?.alive);
  const liveRef = useRef(canPlay);
  useEffect(() => { liveRef.current = canPlay; if (!canPlay) direction.current = null; }, [canPlay]);

  useEffect(() => {
    let disposed = false;
    let game: import("phaser").Game | undefined;
    // Set from the local game's menu; read once when the arena opens.
    const showBlastZones = readShowBlastZones();
    let observer: ResizeObserver | undefined;
    const blur = () => { direction.current = null; };
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", blur);
    void import("@/game/createDuelGame").then(({ createDuelGame }) => {
      if (disposed || !host.current) return;
      game = createDuelGame(host.current, {
        snapshot: () => snapshotRef.current,
        direction: () => direction.current,
        input: (command) => { if (liveRef.current) input(command); },
        touchControlsVisible: () =>
          window.matchMedia?.("(hover: none) and (pointer: coarse)").matches ?? false,
        showBlastZones: () => showBlastZones,
        loaded: () => { if (!disposed) setLoaded(true); }
      });
      observer = new ResizeObserver(() => {
        if (host.current) game?.scale.resize(host.current.clientWidth, host.current.clientHeight);
      });
      observer.observe(host.current);
    });
    return () => {
      disposed = true;
      observer?.disconnect(); game?.destroy(true);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", blur);
    };
  }, [input, snapshotRef]);

  useEffect(() => { if (canPlay) host.current?.focus(); }, [canPlay]);
  const countdown = snapshot?.duel ? Math.max(1, Math.ceil((snapshot.duel.startsAt - snapshot.duel.time) / 1000)) : 3;
  const winner = snapshot?.duel?.winner;
  const heading = phase === "finished"
    ? winner === "draw" ? "Draw!" : winner === snapshot?.seat ? "You win!" : "Round over"
    : "Play with a friend";
  const summary = phase === "finished"
    ? snapshot?.duel?.reason === "forfeit" ? "A player left or could not reconnect." : snapshot?.duel?.reason === "timeout" ? "Time is up. This round is a draw." : "Ready for another round? Both players choose Rematch."
    : "Ask your friend to join this Discord Activity, then both select Ready.";

  return (
    <main className="duel-shell" data-phase={phase}>
      <div className="duel-canvas" ref={host} tabIndex={-1} aria-label={`${isParty ? "Four-fighter" : "Two-player"} arena. Arrow keys or WASD to move, Space to plant a bomb.${holdsRemote ? " E or Shift sets off your remote bomb." : ""}`} />
      <header className="duel-header">
        <div><h1>Neon Fuse</h1><p>{isParty ? "Party Brawl · Four fighters" : "Friend match · Two players"}</p></div>
        <div className="duel-header-actions">
          <span className="hud-chip" aria-live="polite"><span>Round</span><strong>{status !== "connected" ? status : phase === "playing" ? "Live" : phase}</strong></span>
          <button className="command-button secondary" onClick={onLeave} type="button">Leave</button>
        </div>
      </header>
      {/* The party lobby already lists every seat, so its scoreboard shows only around a round. */}
      {party ? (phase === "countdown" || phase === "playing" ? <PartyScoreboard snapshot={party} /> : null) : snapshot && !isParty ? <div className="duel-scoreboard" aria-label="Player slots">
        {snapshot.players.map((member, index) => <span className="duel-player-label" data-seat={index} key={index}>
          <strong>{member?.name ?? "Open slot"}{snapshot.seat === index ? " (you)" : ""}</strong>
          <small>{member ? member.connected ? "Connected" : "Reconnecting…" : "Waiting for opponent"}</small>
        </span>)}
      </div> : null}
      {isParty && (phase === "waiting" || phase === "finished" || status === "error") ? (
        <PartyLobby
          canReady={loaded && status === "connected"}
          notice={error ?? notice ?? (status !== "connected" ? "Connecting to your party…" : !loaded ? "Loading the arena…" : "Rounds last up to three minutes.")}
          onLeave={onLeave}
          onReady={connection.ready}
          onRetry={connection.retry}
          snapshot={party}
          status={status}
        />
      ) : (phase === "waiting" || phase === "finished" || status === "error") ? (
        <section className="duel-lobby" aria-labelledby="duel-title">
          <p className="auth-kicker">Discord Party</p>
          <h2 id="duel-title">{heading}</h2>
          <p className="duel-copy">{summary}</p>
          <div className="duel-slots">
            {[0, 1].map((index) => {
              const member = snapshot?.players[index];
              return <div className="duel-slot" data-seat={index} key={index}>
                <span>Player {index + 1}</span>
                <strong>{member?.name ?? "Waiting for opponent…"}</strong>
                <small>{member ? !member.connected ? "Reconnecting…" : member.ready ? "Ready" : "Not ready" : "Join this Activity to play"}</small>
              </div>;
            })}
          </div>
          <p className="duel-notice" aria-live="polite">{error ?? notice ?? (status !== "connected" ? "Connecting to your party…" : !loaded ? "Loading the arena…" : "Two players · Three-minute rounds")}</p>
          <div className="duel-lobby-actions">
            {status === "error" ? <button className="command-button" onClick={connection.retry} type="button">Retry connection</button> :
              <button className="command-button" aria-pressed={player?.ready ?? false} disabled={!loaded || status !== "connected"} onClick={() => connection.ready(!player?.ready)} type="button">
                {player?.ready ? "Cancel ready" : phase === "finished" ? "Rematch" : "Ready"}
              </button>}
            <button className="command-button secondary" onClick={onLeave} type="button">Back to menu</button>
          </div>
        </section>
      ) : null}
      {phase === "countdown" && status === "connected" ? <div className="duel-countdown" role="status">{countdown}<span>Get ready!</span></div> : null}
      {status === "reconnecting" && phase === "playing" ? <p className="duel-connection-banner" role="status">Reconnecting… The round continues.</p> :
        knockedOut && snapshot?.reconnectSeconds == null ? <p className="duel-connection-banner brawl-out-banner" role="status">You&apos;re out. Watching the rest of the round.</p> : snapshot?.reconnectSeconds != null && phase === "playing" ? <p className="duel-connection-banner" role="status">{isParty ? "A player is reconnecting" : "Opponent reconnecting"} · {snapshot.reconnectSeconds}s remaining</p> : null}
      <footer className="duel-controls">
        <p className="duel-help"><span className="duel-help-keys">WASD / Arrows: Move · Space: Bomb{holdsRemote ? " · E / Shift: Detonate" : ""}</span>{loadout ? <span>{`Bombs ${loadout.bombs} / Blast ${loadout.blast} / Speed ${loadout.speed}${perkText}`}</span> : null}</p>
        {phase === "playing" ? <div className="duel-touch-row">
          <div className="duel-pad" role="group" aria-label="Move">
            {DIRECTIONS.map(({ dir, glyph }) => <button className="touch-pad-button" data-dir={dir} aria-label={`Move ${dir}`} disabled={!canPlay} key={dir} type="button"
              onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); direction.current = dir; host.current?.focus(); }}
              onPointerUp={() => { direction.current = null; }} onPointerCancel={() => { direction.current = null; }} onLostPointerCapture={() => { direction.current = null; }}
              onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); input({ type: "move", direction: dir }); } }}>
              <span aria-hidden="true">{glyph}</span>
            </button>)}
          </div>
          <div className="duel-touch-actions">
            <button className="touch-button touch-button-bomb" disabled={!canPlay} onClick={() => { input({ type: "bomb" }); host.current?.focus(); }} type="button">Bomb</button>
            {holdsRemote ? <button aria-label="Detonate remote bomb" className="touch-button touch-button-detonate" disabled={!canPlay} onClick={() => { input({ type: "detonate" }); host.current?.focus(); }} type="button">Detonate</button> : null}
          </div>
        </div> : null}
      </footer>
    </main>
  );
}
