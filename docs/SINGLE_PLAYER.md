# Single-Player Modes — Design

Status: **all four phases implemented** (Campaign Acts 1–3 and the Versus
picker), and the act-clear achievements have shipped. **Daily Fuse** has shipped
too; see [section 9](#9-daily-fuse). Notes from the build:
- Achievements: clearing every stage of an act earns "Ladder Climber" (Act 1),
  "Overclocked" (Act 2) or "Megagrid" (Act 3), each with an equippable title of
  the same name. They are derived in `calculatePlayerProgression` from the
  `CampaignProgress` the server already derives from stored campaign matches, so
  nothing new is stored. Campaign results are client-reported, so these stay
  cosmetic: they gate nothing and do not touch leaderboards. The profile, history
  and party-roster call sites all pass campaign progress; omitting it leaves the
  act titles locked.
- Versus: every bot's Overclocked variant unlocks by clearing its Act 2 stage
  (2-1 to 2-4) and uses one shared, bounded tuning (`VERSUS_OVERCLOCK`). The
  Overclocked toggle is session-only, so stored preferences are unchanged.
  Picking slot B's bot swaps the Bot Lab slots rather than creating a mirror
  skirmish.
- Bots don't model fuse timing (they flee any bomb), so stage data keeps
  `botFuseMs` at 1500 or more even though the bound allows 1200.
- Megagrid camera: `computeFollowCamera` keeps the fit-to-screen path while tiles
  stay at least 26px on screen. For boards larger than 13×11 the desktop fit
  keeps the board under the HUD strip (the measured band, or
  `DESKTOP_HUD_BANDS` before it is measured); otherwise the camera follows
  the player (about 11×9 tiles) with a minimap and edge arrows. 13×11 framing is
  unchanged on every device. The Open Core centre scales with board size.

Today single player is one mode, `player-vs-bot` ("Local Match"): one round on
the fixed 13×11 board against whichever bot sits in Bot Lab slot A (Fuse Rush by
default). The opponent can already be changed, but only from Bot Lab, so in
practice everyone plays Fuse Rush.

This document designs two modes:

1. **Campaign**: a ladder of stages. Beat Fuse Rush to unlock the next bot. After
   the whole roster, harder challenges follow: tuned bots, new arena layouts,
   two-bot gauntlets, then larger boards with a camera that follows the player.
2. **Versus**: pick any bot from a roster screen and play it. This replaces the
   hidden Bot Lab path for single-player opponent choice.

Campaign is built first. Versus is small once the campaign plumbing exists.

---

## 1. Mode model

`src/game/modes.ts` grows from two modes to three:

```ts
export type GameMode = "player-vs-bot" | "bot-skirmish" | "campaign";
```

- `player-vs-bot` stays as is and becomes **Versus** in the UI. Its opponent is
  still `botSelection["bot-a"]`, so stored profiles and preferences keep working.
- `campaign` is new. A campaign round always carries a `stageId`, and the stage
  definition decides the opponent, arena and modifiers. The player's Bot Lab
  selection is ignored.

The React mode command carries the stage:

```ts
type ModeCommand = { mode: GameMode; stageId?: CampaignStageId; sequence: number };
```

---

## 2. Campaign structure

Three acts. Each act is a short ladder; clearing a stage unlocks the next one.

### Act 1: Circuit Ladder (standard board, 1v1)

The current four bots, ordered so each one teaches something.

| Stage | Opponent | What it teaches |
| --- | --- | --- |
| 1-1 | Fuse Rush | Basics. Aggressive but overcommits, so it is the natural first opponent. |
| 1-2 | Circuit Shade | Tempo. It runs for powerups, so the player learns to contest them. |
| 1-3 | Volt Warden | Space. It traps in soft-block pockets, so the player learns to keep an exit open. |
| 1-4 | Glitch Bloom | Chaos. Its routes are unpredictable, so reading danger tiles matters. |

All four use the default arena and today's timings, so Act 1 needs no new
simulation rules: only the stage data and plumbing.

### Act 2: Overclock (standard size, modified rules)

Rematches with bounded tuning, plus arena layouts and the first two-bot fights.

| Stage | Setup |
| --- | --- |
| 2-1 | Fuse Rush **Overclocked**: starts with 2 bombs, shorter bot fuse |
| 2-2 | Circuit Shade on the **Open Core** layout (cleared centre, dense ring) |
| 2-3 | Volt Warden on the **Maze** layout (high soft-block density) |
| 2-4 | Glitch Bloom Overclocked, powerup drops tilted toward speed |
| 2-5 | **Gauntlet**: Fuse Rush + Circuit Shade at once (player vs two bots) |

### Act 3: Megagrid (large boards, follow camera)

Boards bigger than the screen. The camera follows the player, a minimap shows
the whole grid, and edge arrows point at off-screen bots.

| Stage | Board | Setup |
| --- | --- | --- |
| 3-1 | 19×15 | Volt Warden, standard rules: learn the camera |
| 3-2 | 21×17 | Circuit Shade + Glitch Bloom gauntlet |
| 3-3 | 25×19 | Final: all modifiers, two Overclocked bots |

Board sizes stay odd so the pillar pattern and corner spawns still work.

### Stage rules

- **Win condition** for v1: knock out every bot (the existing rule). The stage
  data holds an `objective` field that can only be `"knockout"` for now, so later
  objectives such as "survive 60s" are a new known ID, not new code paths.
- **Rounds:** one round per stage, matching today's loop. A stage can set
  `roundsToWin` (default 1) so later acts can use best-of-3 without changing the
  data shape.
- **Retries:** unlimited. A loss returns to the briefing with a hint drawn from
  the bot's `quirk`.
- **Stars** (0–3) for replay value, all from facts the round already reports:
  - ★ clear the stage
  - ★ clear it under the stage's par time (`durationMs`)
  - ★ clear at least the stage's block target (`blocksCleared`)

  A stage is cleared at one star. Act unlocks need clears only, never stars.

---

## 3. Simulation layer (pure, tested)

New module `src/game/simulation/campaign.ts`. It holds the stage table and the
rules over it, with no Phaser, React or I/O.

```ts
export type CampaignStageId = "1-1" | "1-2" | ... | "3-3";

export type ArenaPresetId = "standard" | "open-core" | "maze";

export type StageBotSpec = {
  profileId: BotProfileId;
  traitDelta?: Partial<BotTraitSet>;      // clamped to 0–10 after applying
  startingLoadout?: Partial<PlayerLoadout>; // clamped to MAX_LOADOUT
};

export type CampaignStage = {
  id: CampaignStageId;
  act: 1 | 2 | 3;
  title: string;                  // "Overclocked"
  brief: string;                  // one-line briefing copy
  arena: { cols: number; rows: number; preset: ArenaPresetId };
  bots: StageBotSpec[];           // 1 or 2
  modifiers: {
    botFuseMs?: number;           // bounded 1200–2400
    botMoveScale?: number;        // bounded 0.7–1.3, multiplies move delay
    powerupDropRates?: PowerupDropRates;
    specialDropRates?: SpecialDropRates; // perks (shield, vision, kick, remote), each 0–10, off when absent
  };
  objective: "knockout";
  roundsToWin: number;
  parTimeMs: number;
  blockTarget: number;
};

export type CampaignProgress = {
  stages: Partial<Record<CampaignStageId, { stars: 0 | 1 | 2 | 3; bestTimeMs: number }>>;
};

export const CAMPAIGN_STAGES: readonly CampaignStage[];
export function isStageUnlocked(progress: CampaignProgress, id: CampaignStageId): boolean;
export function getNextStage(progress: CampaignProgress): CampaignStage | null;
export function scoreStageResult(stage: CampaignStage, result: RoundFacts): 0 | 1 | 2 | 3;
export function applyStageResult(progress, id, result): CampaignProgress; // keeps best stars/time
export function resolveStageBot(spec: StageBotSpec): { profile: BotProfile; loadout: ActorLoadout };
```

All tuning is **data mapped to bounded numbers and known IDs**, the same pattern
`ARCHITECTURE.md` requires for future LLM persona patches. `resolveStageBot` is
the one place a modified profile is built, and it clamps every trait.

### Arena generalisation (needed from Act 2)

`arena.ts` currently hard-codes `ARENA_COLS`/`ARENA_ROWS`, and they are read by
`ArenaScene`, `DuelScene`, `arenaViews.ts` and `overdriveTextures.ts`.

- Add `createArena(spec: ArenaSpec, seed: number): ArenaGrid` and
  `getSpawnPoints(arena): GridPoint[]` (the four corners).
- `createInitialArena()` becomes `createArena(DEFAULT_ARENA_SPEC, 0)`, so duels,
  the realtime server and existing tests stay unchanged.
- Rendering reads `arena[0].length` and `arena.length` instead of the constants.
  The constants remain as the defaults.
- Presets change only soft-block placement (and keep spawn corners clear), so
  blast, danger and walkability rules are untouched.

### Two-bot gauntlet (Act 2-5)

`ArenaScene` already runs `bot-a` and `bot-b` in Skirmish and `player` +
`bot-a` in Local Match. A gauntlet spawns all three. The win rule becomes "the
player wins when no bots are alive and the player is". That should be a small
pure helper, `resolveRoundWinner(actors)`, with tests, rather than more branches
in `completeRound`. The `BotTurnContext.opponentTile` the bots receive stays the
player's tile, so bots do not target each other.

### Large boards (Act 3)

- **Camera:** `computeArenaBoardFit` shrinks the board to fit and never
  upscales. That is right up to about 13×11, but a 25×19 board on a phone would
  shrink to unreadable tiles. Add a pure `computeFollowCamera(viewport, board,
  { minVisibleCols: 11, minVisibleRows: 9 })` to `layout.ts` that picks a zoom
  showing about that many tiles. `ArenaScene` then uses Phaser
  `startFollow(player)` with `setBounds` on the board. Boards that fit keep
  today's path.
- **Minimap:** a second, fixed Phaser camera rendering the board at a small zoom
  in a corner (presentation only, no new React↔Phaser traffic per frame).
- **Off-screen indicators:** edge arrows tinted with each bot's accent, plus a
  pulse when an off-screen bomb is about to go off.
- **Bot AI check:** `findFirstStepToward` is an unbounded BFS, so it is correct
  on big boards; its cost is O(cells) per tick. On 25×19 (475 cells) at a
  120ms tick that is fine, but Act 3 adds a test asserting bots make progress
  toward a distant player.

---

## 4. React ↔ Phaser contract

Additions to `GameEvents` in `createGame.ts`, following the existing
`getBotSelection` pull pattern:

```ts
getCampaignStage?: () => CampaignStageId | null;   // read in startMode()
```

```ts
export type RoundCompletePayload = {
  mode: GameMode;
  winner: ScoreWinner;
  durationMs: number;
  blocksCleared: number;
  stageId?: CampaignStageId;   // present when mode === "campaign"
};
```

Phaser resolves the stage itself from the pure `CAMPAIGN_STAGES` table, so only
the ID crosses the boundary. `ArenaScene.startMode("campaign")` builds the arena
from `stage.arena`, spawns the resolved bots with their loadouts, and applies
`modifiers` where it now uses `BOT_FUSE_MS`, `BASE_BOT_MOVE_MS` and the drop
rates.

---

## 5. Persistence and trust

The house pattern is that career totals are **derived from stored `matches`**
rather than incremented, so retries can never double count. Campaign progress
follows the same pattern.

- `POST /api/matches` accepts `mode: "campaign"` with a required `stageId`
  (Zod: a known ID; the superRefine rejects a missing ID for campaign and a
  present one for other modes). Winners are `player | bot | draw`.
- Before writing, the server re-derives the player's progress from their stored
  campaign matches and rejects a result for a stage that isn't unlocked (4xx,
  `{ ok: false, error }`).
