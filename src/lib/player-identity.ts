import { getAuthSession } from "@/lib/auth";
import { betterAuthIdMatch, betterAuthIdToString } from "@/lib/better-auth-ids";
import { findActivitySession } from "@/lib/activity-session";
import { discordPlayerId } from "@/lib/discord-identity";
import type { ObjectId } from "mongodb";
import { getMongoClient } from "@/lib/mongodb";

interface BetterAuthAccount {
  accountId: string;
  providerId: string;
  userId: string | ObjectId;
}

export interface PlayerIdentity {
  id: string;
  legacyId?: string;
  authUserId?: string;
  discordUserId?: string;
  displayName: string;
  avatarUrl?: string;
  source: "web" | "discord-activity";
  instanceId?: string;
}

function bearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  const match = authorization ? /^Bearer\s+(.+)$/i.exec(authorization) : null;

  return match?.[1]?.trim() || null;
}

export async function findBetterAuthUserId(discordUserId: string): Promise<string | undefined> {
  const account = await getMongoClient()
    .db(process.env.MONGODB_DB ?? "neon-fuse")
    .collection<BetterAuthAccount>("account")
    .findOne({ providerId: "discord", accountId: discordUserId });

  return account ? betterAuthIdToString(account.userId) : undefined;
}

export async function getAuthenticatedPlayer(request: Request): Promise<PlayerIdentity | null> {
  const token = bearerToken(request);

  if (token) {
    const session = await findActivitySession(token);

    if (!session) {
      return null;
    }

    return {
      id: session.playerId,
      legacyId: session.legacyPlayerId,
      authUserId: session.legacyPlayerId,
      discordUserId: session.discordUserId,
      displayName: session.displayName,
      avatarUrl: session.avatarUrl,
      source: "discord-activity",
      instanceId: session.instanceId
    };
  }

  const session = await getAuthSession(request);

  if (!session) {
    return null;
  }

  const account = await getMongoClient()
    .db(process.env.MONGODB_DB ?? "neon-fuse")
    .collection<BetterAuthAccount>("account")
    .findOne({ providerId: "discord", userId: betterAuthIdMatch([session.user.id]) });

  return {
    id: account ? discordPlayerId(account.accountId) : session.user.id,
    legacyId: account ? session.user.id : undefined,
    authUserId: session.user.id,
    discordUserId: account?.accountId,
    displayName: session.user.name || "Neon Fuse player",
    avatarUrl: session.user.image ?? undefined,
    source: "web"
  };
}
