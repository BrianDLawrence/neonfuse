# Architecture

Neon Fuse is a browser-based 2D bomber game.

See the [interactive capability map](capability-map.html) for a code-reviewed view of implemented functionality, planned systems, and current hardening priorities.

See [SINGLE_PLAYER.md](SINGLE_PLAYER.md) for the planned Campaign and Versus modes.

- Next.js owns app routing, API routes, deployment, and server-only integrations.
- React owns HUD, menus, match setup, result screens, and settings.
- Phaser owns the active game canvas, rendering, animation, input plumbing, camera, and effects.
- Simulation modules own game rules and should be testable without Phaser.
- MongoDB stores durable data such as match history, profiles, maps, and leaderboards.

## Directory Responsibilities

`src/app`

Next.js routes and API endpoints. API routes validate inputs and perform server-side work such as MongoDB writes.

`src/components`

React UI components and DOM overlays.

`src/game/scenes`

Phaser scene orchestration. Scenes adapt simulation state into sprites, tweens, camera movement, and effects. Scenes should stay thin.

`src/game/presentation`

Cosmetic building blocks the scenes share: generated textures (`overdriveTextures.ts`), the animated `FusebotView` character, bomb and danger-tile views, block sprites and the explosion effect. These modules read resolved simulation data, such as blast tiles and danger tiles, and never decide outcomes. `fusebotArt.ts` uses only the Canvas 2D API, with no Phaser import, so React can draw the same character portraits.

`src/game/simulation`

Pure game rules: arena layout, walkability, bombs, blast calculation, bot decisions, damage, powerups, and win conditions.

`src/game/createGame.ts`

The Phaser boot boundary used by the React mount component.

`src/lib`

Server/shared infrastructure such as MongoDB helpers and request schemas.

## Core Boundary Rule

Gameplay rules should not depend on Phaser.

Good:

```ts
calculateBlast(arena, origin, range);
```

Avoid:

```ts
calculateBlast(scene, sprite, camera, tweens);
```

This keeps gameplay rules testable and lets Phaser remain a presentation layer.

## Game Loop Model

The current bot-skirmish loop is:

```text
Round starts
Player and bot spawn
Movement unlocks
Bombs are placed
Blast resolves
Damage and winner are evaluated
Result is posted to /api/matches
Round can reset
```

Future gameplay systems should fit this loop before introducing new scene-level state.

## State Ownership

Simulation state:

- Arena grid cells
- Entity tiles
- Bomb blast rules
- Powerup rules
- Round result rules

Phaser render state:

- Sprites
- Containers
- Tweens
- Textures
- Camera shake
- Particles and temporary effects

React UI state:

- HUD values
- Menus
- Local score display
- Selected game mode

Server state:

- Persisted match results
- Profiles
- Leaderboards
- Generated map or challenge metadata

## Leaderboard trust boundary

Local rounds run in the browser, so a match's winner, duration and cleared
blocks are client-reported. The server cannot replay them. It bounds them with
the pure rules in `src/game/simulation/plausibility.ts`:

- `POST /api/matches` recomputes the score and rejects, with a 400 before any
  MongoDB access, a result the game cannot produce: more cleared blocks than the
  round's board holds (counted from `createArena`), or a decided or
  block-clearing round shorter than the first possible blast (`REMOTE_ARM_MS`).
- Only Versus and Skirmish rounds are leaderboard-eligible (`isRankable`).
  Campaign and Daily Fuse stay personal and are never offered to the board.
- `POST /api/high-scores` re-checks the stored facts (403 for an unranked mode,
  422 for implausible facts), recomputes the score, and writes the recorded
  facts once per match (`$setOnInsert`); a resubmission only refreshes the name.
- `fetchHighScores` applies the same bounds when reading, so older rows outside
  them are hidden, not deleted.

These bounds shrink what a forger can claim; they do not verify honest play. A
forged perfect clear (all blocks, first-blast speed) is still accepted. Closing
that needs server-owned simulation, as duels already have.

## Player Profiles

Better Auth owns authentication records; Neon Fuse owns gameplay profiles in the
`player_profiles` collection. The profile key is the stable private player ID
derived by `getAuthenticatedPlayer`, never a mutable Discord name or avatar URL.

- `GET /api/profile` creates or refreshes the authenticated player's profile.
- `PATCH /api/profile` accepts only the bounded preference fields defined in
  `src/lib/schemas/profile.ts`.
- Verified Discord names and avatars are refreshed from the authenticated
  identity and cannot be supplied by the browser.
- Progression is derived by the pure rules in `src/game/simulation/progression.ts`
  from career totals; the browser cannot submit XP, levels, achievements, or
  unlock arrays.
- Local matches award modest, unranked XP. Verified Discord duels award more XP
  and are the only source for duel achievements because their results are owned
  by the realtime server.
- `PATCH /api/profile` accepts a known `equippedTitle` ID only after the server
  re-derives the authenticated player's unlocked titles. All other progression
  fields remain read-only.
- `GET /api/profile/history` returns bounded, cursor-paginated career history for
  the authenticated player only.
- Career totals are derived from stored `matches` and uniquely keyed
  `duel_results`, so retries cannot increment a counter twice and existing
  results are included without a migration.
- Local records remain visibly unranked because their match facts are
  client-reported. Duel records are marked verified because the realtime server
  owns their simulation and result write.
- Local progression is suitable for personal milestones, not scarce rewards or
  competitive rank, until local match facts become authoritative.