- `GET /api/profile` returns `campaign: CampaignProgress`, derived by the same
  pure `applyStageResult` folded over stored wins. No new collection, and an
  index on `{ accountId: 1, mode: 1, createdAt: -1 }` already exists.
- `player-career.ts` currently counts only `player-vs-bot` as a local match.
  Campaign rounds count as local matches too, so XP and stats include them.
- **Offline / no Mongo:** progress is mirrored in `client-storage.ts` (the
  existing localStorage helper) so dev and Mongo-less runs still advance. The
  server-derived value wins when it is available.
- **Trust level:** results stay client-reported, like Local Match today. Campaign
  progress is personal and unranked, and it must not gate anything scarce. Stars
  and clear times are not leaderboard material. `POST /api/high-scores` now
  enforces that: it refuses a campaign match (403), and `POST /api/matches`
  reports `qualifiesForLeaderboard: false` for it.

Scoring gets a `campaign` entry in `MODE_BONUS` so campaign rounds still post a
score for the personal-best line.

---

## 6. UI design

The design pass follows `/neon-fuse-ui`. Everything uses the existing `:root`
tokens; no new color token is needed, and stars use `--amber`.

### Entry point: title screen

Sign-in lands on a title screen (`TitleScreen.tsx`), not in a round. The arena
(`PhaserGame`) only mounts once a mode is picked, so nothing counts down behind
the menu. Friend modes lead as two large tiles (**Play with a friend**, **Party
Brawl**); the solo modes follow as rows: **Quick match** (Versus against the
slot A bot, straight away), **Versus**, **Campaign**, **Daily Fuse** and **Bot
Skirmish**. Versus, Campaign and Daily Fuse open their dialogs over the title
screen and enter the arena when a fight starts. **Main menu** on the pause
screen or a results dialog unmounts the arena and returns here, as does leaving
a friend lobby. On a device's first visit, How to play opens over the title
screen. The title's **Menu** (`ShellMenu`) holds music, tracks, scores, bots,
the legal pages and sign out.

