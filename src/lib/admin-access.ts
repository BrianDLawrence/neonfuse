import { ObjectId } from "mongodb";
import { auth, isAuthConfigured } from "@/lib/auth";
import { getMongoDb } from "@/lib/mongodb";
import {
  reportOperationalError,
  reportOperationalInfo,
  reportOperationalWarning
} from "@/lib/server-observability";

// Discord user IDs are snowflakes: 17–20 digits today, with headroom both ways.
const DISCORD_ID = /^\d{15,25}$/;
export const MAX_ADMIN_DISCORD_IDS = 10;

/**
 * Parses ADMIN_DISCORD_IDS (comma or whitespace separated). Junk entries are
 * ignored. Unset, empty, all-junk, or more than ten valid IDs all yield an empty
 * set, which denies everyone: the admin screen fails closed.
 */
export function parseAdminDiscordIds(raw: string | undefined): ReadonlySet<string> {
  if (!raw) {
    return new Set();
  }

  const ids = new Set(
    raw
      .split(/[\s,]+/)
      .map((entry) => entry.trim())
      .filter((entry) => DISCORD_ID.test(entry))
  );

  return ids.size > MAX_ADMIN_DISCORD_IDS ? new Set() : ids;
}

// Better Auth's default session cookie, with or without the __Secure- prefix it
// gets on https.
const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

/**
 * A free pre-check with no database or session work: false when the allowlist
 * is empty or the request carries no Better Auth session cookie. Admin routes
 * run it before their rate limit, so an anonymous probe only ever sees a 404.
 */
export function mayBeAdminRequest(
  headers: Pick<Headers, "get">,
  allowlist: string | undefined = process.env.ADMIN_DISCORD_IDS
): boolean {
  return (
    parseAdminDiscordIds(allowlist).size > 0 &&
    SESSION_COOKIE.test(headers.get("cookie") ?? "")
  );
}

export type AdminDeniedReason =
  | "not-configured"
  | "signed-out"
  | "no-discord-account"
  | "not-admin"
  | "unavailable";

/** Callers must treat every denied reason the same way: a plain 404. */
export type AdminAccess =
  | { ok: true; discordUserId: string }
  | { ok: false; reason: AdminDeniedReason };

interface BetterAuthAccount {
  accountId: string;
  providerId: string;
  userId: string | ObjectId;
}

/**
 * Better Auth's Mongo adapter stores the account's `userId` as an ObjectId,
 * while `session.user.id` is its string form, so a plain string match never
 * finds the account. Match either form.
 */
export function accountUserIdMatch(sessionUserId: string): { $in: Array<string | ObjectId> } {
  return {
    $in: /^[0-9a-f]{24}$/i.test(sessionUserId)
      ? [sessionUserId, new ObjectId(sessionUserId)]
      : [sessionUserId]
  };
}

const adminState = globalThis as typeof globalThis & {
  neonFuseAdminDisabledReported?: boolean;
};

function reportDisabledOnce() {
  if (adminState.neonFuseAdminDisabledReported) return;

  adminState.neonFuseAdminDisabledReported = true;
  reportOperationalWarning({
    service: "web",
    event: "admin.disabled",
    summary: "ADMIN_DISCORD_IDS has no valid Discord user IDs, so the admin screen denies everyone"
  });
}

/**
 * Decides whether a request comes from an allowlisted owner. Only the browser's
 * Better Auth cookie is read: the Authorization header (an Activity bearer
 * token) is never forwarded, so a Discord Activity session cannot grant admin.
 * The Discord user ID comes from the Better Auth account link, never from a
 * name or email.
 */
export async function getAdminAccess(
  headers: Pick<Headers, "get">,
  allowlist: string | undefined = process.env.ADMIN_DISCORD_IDS
): Promise<AdminAccess> {
  const adminIds = parseAdminDiscordIds(allowlist);

  if (adminIds.size === 0) {
    reportDisabledOnce();
    return { ok: false, reason: "not-configured" };
  }

  const cookie = headers.get("cookie");

  // No session cookie, no lookup: an anonymous probe costs no database read.
  if (!cookie || !SESSION_COOKIE.test(cookie) || !isAuthConfigured()) {
    return { ok: false, reason: "signed-out" };
  }

  try {
    const session = await auth.api.getSession({
      headers: new Headers({ cookie })
    });

    if (!session) {
      return { ok: false, reason: "signed-out" };
    }

    const account = await (await getMongoDb())
      .collection<BetterAuthAccount>("account")
      .findOne({ providerId: "discord", userId: accountUserIdMatch(session.user.id) });

    if (!account?.accountId) {
      return { ok: false, reason: "no-discord-account" };
    }

    return adminIds.has(account.accountId)
      ? { ok: true, discordUserId: account.accountId }
      : { ok: false, reason: "not-admin" };
  } catch (error) {
    reportOperationalError(
      {
        service: "web",
        event: "admin.access.failed",
        summary: "The admin access check could not read the session"
      },
      error
    );
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * Logs one page load of the admin screen. Carries no identifiers: only that an
 * owner opened it, or that a signed-in non-owner was turned away.
 */
export function reportAdminPageAccess(access: AdminAccess): void {
  if (access.ok) {
    reportOperationalInfo({
      service: "web",
      event: "admin.access",
      summary: "An allowlisted owner opened the admin screen"
    });
    return;
  }

  if (access.reason === "not-admin" || access.reason === "no-discord-account") {
    reportOperationalInfo({
      service: "web",
      event: "admin.denied",
      summary: "A signed-in account that is not allowlisted was refused the admin screen",
      fields: { reason: access.reason }
    });
  }
}
