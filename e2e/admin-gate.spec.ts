import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./fixtures";

// The owner-only /admin screen must look exactly like a page that does not
// exist to everyone else. The browser tests have no MongoDB, Better Auth or
// ADMIN_DISCORD_IDS, so the server never sees a session here: these tests prove
// the refusal path and its parity with an unknown route. The allowlist itself,
// and the owner's view, are covered by the vitest unit and route tests.

const UNKNOWN_PAGE = "/this-page-does-not-exist";

// Status and visible text must match. The tab title is not compared: in Next 15
// the prerendered unknown-route 404 and this per-request notFound() 404 end up
// with different document titles.
async function visit(page: Page, path: string) {
  const response = await page.goto(path);
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();

  return {
    status: response?.status(),
    text: await page.locator("body").innerText()
  };
}

test("/admin signed out looks like an unknown page", async ({ page }) => {
  const unknown = await visit(page, UNKNOWN_PAGE);
  const admin = await visit(page, "/admin");

  expect(unknown.status).toBe(404);
  expect(admin).toEqual(unknown);
});

test("/admin with a signed-in web session is still an unknown page", async ({ page }) => {
  await signIn(page);
  const unknown = await visit(page, UNKNOWN_PAGE);
  const admin = await visit(page, "/admin");

  expect(admin).toEqual(unknown);
});

test("the admin API answers every probe with a 404", async ({ request }) => {
  const probes: Array<Record<string, string>> = [
    {},
    { authorization: "Bearer activity-session-token" },
    { cookie: "better-auth.session_token=forged.value" },
    { cookie: "better-auth.session_token=forged.value", authorization: "Bearer x" }
  ];

  for (const path of [
    "/api/admin/health",
    "/api/admin/usage",
    "/api/admin/usage?range=90d",
    // An outsider gets the same 404 for a bad range, never the owner's 400.
    "/api/admin/usage?range=bogus"
  ]) {
    for (const headers of probes) {
      const response = await request.get(path, { headers });
      expect(response.status(), `${path} ${JSON.stringify(headers)}`).toBe(404);
    }

    // Not 405: a wrong method must not reveal that the route exists.
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const response = await request[method](path, { data: {} });
      expect(response.status(), `${method.toUpperCase()} ${path}`).toBe(404);
    }

    const options = await request.fetch(path, { method: "OPTIONS" });
    expect(options.status(), `OPTIONS ${path}`).toBe(404);
    expect(options.headers().allow, `OPTIONS ${path} allow`).toBeUndefined();
  }

  for (const path of ["/api/admin/health", "/api/admin/usage"]) {
    const response = await request.get(path);
    expect(response.headers()["cache-control"], path).toBe("no-store");
    expect(await response.text(), path).toBe("");
  }
});