### In the arena: stat strip and pause screen

A round shows only what the round needs, on every screen size:

- **Stat strip** (`.hud-top`): one row of one-line chips (status, bombs, blast,
  speed, perks, then the stage, Daily modifier or record) and a **Pause** button
  at the right end. No brand title, mode buttons or inline links.
- **Key hints** (`.control-strip`, keyboard devices only) show through the
  countdown and fade once the round is live.
- **Pause screen** (`PauseScreen.tsx`), opened by Pause, Escape or switching
  away from the tab: Resume, Restart round and Main menu; Music and Show blast
  zones toggles; Tracks, High Scores, Bots, How to play, Settings, the Discord
  party and Profile; a key list on keyboard devices; legal links and sign out.
  A dialog opened from it closes back to it. Escape or a click outside resumes.
- **Pausing really freezes the round.** `GameShell` passes `paused` to
  `PhaserGame`, which sets the `paused` registry key; `ArenaScene` pauses its
  scene (update, timers and tweens stop). Phaser's scene clock keeps following
  the game loop, so on resume the scene moves its stored timestamps forward by
  the pause (round clock, bot move times, shield grace, remote arming, kick
  slides). A pause never counts against par time.
- **After a round**, the results (Campaign, Daily Fuse, or High Scores after
  Versus and Skirmish) offer the next step, including **Main menu**.
