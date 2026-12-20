import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAdminAccess: vi.fn(),
  mayBeAdminRequest: vi.fn(),
  enforceRateLimit: vi.fn(),
  tryGetMongoDb: vi.fn(),
  ensureAdminReadIndexes: vi.fn(),
  getAdminUsage: vi.fn()
}));

vi.mock("@/lib/admin-access", () => ({
  getAdminAccess: mocks.getAdminAccess,
  mayBeAdminRequest: mocks.mayBeAdminRequest
}));
vi.mock("@/lib/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/mongodb", () => ({ tryGetMongoDb: mocks.tryGetMongoDb }));
vi.mock("@/lib/mongoIndexes", () => ({ ensureAdminReadIndexes: mocks.ensureAdminReadIndexes }));
vi.mock("@/lib/admin-usage-queries", () => ({ getAdminUsage: mocks.getAdminUsage }));

import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from "./route";

const DB = { name: "fake-db" };
const PAYLOAD = { ok: true, range: "30d", days: ["2026-12-20"], rollupStartedOn: "2026-12-20" };

function request(query = "", headers: Record<string, string> = {}) {
  return new Request(`http://localhost/api/admin/usage${query}`, {
    headers: { cookie: "better-auth.session_token=x", ...headers }
  });
}

async function expectPlain404(response: Response) {
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.text()).toBe("");
}

beforeEach(() => {
  mocks.mayBeAdminRequest.mockReturnValue(true);
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.getAdminAccess.mockResolvedValue({ ok: true, discordUserId: "123456789012345678" });
  mocks.tryGetMongoDb.mockResolvedValue({ db: DB, mongo: "connected" });
  mocks.ensureAdminReadIndexes.mockResolvedValue(undefined);
  mocks.getAdminUsage.mockResolvedValue(PAYLOAD);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/admin/usage", () => {
  it("returns usage to an allowlisted owner, never cached", async () => {
    const response = await GET(request("?range=7d"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(PAYLOAD);
    expect(mocks.enforceRateLimit).toHaveBeenCalledWith(expect.any(Request), "adminRead");
    expect(mocks.ensureAdminReadIndexes).toHaveBeenCalledWith(DB);
    expect(mocks.getAdminUsage).toHaveBeenCalledWith(DB, "7d");
  });

  it("defaults to 30 days", async () => {
    await GET(request());
    expect(mocks.getAdminUsage).toHaveBeenCalledWith(DB, "30d");
  });

  it.each(["not-configured", "signed-out", "no-discord-account", "not-admin", "unavailable"])(
    "answers a %s caller with the same empty 404, before reading anything",
    async (reason) => {
      mocks.getAdminAccess.mockResolvedValue({ ok: false, reason });

      await expectPlain404(await GET(request("?range=7d")));
      expect(mocks.tryGetMongoDb).not.toHaveBeenCalled();
      expect(mocks.getAdminUsage).not.toHaveBeenCalled();
    }
  );

  it("gives an outsider a 404, not a 400, for a bad range", async () => {
    mocks.getAdminAccess.mockResolvedValue({ ok: false, reason: "not-admin" });
    await expectPlain404(await GET(request("?range=forever")));
  });

  it("turns away cookie-less probes before the rate limit or any lookup", async () => {
    mocks.mayBeAdminRequest.mockReturnValue(false);

    await expectPlain404(await GET(request("", { authorization: "Bearer activity" })));
    expect(mocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(mocks.getAdminAccess).not.toHaveBeenCalled();
  });

  it("refuses cross-site requests", async () => {
    await expectPlain404(await GET(request("", { "sec-fetch-site": "cross-site" })));
    expect(mocks.getAdminAccess).not.toHaveBeenCalled();
  });

  it("passes through the rate limit's 429 before reading the session", async () => {
    mocks.enforceRateLimit.mockResolvedValue(
      Response.json({ ok: false }, { status: 429, headers: { "Cache-Control": "no-store" } })
    );

    const response = await GET(request());

    expect(response.status).toBe(429);
    expect(mocks.getAdminAccess).not.toHaveBeenCalled();
  });

  it("tells the owner a bad range is a 400", async () => {
    const response = await GET(request("?range=365d"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({ ok: false });
    expect(mocks.getAdminUsage).not.toHaveBeenCalled();
  });

  it("answers 503 without the database, with no connection detail", async () => {
    mocks.tryGetMongoDb.mockResolvedValue({
      db: null,
      mongo: "unavailable",
      error: "connect ECONNREFUSED mongodb+srv://user:secret@cluster"
    });

    const response = await GET(request());
    const text = await response.text();

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(text).not.toMatch(/secret|mongodb\+srv|ECONNREFUSED/);
    expect(JSON.parse(text)).toEqual({ ok: false, error: "The database is unavailable.", mongo: "unavailable" });
  });

  it("still answers when the read indexes cannot be built", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.ensureAdminReadIndexes.mockRejectedValue(new Error("index build failed"));

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain("usage.indexes.failed");
    error.mockRestore();
  });
});

describe("other methods", () => {
  it.each([
    ["POST", POST],
    ["PUT", PUT],
    ["PATCH", PATCH],
    ["DELETE", DELETE],
    ["OPTIONS", OPTIONS]
  ])("answers %s with a 404, not a 405, even for the owner", async (method, handler) => {
    await expectPlain404(await handler());
    expect(mocks.getAdminAccess).not.toHaveBeenCalled();
    expect(method).toBeTruthy();
  });
});
