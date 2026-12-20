# Production operations

This runbook covers the initial Discord App Directory release topology: one
Next.js deployment and exactly one persistent realtime process. It defines the
checks and limits that can be enforced in code while room ownership remains
process-local.

## Health contracts

Monitor both public endpoints:

- `https://<app-host>/api/health` checks MongoDB connectivity, Better Auth,
  Discord Activity configuration, and multiplayer admission configuration. It
  returns `200` only when every check is ready and never returns driver errors or
  secret values.
- `https://<realtime-host>/health` reports persistence state and aggregate room,
  connection, and queued-result counts. It returns `503` while draining or when
  configured persistence becomes unavailable. A service intentionally started
  without MongoDB returns `200` with `status: "degraded"` until persistence is
  configured.

Both responses set `Cache-Control: no-store`. Neither response includes player,
room, Discord, database, or credential identifiers.

## Production health check

Automated GitHub Actions uptime checks are disabled. Run the health probe
locally when needed:

```bash
APP_HEALTH_URL=https://<app-host>/api/health \
REALTIME_HEALTH_URL=https://<realtime-host>/health \
npm run healthcheck:production
```

## Sanitized error monitoring

Next.js `onRequestError` and known failure boundaries emit single-line JSON
events. The realtime process uses the same event format for startup and result
persistence failures. Vercel and Render can retain or drain these events without
receiving raw error messages, stacks, request headers, tokens, database URLs, or
player/room identifiers.

Alert on these event names:

- `request.unhandled-error`
- `activity.session.failed`
- `account.deletion.failed`
- `social.party.failed`
- `multiplayer.ticket.failed`
- `health.database.failed`
- `admin.access.failed`
- `server.startup.failed`
- `result.persistence.failed`
- `result.party.rejected` (a Party Brawl result failed its schema and was not
  stored; it points to a server bug, never to client input)

Treat `server.startup.failed` and sustained `result.persistence.failed` events as
release-blocking. A `persistence.disabled` warning is expected only in local or
explicitly unranked environments.

## Admin usage screen