- Friend matches are server-run and can't pause. Their header hides the brand
  while a round counts down or plays, leaving the round chip and Leave.

### Phone arena layout

- Bombs, Blast and Speed chips show icon and number; the word stays for screen
  readers.
- Safe areas come from the `--safe-*` tokens in `globals.css`. They prefer
  Discord's `--discord-safe-area-inset-*` variables, because `env()` doesn't
  reach the Activity's iframe in Discord's mobile app, and fall back to `env()`.
- `GameShell` measures how far the HUD reaches down and the touch controls reach
  up (`useMeasuredBands`) and passes them to Phaser as
  `touchControlsLayout.measured` (also when the game is first created, since the
  bands are usually measured before Phaser loads). `computeReservedBands` uses
  them in portrait instead of its fixed fallbacks, so chips that wrap, the
  D-pad's real size and the safe areas never cover the board. On desktop and
  landscape screens it reserves the measured strip height at the top. With those bands and a 26px minimum
  tile, the standard 13×11 board shows whole on 360px-wide phones; only Act 3's
  bigger boards follow the player.

### Campaign screen (dialog)

Reuses the `.admin-dialog` frame (corner ticks) and the two-column
`.bot-lab-grid` structure.

```
┌ CAMPAIGN ───────────────────────────────── Close ┐
│ [ Act 1 ] [ Act 2 🔒 ] [ Act 3 🔒 ]   ← aria-pressed
│ ┌──────────────────┐  ┌───────────────────────┐ │
│ │ ● 1-1 Fuse Rush ★★☆ │  │ [portrait]  STAGE 1-3  │ │
│ │ │                │  │ Volt Warden            │ │
│ │ ● 1-2 Circuit S. ★☆☆│  │ "Trap-setting defender"│ │
│ │ │                │  │ INTEL  Keeps exits...  │ │
│ │ ◉ 1-3 Volt W.  NEXT │  │ [13×11] [1v1] [Par 1:30]│ │
│ │ │                │  │ ★ Clear ★ Par ★ 12 blocks│ │
│ │ ○ 1-4 Glitch B.  🔒 │  │        [ START STAGE ] │ │
│ └──────────────────┘  └───────────────────────┘ │
└──────────────────────────────────────────────────┘
```

