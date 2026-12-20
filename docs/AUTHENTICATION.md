# Discord Authentication

Neon Fuse uses Better Auth with Discord OAuth and the existing MongoDB database.
The browser receives an HTTP-only session cookie; API routes resolve that cookie
server-side before accepting player-owned writes.

## Discord application

Create a Discord developer application named `Neon Fuse`, then add this OAuth2
redirect for local development:

```text
http://localhost:3000/api/auth/callback/discord
```

For production, add the same path on the public HTTPS origin. Discord must have
every environment's exact callback URL registered.

## Environment variables

Copy `.env.example` to `.env.local` and provide:

```text
MONGODB_URI=
MONGODB_DB=neon-fuse
BETTER_AUTH_SECRET=
BETTER_AUTH_URL=http://localhost:3000
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
NEXT_PUBLIC_DISCORD_CLIENT_ID=
```

Generate `BETTER_AUTH_SECRET` with `openssl rand -base64 32`. Keep it and the
Discord client secret server-side. Neither value may use a `NEXT_PUBLIC_` prefix.
The Discord Client ID is public, so the same value is intentionally supplied as
`NEXT_PUBLIC_DISCORD_CLIENT_ID` for the Embedded App SDK.

## Runtime behavior

- Better Auth owns its `user`, `session`, `account`, and verification collections.
- `/api/auth/*` is disabled with a 503 response when configuration is incomplete.
- Match, visitor, high-score, and profile writes require an authenticated web or Activity session.
- Web OAuth and Activity auth derive the same stable player ID from Discord's verified user ID.
- Leaderboard names come from the verified Discord profile and cannot be supplied by the client.
- Better Auth does not store game progression. Neon Fuse keeps a separate
  `player_profiles` collection keyed by the stable player ID.
- Profile identity fields are refreshed from verified Discord data. Clients may
  update only allowlisted arena preferences; statistics and progression remain server-owned.
- Public leaderboard reads remain available without authentication.
- `/api/health` reports `authentication` as `configured` or `not-configured`.

## Owner-only admin screen

`/admin` and `/api/admin/*` are open only to the Discord accounts listed in
`ADMIN_DISCORD_IDS` (comma or space separated user IDs, at most 10). The check in
`src/lib/admin-access.ts`:

- reads only the Better Auth session **cookie**. The `Authorization: Bearer`
  header is never forwarded, so an Activity session cannot grant admin, and
  `getAuthenticatedPlayer` is deliberately not used;
- takes the Discord user ID from the Better Auth `account` link
  (`providerId: "discord"`), never from a name or email;
- fails closed: an unset, empty, all-invalid, or over-long list denies everyone,
  and logs one `admin.disabled` warning per server instance.

Every refusal (signed out, not listed, list unset) is the same 404 an unknown
path gets. `MUSIC_TRACK_EDITOR_DISCORD_IDS` is a separate privilege and is not
reused. Removing an ID needs a redeploy; signing out or deleting the account
takes effect at once, because sessions are read from MongoDB on every request.
See [the operations runbook](OPERATIONS.md#admin-usage-screen) for how to open it.

The game still keeps its local visitor UUID for compatibility with existing
leaderboard records, but that UUID is not accepted as proof of identity.

See [Discord Activity setup](DISCORD_ACTIVITY.md) for embedded launch configuration.
