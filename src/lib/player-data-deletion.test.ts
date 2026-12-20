import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { deletePlayerData } from "@/lib/player-data-deletion";

describe("deletePlayerData", () => {
  it("removes game, Activity, and authentication records for current and legacy IDs", async () => {
    const calls: Array<{ collection: string; filter: unknown }> = [];
    const db = {
      collection: (collection: string) => ({
        deleteMany: vi.fn(async (filter: unknown) => {
          calls.push({ collection, filter });
          return { deletedCount: 1 };
        })
      })
    };

    const result = await deletePlayerData(db as never, {
      id: "stable-player",
      legacyId: "legacy-player",
      authUserId: "auth-user",
      discordUserId: "discord-user",
      displayName: "Fuse Pilot",
      source: "discord-activity"
    });

    expect(result.deletedDocuments).toBe(11);
    expect(calls.map(({ collection }) => collection)).toEqual([
      "player_profiles",
      "matches",
      "high-scores",
      "visitors",
      "duel_results",
      "party_series",
      "activity_sessions",
      "account",
      "session",
      "user",
      "verification"
    ]);
    expect(calls.find(({ collection }) => collection === "matches")?.filter).toEqual({
      accountId: { $in: ["stable-player", "legacy-player", "auth-user"] }
    });
    expect(calls.find(({ collection }) => collection === "party_series")?.filter).toEqual({
      players: { $in: ["stable-player", "legacy-player", "auth-user"] }
    });
    expect(calls.find(({ collection }) => collection === "activity_sessions")?.filter).toEqual({
      $or: [
        { playerId: { $in: ["stable-player", "legacy-player", "auth-user"] } },
        { legacyPlayerId: { $in: ["stable-player", "legacy-player", "auth-user"] } },
        { discordUserId: "discord-user" }
      ]
    });
    expect(calls.find(({ collection }) => collection === "account")?.filter).toEqual({
      userId: { $in: ["auth-user", "legacy-player"] }
    });
  });

  it("matches Better Auth records stored under ObjectIds", async () => {
    const calls: Array<{ collection: string; filter: unknown }> = [];
    const db = {
      collection: (collection: string) => ({
        deleteMany: vi.fn(async (filter: unknown) => {
          calls.push({ collection, filter });
          return { deletedCount: 0 };
        })
      })
    };
    const authUserId = "6aa257b3fd8f442671aa180c";

    await deletePlayerData(db as never, {
      id: "discord-hash",
      legacyId: authUserId,
      authUserId,
      displayName: "Fuse Pilot",
      source: "web"
    });

    const filterFor = (collection: string) => calls.find((call) => call.collection === collection)?.filter as {
      userId?: { $in: unknown[] };
      $or?: Array<{ _id?: { $in: unknown[] } }>;
    };

    for (const collection of ["account", "session"]) {
      const forms = filterFor(collection).userId?.$in ?? [];
      expect(forms).toContain(authUserId);
      expect(forms.some((form) => form instanceof ObjectId && form.toHexString() === authUserId)).toBe(true);
    }

    const userForms = filterFor("user").$or?.[0]?._id?.$in ?? [];
    expect(userForms.some((form) => form instanceof ObjectId && form.toHexString() === authUserId)).toBe(true);
  });
});
