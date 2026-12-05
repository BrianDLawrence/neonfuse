import { expect, test } from "@playwright/test";

test("signed-out players land on the Discord sign-in gate", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Enter the arena" })).toBeVisible();
  const signIn = page.getByRole("button", { name: "Continue with Discord" });
  await expect(signIn).toBeVisible();
  await expect(signIn).toBeFocused();
  await expect(page.getByRole("link", { name: "Privacy" })).toBeVisible();
});

test("a crash shows what broke instead of a blank page", async ({ page }) => {
  // A session with no user makes the game shell throw while rendering, the
  // same way any unexpected client-side error would.
  await page.route("**/api/auth/get-session*", (route) =>
    route.fulfill({
      json: {
        session: {
          id: "e2e-session",
          userId: "e2e-user",
          token: "e2e-token",
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        user: null
      }
    })
  );
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Fuse blown" })).toBeVisible();
  const crash = page.getByRole("alert", { name: "Fuse blown" });
  await expect(crash).toContainText("null");
  await expect(crash).toContainText("Mozilla/5.0");
  const reload = page.getByRole("button", { name: "Reload Neon Fuse" });
  await expect(reload).toBeFocused();

  await page.unroute("**/api/auth/get-session*");
  await reload.click();
  await expect(page.getByRole("heading", { name: "Enter the arena" })).toBeVisible();
});