- **Ladder (left):** a vertical "circuit trace" of stage cards joined by a 1px
  `--line` connector that turns `--line-strong` once cleared. New classes:
  `.campaign-ladder`, `.campaign-stage-card` (added to the chamfer card list in
  the "Overdrive surfaces" block), `.campaign-stars`. State is shown through
  attributes, never extra classes: `aria-pressed` for the selected card and
  `data-state="cleared|next|locked"`. The next stage glows `--cyan` and cleared
  stages show a `--green` tick.
- **Briefing (right):** `.campaign-briefing`, `aria-live="polite"`.
  `<FusebotPortrait>` for each opponent (two for a gauntlet), the bot `tagline`,
  the `quirk` as "Intel", modifiers as `.trait-pill`s, the three star goals, and
  a primary `.command-button` "Start stage".
- **Locked stages** stay focusable buttons with `aria-disabled="true"`. The
  briefing explains how to unlock them ("Clear 1-2 to unlock") and Start is
  disabled.
- **Act tabs:** a segmented `aria-pressed` group. Locked acts show their unlock
  rule.
- **≤760px:** one column. The ladder becomes a horizontal, scroll-snapped strip
  of portrait chips above the briefing, and Start stays reachable without
  scrolling.
- **Escape / backdrop close:** wired into the existing `keydown` handler in
  `GameShell`.

### In-match HUD

- In campaign mode the **Record** chip becomes a **Stage** chip
  (`1-3 · Volt Warden`) using `.hud-chip`. Gauntlets show a bot-count chip
  ("Bots 2/2").
- The existing goal line reads `Goal: Clear stage 1-3 · Par 1:30`.
- `RoundBanner` gains a campaign caption ("Stage 1-3 cleared") by mapping a new
  status string, following its "add callouts here" rule.

### Result panel

Shown after the KO/Down banner settles, in place of the generic result in
campaign mode. Dialog semantics.

- **Win:** stars fill one by one in `--amber` with a glow (no animation under
  `prefers-reduced-motion`; the existing `motionPreference.ts` covers Phaser,
  and CSS uses the media query). Buttons: **Next stage** (primary), Retry,
  Campaign map. Unlocking a new act shows a one-line callout.
- **Loss:** **Retry** (primary), Campaign map, plus an Intel tip from the bot's
  quirk.
- New classes: `.campaign-result`, `.campaign-star[data-earned]`.

### Versus picker (later phase)

A dialog with the four bots as large `.bot-roster-button` cards with portraits,
plus the existing detail panel (reuse the Bot Lab detail markup), and a "Fight"
button. It writes `botSelection["bot-a"]` exactly as Bot Lab does today, so
preferences and Mongo shape are unchanged. All base bots are always available.
Campaign clears unlock their **Overclocked** variants here as a reward, not a
gate.

---

## 7. Delivery plan

Each phase is one reviewable PR that passes the full gate (lint, typecheck,
test, build, e2e).

**Phase 1: Campaign foundation (Act 1)**
1. `campaign.ts` with the Act 1 stage table, unlock, stars and progress folding,
   plus `campaign.test.ts`.
2. `GameMode` `"campaign"`; `getCampaignStage` and `stageId` on the
   `GameEvents` contract; `ArenaScene.startMode` reads the stage (Act 1 needs
   only opponent selection).
3. Match schema and scoring for `campaign`; server-side unlock check;
   `GET /api/profile` returns derived `campaign`; career counts campaign
   rounds; localStorage mirror.
4. Campaign screen, briefing, Stage HUD chip, and result panel.
5. e2e: open Campaign, see 1-1 unlocked and 1-2 locked, start 1-1, and see the
   Stage chip. Unit tests for schema refinements.

**Phase 2: Overclock (Act 2)**: `createArena(spec)` and presets, bot
modifiers via `resolveStageBot`, the gauntlet win rule, and the Act 2 stage
data.

**Phase 3: Megagrid (Act 3)**: variable board dimensions in rendering,
`computeFollowCamera`, follow camera, minimap, off-screen indicators, and a
large-board bot test.

**Phase 4: Versus picker**: the roster dialog, the mode-row change, and
Overclocked variant unlocks.

---

## 8. Open decisions

