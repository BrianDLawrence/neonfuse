import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAuthSession: vi.fn(),
  findOne: vi.fn()
}));

vi.mock("@/lib/auth", () => ({ getAuthSession: mocks.getAuthSession }));
vi.mock("@/lib/activity-session", () => ({ findActivitySession: vi.fn() }));
vi.mock("@/lib/mongodb", () => ({
  getMongoClient: () => ({
    db: () => ({ collection: () => ({ findOne: mocks.findOne }) })
  })
}));

import { discordPlayerId } from "@/lib/discord-identity";
import { findBetterAuthUserId, getAuthenticatedPlayer } from "@/lib/player-identity";

const USER_ID = "6aa257b3fd8f442671aa180c";
const DISCORD_ID = "395925503770361886";

function request() {
  return new Request("https://neonfuse.app/api/profile");
}

describe("getAuthenticatedPlayer for web sessions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAuthSession.mockResolvedValue({ user: { id: USER_ID, name: "Pilot", image: null } });
    mocks.findOne.mockResolvedValue({
      providerId: "discord",
      accountId: DISCORD_ID,
      userId: new ObjectId(USER_ID)
    });
  });

  it("uses the same Discord-derived player ID as the Activity", async () => {
    const player = await getAuthenticatedPlayer(request());

    expect(player).toMatchObject({
      id: discordPlayerId(DISCORD_ID),
      legacyId: USER_ID,
      authUserId: USER_ID,
      discordUserId: DISCORD_ID,
      source: "web"
    });
  });

  it("looks the account up by both the string and ObjectId user id", async () => {
    await getAuthenticatedPlayer(request());

    const filter = mocks.findOne.mock.calls[0][0] as { userId: { $in: unknown[] } };
    expect(filter.userId.$in).toContain(USER_ID);
    expect(filter.userId.$in.some((value) => value instanceof ObjectId)).toBe(true);
  });

  it("falls back to the auth user id when no Discord account is linked", async () => {
    mocks.findOne.mockResolvedValue(null);

    await expect(getAuthenticatedPlayer(request())).resolves.toMatchObject({
      id: USER_ID,
      legacyId: undefined,
      discordUserId: undefined
    });
  });
});

describe("findBetterAuthUserId", () => {
  it("returns the user id as a string even when Mongo stores an ObjectId", async () => {
    mocks.findOne.mockResolvedValue({ userId: new ObjectId(USER_ID) });

    await expect(findBetterAuthUserId(DISCORD_ID)).resolves.toBe(USER_ID);
  });

  it("returns undefined when the Discord account has never signed in on the web", async () => {
    mocks.findOne.mockResolvedValue(null);

    await expect(findBetterAuthUserId(DISCORD_ID)).resolves.toBeUndefined();
  });
});