- A future denormalized projection must preserve `roundId` as its idempotency key.
- The profile also keeps `lastSeenAt` and server-only `lastSeenBySurface.{web,discord-activity}`
  (when the player last loaded their profile on each surface). Neither is sent to
  the browser; both go with the profile on account deletion.
- `matches` documents carry a server-set `source` (`web` or `discord-activity`)
  taken from the authenticated identity, never from the request body.
- The profile upsert returns the document as it was before the load
  (`returnDocument: "before"`). `src/lib/usage-rollup.ts` turns that into a pure
  `$inc` plan for the `usage_daily` collection: one document per UTC day
  (`_id: "YYYY-MM-DD"`) holding counters only (`opens`, `active`, `activeByAge`),
  with no player IDs, names or hashes. Only `GET /api/profile` counts an open. The
  write runs after the response through `src/lib/after-response.ts` and can never
  change or fail the profile response. Account deletion needs nothing from
  `usage_daily` because it holds no per-person data.

## Discord Social Layer

The Activity party is a private, instance-scoped social surface rather than a
global player directory.

- `GET /api/social/party` accepts only a short-lived Activity bearer token.
- The server rechecks the caller and roster against Discord's Activity Instance
  API; the browser cannot submit member IDs or inspect arbitrary profiles.
- Public party cards contain only display name, avatar, equipped title, level,
  and verified duel record. Discord IDs and internal player IDs never cross the
  API boundary.
- Party career and progression values are derived from the same durable match
  records used by the private profile screen.
- React owns the party dialog and invokes Discord's native invite command through
  `AuthGate`; the SDK object is not exposed to game or simulation code.
- Participant updates trigger a bounded roster refresh, while the authoritative
  WebSocket service continues to own duel admission and live match state.

## Owner Admin Screen

`/admin` is an owner-only operations screen, separate from the game UI and never
linked from it. Its server page and every `/api/admin/*` route each run
`getAdminAccess` (`src/lib/admin-access.ts`), which reads only the Better Auth
cookie and an allowlist of Discord IDs; everyone else gets the same 404 as an
unknown path. The page renders no data: the React dashboard in
`src/components/admin/` fetches it from the admin API. Health reads reuse
`src/lib/health.ts` (shared with the public `/api/health`) and
`src/lib/admin-health.ts`, which fetches the realtime `/health` from an
environment URL only. Usage reads (`/api/admin/usage`) combine the counters-only
`usage_daily` rollup with counts grouped inside MongoDB from `player_profiles`,
`matches`, `duel_results` and `party_series` (`src/lib/admin-usage-queries.ts`);
the day bucketing, "not counted" handling and retention maths are pure functions
in `src/lib/admin-usage.ts`, and the charts are plain SVG in
`src/components/admin/`. Only counts and day keys leave the server. Their read
indexes come from `ensureAdminReadIndexes`, which only the admin route awaits.
See [Operations](OPERATIONS.md#admin-usage-screen).

## Data Flow

```mermaid
flowchart LR
  Input["Keyboard Input"] --> Scene["Phaser ArenaScene"]
  Scene --> Sim["Simulation Rules"]
  Sim --> Scene
  Scene --> ReactHUD["React HUD Callbacks"]
  Scene --> API["/api/matches"]
  API --> Mongo["MongoDB"]
```

## Testing Strategy

Unit tests should cover pure simulation behavior:

- Arena creation
- Walkability
- Blast propagation
- Block destruction
- Bot decision helpers
- Win/loss resolution helpers

## Bot AI

Bot decisions live in pure simulation modules, not Phaser scenes.

- Bot profiles use bounded traits such as aggression, powerup greed, block greed, risk tolerance, and patience.
- Bot actor IDs (`bot-a`, `bot-b`) are match slots. Bot profile IDs such as `fuse-rush` or `circuit-shade` describe personality, texture, trait values, and info-screen copy.
- React owns bot roster selection and sends the selected profile IDs across the Phaser boundary when a round starts.
- The simulation brain returns intents such as wait, move, or plant bomb; Phaser adapts those intents into sprites, tweens, bombs, and HUD updates.
- Future LLM-generated bot personality changes must be structured, validated, and mapped to known profile fields or bounded trait values before they affect gameplay. LLM output may patch persona data, but it must not emit arbitrary live game logic.

Browser or integration tests can come later for:

- Game loads
- Player can move
- Bomb explodes
- Match result is posted

## Security Notes

- MongoDB access is server-only.
- Never expose `MONGODB_URI` to client code.
- API routes must validate request bodies.
- `.env` must not be committed.
- Client-submitted match results are untrusted.
- Competitive multiplayer requires an authoritative server, not client-submitted outcomes.

## AI Boundary

OpenAI API calls must happen server-side only.

LLM output may generate flavor, recommendations, bot profiles, map metadata, post-match coaching, and challenge descriptions. LLM output must not directly mutate live simulation state.

Any LLM response that affects gameplay must use structured JSON, be validated, and map to known game rule IDs or bounded numeric ranges.

Do not call OpenAI APIs from Phaser scenes or React client components.

## Deployment

Vercel hosts the Next.js app and API routes.

Two-player Discord matches use the dedicated Node/WebSocket service in `server/`.
See [multiplayer setup and architecture](MULTIPLAYER.md).

The initial release runs one bounded realtime process. Public health contracts,
sanitized operational events, capacity ceilings, incident response, and the
future shared-room routing requirements live in [the operations runbook](OPERATIONS.md).

## Merge Checks

Before merging:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:e2e   # browser tests against the production build
```