| Question | Recommendation |
| --- | --- |
| One round or best-of-3 per stage? | One round in Act 1 for pace; data supports more later. |
| Lock Versus opponents behind the campaign? | No. Base bots stay free; campaign unlocks Overclocked variants. |
| Server-persisted or local-only progress? | Server-derived from `matches` with a local mirror, matching career totals. |
| New bot personalities for Acts 2–3? | Not needed for the plan as written. A final boss would need a new `BotProfileId`, Fusebot art, and a profile-schema enum update. |
| Achievements/titles for clears? | **Shipped.** Yes, in Phase 1 or 2: "Ladder Climber" (Act 1), "Overclocked" (Act 2), "Megagrid" (Act 3), derived like the existing achievements. |

---

## 9. Daily Fuse

One seeded challenge per day, with a rotating modifier and a streak counter.
It is personal, unranked and cosmetic: it gates nothing and never reaches the
leaderboard.

### Rules (`src/game/simulation/daily.ts`)

- `getDailyChallenge(dateKey)` builds the day from a `YYYY-MM-DD` key, and
  returns null for a malformed key. Nothing in the module reads the clock; the
  caller passes the date in.
- The **modifier** rotates by day number through `DAILY_MODIFIERS` (8 entries),
  so it changes every day, and the 8-day cycle keeps any one modifier from
  settling on a fixed weekday. Each entry
  uses the bounded stage values (`botFuseMs`, `botMoveScale`,
  `powerupDropRates`) and goes through `clampModifiers`. Bot fuses stay at
  1500ms or more, because bots don't model fuse timing.
- **Board, layout and bots** come from an FNV-1a hash of the date feeding a
  seeded generator:
  - Boards are odd sizes from 11×9 to 19×15, weighted toward sizes that keep
    the fit-to-screen camera: up to 13 columns and 13 rows fit on 390px+ phones
    and 1280×720 laptops. Three larger boards (15×13, 17×13, 19×15) are
    occasional Megagrid days where phones follow the player. A unit test checks
    that at least 70% of a year's days fit on phones and 90% on a laptop.
    Phones narrower than 390px follow the player even on 13×11, as they already
    do in Versus.
  - The layout is one of `standard`, `open-core` or `maze`. The arena seed is
    one of five values, because `createArena`'s soft-block pattern repeats every
    five, so day-to-day variety comes mostly from size, layout, bots and
    modifier.
  - One bot, or two distinct bots on about a quarter of the days with at least
    a standard board's worth of cells. Trait deltas are −1 to +1, and solo bots
    sometimes start with 2 bombs or 3 blast. Everything goes through
    `resolveStageBot`.
- The scene also seeds the bots' decisions from the day, so a retry faces the
  same bots.
- `deriveDailyProgress(wins)` folds stored daily wins into `DailyProgress`:
  distinct days cleared, longest streak, the run ending at the last clear, best
  time, and the three most recent cleared days with their fastest time (enough
  to answer "is today cleared?" across the date window). It sorts and
  deduplicates first, so replays, gaps and out-of-order rows give the same
  result. `getCurrentStreak(progress, todayKey)` keeps a streak alive until the
  end of the day after the last clear.

### The day is UTC

"Today" is the **UTC** calendar date, so every player shares one challenge.
The browser computes the key with `utcDateKey(new Date())` when Daily Fuse
opens. The server accepts a submitted `dateKey` only within one day of its own
UTC date (`isDailyKeyInWindow`). That tolerates players whose local evening is
already tomorrow in UTC, slightly wrong clocks, and a round that spans midnight;
anything staler or further ahead is rejected with a 400 before MongoDB is
touched. The briefing tells players that a new fuse lights at midnight UTC.

### Wiring

- Mode `daily` (`hasHumanPlayer` is true). The React mode command carries a
  `dateKey`, which crosses the boundary through `GameEvents.getDailyDateKey`.
  `ArenaScene.startMode` builds everything else from `getDailyChallenge`,
  sharing the campaign path's scripted bots and modifiers. A missing or invalid
  key plays as Versus. `RoundCompletePayload` reports the `dateKey`.
- `POST /api/matches` accepts `mode: "daily"` with a required, well-formed
  `dateKey` (Zod; the key is rejected on every other mode), then checks the date
  window. Winners are `player | bot | draw`. The round scores through
  `MODE_BONUS` like a local match, but the route skips the leaderboard lookup
  and reports `qualifiesForLeaderboard: false`.
- `POST /api/high-scores` refuses a daily match (403), so a client can't post
  one by match ID. The high-score mode schema is unchanged. Impossible block
  counts for the day's board are rejected like any other mode.
