import { describe, expect, it, vi } from "vitest";
import { getOrCreatePlayerProfile } from "@/lib/player-profiles";

const NOW = new Date("2026-12-20T15:00:00.000Z");

function storedProfile(overrides: Record<string, unknown> = {}) {
  return {
    _id: "doc",
    playerId: "stable-player",
    identity: {
      displayName: "Fuse Pilot",
      avatarUrl: null,
      source: "web",
      refreshedAt: NOW
    },
    preferences: {},
    progression: {},
    stats: {},
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    lastSeenAt: NOW,
    lastSeenBySurface: { web: NOW },
    ...overrides
  };
}

function mockDb(before: unknown) {
  const findOneAndUpdate = vi.fn().mockResolvedValue(before);
  const findOne = vi.fn().mockResolvedValue(storedProfile());
  return { db: { collection: vi.fn(() => ({ findOneAndUpdate, findOne })) }, findOneAndUpdate };
}

const player = { id: "stable-player", displayName: "Fuse Pilot", source: "web" as const };

describe("getOrCreatePlayerProfile", () => {
  it("upserts in one call, records the surface, and returns the state from before the load", async () => {
    const before = storedProfile({
      lastSeenAt: new Date("2026-12-19T20:00:00.000Z"),
      identity: { displayName: "Old", avatarUrl: null, source: "discord-activity", refreshedAt: NOW },
      lastSeenBySurface: { "discord-activity": new Date("2026-12-19T20:00:00.000Z") }
    });
    const { db, findOneAndUpdate } = mockDb(before);

    const result = await getOrCreatePlayerProfile(db as never, player, NOW);

    expect(findOneAndUpdate).toHaveBeenCalledOnce();
    const [filter, update, options] = findOneAndUpdate.mock.calls[0] ?? [];
    expect(filter).toEqual({ playerId: "stable-player" });
    expect(update.$set).toMatchObject({ lastSeenAt: NOW, "lastSeenBySurface.web": NOW });
    expect(options).toEqual({ upsert: true, returnDocument: "before" });
    expect(result.created).toBe(false);
    expect(result.previous).toEqual({
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      lastSeenAt: new Date("2026-12-19T20:00:00.000Z"),
      source: "discord-activity",
      lastSeenBySurface: { "discord-activity": new Date("2026-12-19T20:00:00.000Z") }
    });
  });

  it("reports a new profile with no previous state", async () => {
    const { db } = mockDb(null);

    const result = await getOrCreatePlayerProfile(db as never, player, NOW);

    expect(result.created).toBe(true);
    expect(result.previous).toBeNull();
  });

  it("keeps working for profiles saved before per-surface tracking", async () => {
    const { db } = mockDb(storedProfile({ lastSeenBySurface: undefined }));

    const result = await getOrCreatePlayerProfile(db as never, player, NOW);

    expect(result.previous).not.toHaveProperty("lastSeenBySurface");
    expect(result.previous?.source).toBe("web");
  });

  it("never exposes per-surface last-seen times in the profile view", async () => {
    const { db } = mockDb(null);

    const result = await getOrCreatePlayerProfile(db as never, player, NOW);

    expect(result.profile).not.toHaveProperty("lastSeenBySurface");
  });
});
