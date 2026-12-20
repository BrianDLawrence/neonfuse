import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAdminAccess: vi.fn(),
  mayBeAdminRequest: vi.fn(),
  enforceRateLimit: vi.fn(),
  getAdminHealth: vi.fn()
}));

vi.mock("@/lib/admin-access", () => ({
  getAdminAccess: mocks.getAdminAccess,
  mayBeAdminRequest: mocks.mayBeAdminRequest
}));
vi.mock("@/lib/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/admin-health", () => ({ getAdminHealth: mocks.getAdminHealth }));

import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from "./route";

const PAYLOAD = {
  ok: true,
  checkedAt: "2026-12-20T14:02:00.000Z",
  web: { ok: true, checks: {} },
  realtime: { state: "unreachable" },
  mongo: { state: "not-configured" }
};

function request(init: RequestInit & { headers?: Record<string, string> } = {}) {
  return new Request("http://localhost/api/admin/health", {
    ...init,
    headers: { cookie: "better-auth.session_token=x", ...init.headers }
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
  mocks.getAdminHealth.mockResolvedValue(PAYLOAD);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/admin/health", () => {
  it("returns health to an allowlisted owner, never cached", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(PAYLOAD);
    expect(mocks.enforceRateLimit).toHaveBeenCalledWith(expect.any(Request), "adminRead");
  });

  it.each(["not-configured", "signed-out", "no-discord-account", "not-admin", "unavailable"])(
    "answers a %s caller with the same empty 404",
    async (reason) => {
      mocks.getAdminAccess.mockResolvedValue({ ok: false, reason });

      await expectPlain404(await GET(request()));
      expect(mocks.getAdminHealth).not.toHaveBeenCalled();
    }
  );

  it("turns away cookie-less probes before the rate limit or any lookup", async () => {
    mocks.mayBeAdminRequest.mockReturnValue(false);

    await expectPlain404(await GET(request({ headers: { authorization: "Bearer activity" } })));
    expect(mocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(mocks.getAdminAccess).not.toHaveBeenCalled();
  });

  it("refuses cross-site requests", async () => {
    await expectPlain404(await GET(request({ headers: { "sec-fetch-site": "cross-site" } })));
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