- Progress is derived from stored daily wins by `loadDailyProgress` (no new
  collection; the existing `{ accountId, mode, createdAt }` index covers it) and
  returned as `daily` by `GET /api/profile`. Daily rounds count as local matches
  in career stats and XP, and history labels them "Daily Fuse: <bot>".
- The browser mirrors progress under `neon-fuse:daily-progress` for Mongo-less
  runs. The server-derived value wins when the profile loads.

### UI

- **Entry point:** the **Daily Fuse** row on the title screen, with a "Ready"
  or "Streak N" status. Daily isn't a campaign stage, so it doesn't go on the
  Campaign screen. After a round, its results dialog offers Play again, the
  briefing and Main menu.
- **Briefing (`DailyScreen`):** today's rule as the one loud `--amber` card,
  the opponents with their intel, board facts, the current streak as a large
  numeral, longest streak, days cleared and best time, and Play (or Replay once
  cleared). At ≤760px it is one column and Play sticks to the bottom.
- **Result (`DailyResultPanel`):** replaces the High Scores dialog after a
  daily round, with time, blocks, streak and score, a streak or best-time
  callout, and Play again or Retry plus Daily briefing.
- The HUD shows a `Daily Fuse · <modifier>` stage chip, the goal line names
  the opponents and rule, and `RoundBanner` says "Daily Fuse cleared".

### Trust level

Daily results are client-reported, exactly like Local Match: the browser runs
the round and posts the outcome. The server checks the shape and the date
window, but not the outcome itself. A player can replay as often as they like
(only the best time per day is kept), and the window lets them claim tomorrow
up to a day early. That is acceptable because Daily Fuse is a personal habit
tracker. Streaks are not called verified, are not leaderboard material, and
must not gate anything scarce. Making them competitive would need the
authoritative-server path that duels use.


## 10. Perks

Perks are one-of-a-kind pickups a fighter either holds or does not. They drop
from their own table (`choosePowerupDrop` in `src/game/simulation/powerups.ts`)
only on blocks where the classic roll gave nothing, so switching perks on never
moves a classic upgrade. `src/game/simulation/perks.ts` lists which perks each
mode drops; a stage or Daily Fuse modifier can override it with
`specialDropRates` (0–10). Perks last for the round. `classicBaseline.test.ts`
pins the classic drops, campaign bot loadouts and bot decisions so perk work
cannot shift par times or stars unnoticed.

| Perk | Rule | Where it drops |
| --- | --- | --- |
| Shield (`shield.ts`) | Absorbs one blast, then protects for a 1 s grace. One shield covers a whole chain. | Versus, Bot Skirmish, Party Brawl |
| Vision (`vision.ts`) | Shows every bomb's blast zone. **Blast zones are hidden by default.** | Every mode |
| Kick (`kick.ts`) | Walking into a bomb sends it sliding one tile per 100 ms until something blocks it; the kicker stays put. No damage or stun on impact. Bots never kick, but avoid a sliding bomb's stopping tile. | Versus, Bot Skirmish, Party Brawl |
| Remote (`remote.ts`) | Bombs planted while holding it get a 4 s fuse and can be set off from 250 ms after planting with **E**, **Shift** or the **Detonate** touch button; each press sets off the oldest one. Bots set theirs off once they are clear and a rival is caught, or after their normal fuse. | Versus, Bot Skirmish, Party Brawl |

### Blast zones and Vision

The danger overlay that lights up the tiles a bomb will hit is hidden unless
the player holds Vision. Bombs, fuse sparks, the urgent pulse and the off-screen
bomb arrows still show. Spectators (Bot Skirmish, or a fighter who is out) see
the overlay, and **Show blast zones** on the pause screen turns it on for players
who want it always (stored on the device). Bots read danger directly, so Vision
never changes how they play.

Local rounds still do not chain bombs (a blast never sets off another bomb), as
before perks; the duel and Party Brawl do. Remote and Kick follow each mode's
existing rule.

Campaign stages 1-1 to 1-3 start the player with Vision
(`playerStartingLoadout`, clamped like a bot's starting loadout) while the
ladder teaches blast reading. Vision is the only perk that drops in campaign and
Daily Fuse, so stage bots, modifiers and drops are otherwise unchanged; par
times were set with the overlay on, so Act 1 and later pars need a play-test.
