import { NextResponse } from "next/server";
import type { Db } from "mongodb";
import { ensureGameIndexes } from "@/lib/mongoIndexes";
import { tryGetMongoDb } from "@/lib/mongodb";
import { getAuthenticatedPlayer, type PlayerIdentity } from "@/lib/player-identity";
import { loadCampaignProgress, loadDailyProgress, loadPlayerCareer } from "@/lib/player-career";
import { getOrCreatePlayerProfile, updatePlayerProfile } from "@/lib/player-profiles";
import { playerProfilePatchSchema } from "@/lib/schemas/profile";
import { calculatePlayerProgression } from "@/game/simulation/progression";
import { enforceRateLimit } from "@/lib/rate-limit";
import { scheduleUsageRollup } from "@/lib/usage-rollup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AuthenticatedContext =
  | { ok: true; player: PlayerIdentity; db: Db }
  | { ok: false; response: NextResponse };

async function authenticatedContext(request: Request): Promise<AuthenticatedContext> {
  const player = await getAuthenticatedPlayer(request);

  if (!player) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "Authentication required" }, { status: 401 })
    };
  }

  const { db, mongo } = await tryGetMongoDb();

  if (!db) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Profile storage is unavailable", mongo },
        { status: 503 }
      )
    };
  }

  await ensureGameIndexes(db);
  return { ok: true, player, db };
}

export async function GET(request: Request) {
  const context = await authenticatedContext(request);

  if (!context.ok) {
    return context.response;
  }

  const now = new Date();
  const { previous, ...result } = await getOrCreatePlayerProfile(context.db, context.player, now);
  // Counts this app open in the aggregate daily usage after the response is sent.
  void scheduleUsageRollup(context.db, previous, now, context.player.source);
  const [stats, campaign, daily] = await Promise.all([
    loadPlayerCareer(context.db, context.player),
    loadCampaignProgress(context.db, context.player),
    loadDailyProgress(context.db, context.player)
  ]);
  const progression = calculatePlayerProgression(
    stats,
    result.profile.progression.equippedTitle,
    campaign
  );
  return NextResponse.json({
    ok: true,
    ...result,
    profile: { ...result.profile, stats, progression },
    campaign,
    daily
  });
}

export async function PATCH(request: Request) {
  const limited = await enforceRateLimit(request, "profileWrite");

  if (limited) {
    return limited;
  }

  const context = await authenticatedContext(request);

  if (!context.ok) {
    return context.response;
  }

  const parsed = playerProfilePatchSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Invalid profile update" },
      { status: 400 }
    );
  }

  const [stats, campaign] = await Promise.all([
    loadPlayerCareer(context.db, context.player),
    loadCampaignProgress(context.db, context.player)
  ]);
  const requestedTitle = parsed.data.equippedTitle;

  if (requestedTitle) {
    const availableProgression = calculatePlayerProgression(stats, requestedTitle, campaign);

    if (availableProgression.equippedTitle !== requestedTitle) {
      return NextResponse.json({ ok: false, error: "Title is not unlocked" }, { status: 403 });
    }
  }

  const profile = await updatePlayerProfile(context.db, context.player, parsed.data);
  const progression = calculatePlayerProgression(
    stats,
    profile.progression.equippedTitle,
    campaign
  );
  return NextResponse.json({ ok: true, profile: { ...profile, stats, progression } });
}