`https://neonfuse.app/admin` is an owner-only screen. It shows a health strip
(the web checks from `/api/health`, the realtime service's `/health`, MongoDB
size and document counts, and capacity gauges) and, below it, usage charts read
from `/api/admin/usage` (see [Usage section](#usage-section)).

Environment (Vercel **Production** only, then redeploy; nothing on Render):

| Variable | Required | Meaning |
| --- | --- | --- |
| `ADMIN_DISCORD_IDS` | yes | Discord user IDs allowed in, comma or space separated, at most 10. Copy yours with Discord's Developer Mode (User Settings → Advanced), then right-click your name → Copy User ID. |
| `ADMIN_REALTIME_HEALTH_URL` | no | The realtime `/health` URL, `https://` only. Defaults to `NEXT_PUBLIC_MULTIPLAYER_URL` with `wss` → `https` and the path set to `/health`. |
| `ADMIN_MONGO_STORAGE_LIMIT_MB` | no | Your MongoDB tier's storage limit in MB (512 on Atlas M0), to draw storage as a gauge. |

To open it, sign in first at `https://neonfuse.app/` with **Continue with
Discord**, then go to `https://neonfuse.app/admin`. There is no sign-in prompt or
link to it in the game. It must be the primary domain (`BETTER_AUTH_URL`):
`*.vercel.app` and Preview URLs do not carry the session, and inside the Discord
Activity the page is always a 404 because the iframe has no web session cookie.

**A 404 means one of:** not signed in on this domain, signed in with a Discord
account that is not listed, `ADMIN_DISCORD_IDS` unset or invalid on this
deployment, or no redeploy since it was set. The response is the same in every
case on purpose. Check the Vercel logs for `admin.disabled` (the list has no
valid ID) and `admin.denied` (a signed-in account that is not listed).

Thresholds on the screen:

- Capacity gauges (connections, rooms, storage) read **Review at 70 %** (140 of
  200 connections, 70 of 100 rooms, the capacity-review line below) and
  **Critical at 90 %**. A full Party Brawl takes 4 connections, so connections
  bind first.
- Realtime **Degraded** means it is running without persistence; **Unready**
  means persistence failed; **Draining** means a deploy is replacing it. A small
  "Up for" value is a recent restart. "Waiting to save" above zero and growing is
  a result-write backlog.
- Realtime **Unreachable** means no valid answer to `/health` within 4 seconds.
  The URL comes only from the environment; redirects are refused.

The health panel refreshes every 30 seconds while the tab is visible and is read
at most once per 10 seconds per server instance. `/api/admin/*` allows 60
requests a minute per client and is never cached.

Log events (single-line JSON, no identifiers):

- `admin.access` (info): an allowlisted owner opened the screen, once per page load.
- `admin.denied` (info): a signed-in account that is not listed was refused.
- `admin.disabled` (warn, once per instance): `ADMIN_DISCORD_IDS` has no valid ID.
- `admin.access.failed` (error): the session lookup failed; the request got a 404.
- `usage.query.failed` (warn, at most once a minute per section and instance):
  one part of the usage section could not be read and shows as Unavailable.
  `fields.section` names the part and `fields.timedOut` says whether it hit the
  8 s query limit. No error text is logged.
- `usage.indexes.failed` (error): the usage read indexes could not be built; the
  reads still run, only slower, and the build is retried on the next request.

Vercel keeps runtime logs only briefly, so these are not a long-term audit trail.

### Usage section

All days are **UTC days**, the same as Daily Fuse, and the last day is today,
still counting. Choose 7, 30 or 90 days (`GET /api/admin/usage?range=7d|30d|90d`,
default 30d; any other value is a 400 for the owner and the usual 404 for
everyone else). Each range is read at most once a minute per server instance, so
figures can be a minute old. The response holds counts and day keys only, never
IDs, names or error text.

What each part shows and where it comes from:

| Part | Shows | Source | History |
| --- | --- | --- | --- |
| Players | All players; active in the last 24 h, 7 d, 30 d | `player_profiles` count and `lastSeenAt` (also moved by a settings save) | now |
| Players chart | New players (bars), active players, players who finished a round | `player_profiles.createdAt`; `usage_daily.active.all`; distinct players in `matches` and `duel_results` | active from the rollup start, the rest full history |
| Web and Discord | Active players or opens per surface | `usage_daily.active` / `usage_daily.opens` | rollup start |
| Rounds | Finished rounds per day and by mode; Party Brawl series | `matches` (reported by the game), `duel_results` (no mode = duel, `party` = Party Brawl), `party_series` | full history |
| Daily Fuse | Players, rounds and wins per puzzle date | `matches` with mode `daily`, by `dateKey` | full history |
| Campaign | Players who played and who cleared each stage in the range | `matches` with mode `campaign` | full history |
| Coming back | Day 1, 7, 14 and 30 return rates by join day | `usage_daily.activeByAge` ÷ new players that day | return days from the rollup start |

**Not counted is not zero.** The daily counters started on **2026-12-20**
(the first `usage_daily` document). Days before it show as *Not counted* and
charts draw a gap with a "Counting began" mark; a later day with no document is a
real 0. A player who stays in one tab past midnight UTC is not counted active the
next day until they reload.

**Reading Coming back.** Of the players whose profile was created on day X, Day
N is the share who opened the game on exactly day X+N (not "within N days", which
the counters cannot tell). Each cell shows the percent and "returned of joined",
so small groups are not over-read. *Not yet* means the return day has not
happened; *Not counted* means it came before the rollup started; a cyan value
"so far" is today's and can still grow. The **All days** row sums only finished
days. Players who joined on 2026-12-19 have the first Day 1 value (on
2026-12-20); Day 7 values start from 2026-12-27. A rate is capped at 100 %,
because a deleted account leaves the joined count but not past counters.

**Known limits.** Rounds are as reported (solo rounds come from the game client,
rate-limited). A person on both surfaces counts once in each surface line. A few
players migrated from older IDs can count twice in "finished a round". New
players are not split by surface because the profile only records the last
surface used.

**Indexes.** The first usage request after a deploy builds five read indexes
(`matches {createdAt, mode, accountId}`, `duel_results {createdAt, mode}`,
`party_series {createdAt}`, `player_profiles {createdAt}` and `{lastSeenAt}`),
so it can take longer. Game routes never wait for these. If a collection grows to
millions of rows, build them in Atlas before deploying.

## Usage rollup

Each `GET /api/profile` (an app load on the web or in the Discord Activity)
adds to one `usage_daily` document per UTC day, `_id: "YYYY-MM-DD"`. It holds
counters only, never player IDs, names or hashes:

- `opens.web` / `opens.activity`: app opens ("launches"). Every load counts,
  reloads included. Preference saves (`PATCH /api/profile`) and history reads do
  not.
- `active.all`, `active.web`, `active.activity`: players who opened the game that
  UTC day, each counted once per day (and once per surface). "Already seen today"
  comes from the profile's own `lastSeenAt` and `lastSeenBySurface`, so a person
  on both surfaces counts once in `all` and once in each surface.
- `activeByAge."0"`…`"30"`, `"31+"`: today's active players by whole UTC days
  since their profile was created, for D1/D7/D30 retention against new players
  per day read from `player_profiles.createdAt`.

History starts on the day this shipped; it cannot be backfilled. A player who
keeps one tab open past UTC midnight is not counted active the next day until
they reload.

The write runs after the response, with a 2 s `maxTimeMS`, and never changes or
fails the profile response. Failures log a `usage.rollup.failed` warning at most
once a minute per instance, with a count of skipped repeats and no error text.
To stop the writes, set `USAGE_ROLLUP_DISABLED=true` in Vercel and redeploy.
Documents are kept indefinitely (about 1 KB per day) and are not part of account
deletion because they contain no per-person data.

## Initial realtime capacity

The launch configuration is deliberately bounded to one process:

- `MAX_REALTIME_CONNECTIONS=200`
- `MAX_REALTIME_ROOMS=100`
- two seats per duel room; four seats per Party Brawl room, of which bots
  fill the empty ones without using a connection
- 40 client messages per second per connection
- 8 KiB maximum WebSocket payload

One Activity instance can hold both a duel room and a party room. A full party
of four people uses four connections, so 200 connections hold 50 full parties
against 100 duels; the connection ceiling, not the room ceiling, binds first
when parties are busy. Each bot decides about twice a second on the existing
50 ms room tick, so bots add CPU but no sockets or timers.

These are safety ceilings, not a load-tested service-level guarantee. Excess
WebSocket upgrades receive `503 Service Unavailable` with `Retry-After: 5`.
During deployment shutdown, existing clients receive WebSocket code `1012`
(`Service Restart`) so the client reconnect path can take over.

Use the aggregate `/health` capacity values during a test event. Schedule a load
test and capacity review before either connections or rooms remain above 70% of
their configured maximum, or before promotion is expected to create that load.
Only raise the ceilings after measuring CPU, memory, event-loop responsiveness,
snapshot latency, reconnect behavior, and result-write backlog on the actual
host plan.

## Horizontal scaling plan

Do not add a second replica while rooms and ticket nonces are process-local.
Horizontal scale needs all of the following as one design change:

1. Route an Activity instance consistently to the process that owns its room,
   either through sticky routing or a shared room directory.
2. Move used ticket nonces to shared, expiring storage so replay protection works
   across replicas.
3. Publish room lifecycle/ownership changes atomically and recover ownership when
   a process disappears.
4. Load-test reconnects during deploys and owner failure before enabling multiple
   replicas.

Until that work exists, scale the single instance vertically and keep the
platform replica count at one.

## Leaderboard integrity

Match facts from local rounds are client-reported; see "Leaderboard trust
boundary" in `ARCHITECTURE.md`. What to know when running it:

- `POST /api/matches` answers `400 Match result is not possible` and
  `POST /api/high-scores` answers `422 Score is not eligible for the leaderboard`
  for facts the game cannot produce. Neither logs the payload, IDs or names.
- Rows in `high-scores` that fall outside the bounds (mode other than
  `player-vs-bot`/`bot-skirmish`, `blocksCleared` above the standard board's
  soft-block count, `durationMs` under 250) are hidden from the board but still
  in MongoDB. To audit them, query `high-scores` with the negation of
  `leaderboardQuery` in `src/lib/leaderboard.ts`. Deleting them is a manual
  owner decision.
- A forged claim inside the bounds (about 11,000 points) is still possible.

## Incident response

1. Confirm which health endpoint is failing and save its non-sensitive status.
2. Check structured events by `event` name; do not paste environment variables,
   request headers, or database connection strings into an issue.
3. If only realtime persistence is unavailable, stop promotion, restore MongoDB,
   and verify `pendingResults` returns to zero.
4. If the realtime process is at capacity, do not add a replica. Reduce traffic
   or vertically resize, then run the capacity review.
5. After recovery, run the production health probe locally and complete a
   two-account Discord duel through persisted results.
