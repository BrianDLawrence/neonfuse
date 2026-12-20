import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  isAuthConfigured: vi.fn(),
  findOne: vi.fn(),
  getMongoDb: vi.fn(),
  reportOperationalError: vi.fn(),
  reportOperationalInfo: vi.fn(),
  reportOperationalWarning: vi.fn()
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
  isAuthConfigured: mocks.isAuthConfigured
}));
vi.mock("@/lib/mongodb", () => ({ getMongoDb: mocks.getMongoDb }));
vi.mock("@/lib/server-observability", () => ({
  reportOperationalError: mocks.reportOperationalError,
  reportOperationalInfo: mocks.reportOperationalInfo,
  reportOperationalWarning: mocks.reportOperationalWarning
}));

import {
  accountUserIdMatch,
  getAdminAccess,
  mayBeAdminRequest,
  parseAdminDiscordIds,
  reportAdminPageAccess
} from "./admin-access";

const OWNER = "123456789012345678";
const OTHER = "876543210987654321";
const SESSION_COOKIE = "better-auth.session_token=abc.def";

function headers(init: Record<string, string> = { cookie: SESSION_COOKIE }) {
  return new Headers(init);
}

beforeEach(() => {
  delete (globalThis as { neonFuseAdminDisabledReported?: boolean }).neonFuseAdminDisabledReported;
  mocks.isAuthConfigured.mockReturnValue(true);
  mocks.getSession.mockResolvedValue({ user: { id: "auth-user-1" }, session: { id: "s" } });
  mocks.findOne.mockResolvedValue({ providerId: "discord", userId: "auth-user-1", accountId: OWNER });
  mocks.getMongoDb.mockResolvedValue({
    collection: vi.fn(() => ({ findOne: mocks.findOne }))
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("parseAdminDiscordIds", () => {
  it("fails closed when unset, empty, or only junk", () => {
    expect(parseAdminDiscordIds(undefined).size).toBe(0);
    expect(parseAdminDiscordIds("").size).toBe(0);
    expect(parseAdminDiscordIds(" , ,  ").size).toBe(0);
    expect(parseAdminDiscordIds("owner, 1234, @me, 12345678901234567890123456").size).toBe(0);
  });

  it("accepts comma or whitespace separated snowflakes and ignores junk entries", () => {
    expect([...parseAdminDiscordIds(`${OWNER}, junk\n${OTHER}`)]).toEqual([OWNER, OTHER]);
  });

  it("denies everyone when more than ten valid IDs are listed", () => {
    const eleven = Array.from({ length: 11 }, (_, index) => `1000000000000000${10 + index}`);

    expect(parseAdminDiscordIds(eleven.slice(0, 10).join(",")).size).toBe(10);
    expect(parseAdminDiscordIds(eleven.join(",")).size).toBe(0);
  });
});

describe("mayBeAdminRequest", () => {
  it("needs both an allowlist and a Better Auth session cookie", () => {
    expect(mayBeAdminRequest(headers(), OWNER)).toBe(true);
    expect(mayBeAdminRequest(headers({ cookie: `__Secure-${SESSION_COOKIE}` }), OWNER)).toBe(true);
    expect(mayBeAdminRequest(headers(), undefined)).toBe(false);
    expect(mayBeAdminRequest(headers({ cookie: "theme=dark" }), OWNER)).toBe(false);
    expect(mayBeAdminRequest(headers({ authorization: "Bearer activity" }), OWNER)).toBe(false);
  });
});

describe("getAdminAccess", () => {
  it("grants an allowlisted Discord account", async () => {
    await expect(getAdminAccess(headers(), OWNER)).resolves.toEqual({
      ok: true,
      discordUserId: OWNER
    });
    expect(mocks.findOne).toHaveBeenCalledWith({
      providerId: "discord",
      userId: { $in: ["auth-user-1"] }
    });
  });

  it("fails closed before any session or database work when the allowlist is unset", async () => {
    await expect(getAdminAccess(headers(), undefined)).resolves.toEqual({
      ok: false,
      reason: "not-configured"
    });
    await getAdminAccess(headers(), "");

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.getMongoDb).not.toHaveBeenCalled();
    expect(mocks.reportOperationalWarning).toHaveBeenCalledTimes(1);
    expect(mocks.reportOperationalWarning).toHaveBeenCalledWith(
      expect.objectContaining({ event: "admin.disabled" })
    );
  });

  it("matches the exact ID, not a prefix or substring", async () => {
    mocks.findOne.mockResolvedValue({ accountId: OWNER.slice(0, 17) });
    await expect(getAdminAccess(headers(), OWNER)).resolves.toMatchObject({ reason: "not-admin" });

    mocks.findOne.mockResolvedValue({ accountId: `${OWNER}9` });
    await expect(getAdminAccess(headers(), OWNER)).resolves.toMatchObject({ reason: "not-admin" });
  });

  it("denies a signed-in account that is not allowlisted", async () => {
    mocks.findOne.mockResolvedValue({ accountId: OTHER });

    await expect(getAdminAccess(headers(), OWNER)).resolves.toEqual({
      ok: false,
      reason: "not-admin"
    });
  });

  it("denies a session with no linked Discord account", async () => {
    mocks.findOne.mockResolvedValue(null);

    await expect(getAdminAccess(headers(), OWNER)).resolves.toEqual({
      ok: false,
      reason: "no-discord-account"
    });
  });

  it("denies an expired or unknown session", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(getAdminAccess(headers(), OWNER)).resolves.toEqual({
      ok: false,
      reason: "signed-out"
    });
  });

  it("denies a cookie-less request without reading the session", async () => {
    await expect(getAdminAccess(new Headers(), OWNER)).resolves.toMatchObject({
      reason: "signed-out"
    });
    await expect(getAdminAccess(headers({ cookie: "theme=dark" }), OWNER)).resolves.toMatchObject({
      reason: "signed-out"
    });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("never reads an Activity bearer token", async () => {
    // Bearer alone: denied, and Better Auth is never asked.
    await expect(
      getAdminAccess(headers({ authorization: `Bearer ${OWNER}` }), OWNER)
    ).resolves.toMatchObject({ ok: false, reason: "signed-out" });
    expect(mocks.getSession).not.toHaveBeenCalled();

    // Bearer plus cookie: only the cookie reaches Better Auth.
    await getAdminAccess(
      headers({ authorization: "Bearer activity-token", cookie: SESSION_COOKIE }),
      OWNER
    );
    const forwarded = mocks.getSession.mock.calls[0][0].headers as Headers;
    expect(forwarded.get("authorization")).toBeNull();
    expect(forwarded.get("cookie")).toBe(SESSION_COOKIE);
    expect([...forwarded.keys()]).toEqual(["cookie"]);
  });

  it("denies when auth is not configured on this deployment", async () => {
    mocks.isAuthConfigured.mockReturnValue(false);

    await expect(getAdminAccess(headers(), OWNER)).resolves.toMatchObject({ reason: "signed-out" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("denies and reports, without detail, when the session lookup throws", async () => {
    const error = new Error("mongodb://user:secret@cluster");
    mocks.getSession.mockRejectedValue(error);

    await expect(getAdminAccess(headers(), OWNER)).resolves.toEqual({
      ok: false,
      reason: "unavailable"
    });
    expect(mocks.reportOperationalError).toHaveBeenCalledWith(
      expect.objectContaining({ event: "admin.access.failed" }),
      error
    );
  });
});

describe("accountUserIdMatch", () => {
  it("matches both the string and ObjectId forms of a Better Auth user id", () => {
    const id = "6aa257b3fd8f442671aa180c";
    const match = accountUserIdMatch(id);

    expect(match.$in).toHaveLength(2);
    expect(match.$in[0]).toBe(id);
    expect(String(match.$in[1])).toBe(id);
    expect(typeof match.$in[1]).toBe("object");
  });

  it("keeps non-ObjectId ids as plain strings", () => {
    expect(accountUserIdMatch("auth-user-1")).toEqual({ $in: ["auth-user-1"] });
  });
});

describe("reportAdminPageAccess", () => {
  it("logs access and signed-in denials with no identifiers", () => {
    reportAdminPageAccess({ ok: true, discordUserId: OWNER });
    reportAdminPageAccess({ ok: false, reason: "not-admin" });
    reportAdminPageAccess({ ok: false, reason: "signed-out" });
    reportAdminPageAccess({ ok: false, reason: "not-configured" });

    expect(mocks.reportOperationalInfo).toHaveBeenCalledTimes(2);
    expect(mocks.reportOperationalInfo.mock.calls[0][0].event).toBe("admin.access");
    expect(mocks.reportOperationalInfo.mock.calls[1][0].event).toBe("admin.denied");
    expect(JSON.stringify(mocks.reportOperationalInfo.mock.calls)).not.toContain(OWNER);
  });
});
