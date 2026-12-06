import { expect, test, type Page } from "@playwright/test";
import { getDailyChallenge, getDailyOpponents, type DailyChallenge } from "@/game/simulation/daily";
import { bannerCaptions, recordRoundStatuses, roundStatuses, signIn, stubHighScores, TEST_PILOT } from "./fixtures";

// Daily Fuse tests pin the page clock, so the expected challenge never shifts at
// midnight UTC. The day is in the past so the stubbed session stays unexpired.
const DAILY_DAY = "2026-03-14";
const DAILY_CHALLENGE = getDailyChallenge(DAILY_DAY) as DailyChallenge;

async function pinDailyClock(page: Page) {
  await page.clock.setFixedTime(new Date(`${DAILY_DAY}T15:00:00Z`));
}

function arenaCanvas(page: Page) {
  return page.getByRole("region", { name: "Neon Fuse arena" }).locator("canvas");
}

async function openTitle(page: Page) {
  await signIn(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Quick match" })).toBeVisible();
}

async function openShell(page: Page) {
  await openTitle(page);
  await page.getByRole("button", { name: "Quick match" }).click();
  await expect(arenaCanvas(page)).toBeVisible();
}

function pauseScreen(page: Page) {
  return page.getByRole("dialog", { name: "Paused" });
}

async function openPause(page: Page) {
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(pauseScreen(page)).toBeVisible();
}

// Menus live on the pause screen. A dialog opened from it closes back to it,
// so open the pause screen only when it isn't already showing.
async function openPauseItem(page: Page, name: string | RegExp) {
  if (!(await pauseScreen(page).isVisible())) {
    await openPause(page);
  }
  await pauseScreen(page).getByRole("button", { name }).click();
}

function statusChip(page: Page) {
  return page.locator(".hud-chip", { hasText: "Status" }).locator("strong");
}

test.describe("game shell", () => {
  test("the title screen waits for a choice before any round starts", async ({ page }) => {
    await signIn(page);
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "Neon Fuse", level: 1 })).toBeVisible();
    const friends = page.getByRole("region", { name: "With friends" });
    await expect(friends.getByRole("button", { name: "Play with a friend" })).toBeVisible();
    await expect(friends.getByRole("button", { name: "Party Brawl" })).toBeVisible();
    const solo = page.getByRole("region", { name: "Solo" });
    await expect(solo.getByRole("button")).toHaveText([/Quick match/, /Versus/, /Campaign/, /Daily Fuse/, /Bot Skirmish/]);
    // Nothing runs behind the menu: no arena, no countdown.
    await expect(page.getByRole("region", { name: "Neon Fuse arena" })).toHaveCount(0);
    await expect(page.locator(".round-banner")).toHaveCount(0);

    await solo.getByRole("button", { name: "Quick match" }).click();
    await expect(arenaCanvas(page)).toBeVisible();

    await openPauseItem(page, "Main menu");
    await expect(page.getByRole("button", { name: "Quick match" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Neon Fuse arena" })).toHaveCount(0);
  });

  test("a dialog opened from the title screen starts its mode", async ({ page }) => {
    await signIn(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Versus" }).click();
    const versus = page.getByRole("dialog", { name: "Versus" });
    await versus.getByRole("group", { name: "Opponents" }).getByRole("button", { name: /Volt Warden/ }).click();
    await versus.getByRole("button", { name: "Fight Volt Warden" }).click();
    await expect(arenaCanvas(page)).toBeVisible();
    await expect(page.locator(".control-strip")).toContainText("Blast Volt Warden");
  });

  test("Play with a friend opens the lobby from the title screen and Leave comes back", async ({ page }) => {
    await signIn(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Play with a friend" }).click();
    await expect(page.getByRole("heading", { name: "Play with a friend" })).toBeVisible();
    await page.getByRole("button", { name: "Leave" }).click();
    await expect(page.getByRole("button", { name: "Quick match" })).toBeVisible();
  });

  test("a local match counts down, goes live, and lets the player plant a bomb", async ({ page }, testInfo) => {
    // The countdown runs on Phaser's game clock, which crawls under CI's software
    // WebGL (each 650ms tick took about 5s on GitHub runners), so allow extra time.
    test.slow();
    await recordRoundStatuses(page);
    await openShell(page);

    await expect.poll(() => roundStatuses(page), { timeout: 60_000 }).toContain("Live");
    // Each tick lasts 650ms of arena time, so check the recorded sequence rather than
    // racing the banner: it counted down 3-2-1 under "Get ready" before going live.
    // Bots may already have reported "Danger" by now, so compare the opening only.
    const beforePlant = await roundStatuses(page);
    expect(beforePlant.slice(0, 6)).toEqual(["Warmup", "3", "2", "1", "Fuse!", "Live"]);
    expect((await bannerCaptions(page)).slice(0, 4)).toEqual(["3 Get ready", "2 Get ready", "1 Get ready", "Fuse!"]);

    if (testInfo.project.name === "phone") {
      await page.getByRole("button", { name: "Plant bomb" }).tap();
    } else {
      await page.keyboard.press("Space");
    }

    // Planting lights the fuse, which the arena reports as the round status. The fuse
    // burns for 1.4s and a bot may report "Danger" first, so read the recorded log.
    // Only the player's bomb reports "Fuse"; bot bombs report "Danger".
    await expect.poll(async () => (await roundStatuses(page)).slice(beforePlant.length)).toContain("Fuse");
  });

  test("Versus opens an opponent picker and starts a fight with the chosen bot", async ({ page }) => {
    await openTitle(page);

    await page.getByRole("button", { name: "Versus" }).click();
    const versus = page.getByRole("dialog", { name: "Versus" });
    await expect(versus).toBeVisible();

    const roster = versus.getByRole("group", { name: "Opponents" });
    await expect(roster.getByRole("button")).toHaveCount(4);
    await roster.getByRole("button", { name: /Volt Warden/ }).click();
    await expect(versus.getByRole("button", { name: /Overclocked/ })).toBeDisabled();
    await expect(versus.getByText("Clear campaign stage 2-3 to unlock.")).toBeVisible();

    await versus.getByRole("button", { name: "Fight Volt Warden" }).click();

    await expect(versus).toBeHidden();
    await expect(page.locator(".key-chip", { hasText: "Goal" })).toContainText("Blast Volt Warden");
    await openPause(page);
    await expect(pauseScreen(page)).toContainText("Versus Volt Warden");
  });

  test("clearing a bot's Act 2 stage unlocks its Overclocked variant in Versus", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "neon-fuse:campaign-progress",
        JSON.stringify({ stages: { "2-3": { stars: 1, bestTimeMs: 90_000 } } })
      );
    });
    await openTitle(page);

    await page.getByRole("button", { name: "Versus" }).click();
    const versus = page.getByRole("dialog", { name: "Versus" });
    const roster = versus.getByRole("group", { name: "Opponents" });

    await expect(roster.getByRole("button", { name: /Volt Warden/ })).toContainText("Overclock ready");
    await expect(roster.getByRole("button", { name: /Fuse Rush/ })).not.toContainText("Overclock ready");

    await roster.getByRole("button", { name: /Volt Warden/ }).click();
    const overclock = versus.getByRole("button", { name: /Overclocked/ });
    await overclock.click();
    await expect(overclock).toHaveAttribute("aria-pressed", "true");
    await versus.getByRole("button", { name: "Fight Volt Warden" }).click();

    await expect(page.locator(".key-chip", { hasText: "Goal" })).toContainText("Blast Volt Warden (Overclocked)");
  });

  test("the HUD lists the player's perks, starting with none", async ({ page, isMobile }) => {
    test.skip(isMobile, "phones show the chip only once a perk is held");
    await openShell(page);

    const perks = page.locator(".hud-chip-perks");
    await expect(perks).toContainText("Perks");
    await expect(perks).toContainText("None");
  });

  test("the arena shows only the stat strip and Pause; the menus wait on the pause screen", async ({ page }) => {
    await openShell(page);

    await expect(page.locator(".hud-top")).toBeVisible();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    for (const name of ["Campaign", "Versus", "Bot Skirmish", "Play with a friend", "Menu"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }

    await openPause(page);
    const paused = pauseScreen(page);
    for (const name of ["Resume", "Restart round", "Main menu", "Tracks", "High Scores", "Bots", "Settings"]) {
      await expect(paused.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect(paused.getByRole("link", { name: "Privacy" })).toBeVisible();
    await expect(paused.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("Escape freezes the countdown behind the pause screen and Resume picks it up", async ({ page }) => {
    test.slow();
    await recordRoundStatuses(page);
    await openShell(page);
    await expect.poll(() => roundStatuses(page), { timeout: 30_000 }).toContain("3");

    await page.keyboard.press("Escape");
    const paused = pauseScreen(page);
    await expect(paused).toBeVisible();
    await expect(paused.getByRole("button", { name: "Resume" })).toBeFocused();

    // Each tick is 650ms of arena time; a frozen round reports nothing new.
    const frozen = await roundStatuses(page);
    expect(frozen).not.toContain("Live");
    await page.waitForTimeout(2_500);
    expect(await roundStatuses(page)).toEqual(frozen);

    await page.keyboard.press("Escape");
    await expect(paused).toBeHidden();
    await expect.poll(() => roundStatuses(page), { timeout: 60_000 }).toContain("Live");
  });

  test("Show blast zones is a pause-screen setting kept on this device", async ({ page }) => {
    await openShell(page);

    await openPause(page);
    const toggle = pauseScreen(page).getByRole("button", { name: /Show blast zones/ });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await page.getByRole("button", { name: "Quick match" }).click();
    await openPause(page);
    await expect(pauseScreen(page).getByRole("button", { name: /Show blast zones/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("Bot Skirmish swaps the player loadout for bot readouts", async ({ page }) => {
    await openTitle(page);

    await page.getByRole("button", { name: "Bot Skirmish" }).click();

    await expect(page.locator(".bot-hud-chip")).toHaveCount(2);
    await expect(page.locator(".hud-chip", { hasText: "Bombs" })).toHaveCount(0);
  });

  test("Campaign opens on stage 1-1, keeps 1-2 locked, and starts the stage", async ({ page }) => {
    await openTitle(page);

    await page.getByRole("button", { name: "Campaign" }).click();

    const campaign = page.getByRole("dialog", { name: "Campaign" });
    await expect(campaign).toBeVisible();

    const ladder = campaign.getByRole("list", { name: "Act 1 stages" });
    const firstStage = ladder.getByRole("button", { name: /1-1/ });
    const secondStage = ladder.getByRole("button", { name: /1-2/ });
    await expect(firstStage).toHaveAttribute("data-state", "next");
    await expect(firstStage).toHaveAttribute("aria-pressed", "true");
    await expect(secondStage).toHaveAttribute("data-state", "locked");

    await secondStage.click();
    await expect(campaign.getByText("Clear stage 1-1 to unlock this stage.")).toBeVisible();
    await expect(campaign.getByRole("button", { name: "Start stage" })).toBeDisabled();

    await firstStage.click();
    await campaign.getByRole("button", { name: "Start stage" }).click();

    await expect(campaign).toBeHidden();
    const stageChip = page.locator(".hud-chip-stage");
    await expect(stageChip).toContainText("Stage 1-1");
    await expect(stageChip).toContainText("Fuse Rush");
  });

  test("Act 2 stays locked until Act 1 is cleared", async ({ page }) => {
    await openTitle(page);

    await page.getByRole("button", { name: "Campaign" }).click();
    const campaign = page.getByRole("dialog", { name: "Campaign" });
    const acts = campaign.getByRole("group", { name: "Acts" });

    await expect(acts.getByRole("button", { name: /Act 2/ })).toHaveAttribute("data-locked", "true");
    await acts.getByRole("button", { name: /Act 2/ }).click();

    await expect(campaign.getByRole("list", { name: "Act 2 stages" })).toBeVisible();
    await expect(campaign.getByText(/Clear Act 1 \(finish stage 1-4\)/)).toBeVisible();
    await expect(campaign.getByRole("button", { name: "Start stage" })).toBeDisabled();
  });

  test("the Act 2 gauntlet puts two bots on the board", async ({ page }) => {
    await page.addInitScript(() => {
      const cleared = { stars: 1, bestTimeMs: 90_000 };
      window.localStorage.setItem(
        "neon-fuse:campaign-progress",
        JSON.stringify({
          stages: {
            "1-1": cleared,
            "1-2": cleared,
            "1-3": cleared,
            "1-4": cleared,
            "2-1": cleared,
            "2-2": cleared,
            "2-3": cleared,
            "2-4": cleared
          }
        })
      );
    });
    await openTitle(page);

    await page.getByRole("button", { name: "Campaign" }).click();
    const campaign = page.getByRole("dialog", { name: "Campaign" });
    const gauntlet = campaign.getByRole("list", { name: "Act 2 stages" }).getByRole("button", { name: /2-5/ });

    await expect(gauntlet).toHaveAttribute("data-state", "next");
    await expect(campaign.locator(".trait-pill", { hasText: "Format" })).toContainText("1v2");
    await campaign.getByRole("button", { name: "Start stage" }).click();

    await expect(page.locator(".hud-chip-stage")).toContainText("Gauntlet");
    await expect(page.locator(".hud-chip-bots")).toContainText("2/2");
  });

  test("Act 3 opens Megagrid stages on boards bigger than the standard arena", async ({ page }) => {
    await page.addInitScript(() => {
      const cleared = { stars: 1, bestTimeMs: 90_000 };
      const ids = ["1-1", "1-2", "1-3", "1-4", "2-1", "2-2", "2-3", "2-4", "2-5"];
      window.localStorage.setItem(
        "neon-fuse:campaign-progress",
        JSON.stringify({ stages: Object.fromEntries(ids.map((id) => [id, cleared])) })
      );
    });
    await openTitle(page);

    await page.getByRole("button", { name: "Campaign" }).click();
    const campaign = page.getByRole("dialog", { name: "Campaign" });

    await expect(campaign.getByRole("group", { name: "Acts" }).getByRole("button", { name: /Act 3/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(campaign.getByRole("list", { name: "Act 3 stages" }).getByRole("button", { name: /3-1/ })).toHaveAttribute(
      "data-state",
      "next"
    );
    await expect(campaign.locator(".trait-pill", { hasText: "Board" })).toContainText("19×15");
    await campaign.getByRole("button", { name: "Start stage" }).click();

    await expect(page.locator(".hud-chip-stage")).toContainText("Stage 3-1");
    await expect(statusChip(page)).toHaveText(/^[123]$|Fuse!|Live/);
  });

  test("Daily Fuse opens today's briefing from the title screen and starts the round", async ({ page }) => {
    await pinDailyClock(page);
    await openTitle(page);

    await page.getByRole("region", { name: "Solo" }).getByRole("button", { name: "Daily Fuse" }).click();

    const daily = page.getByRole("dialog", { name: "Daily Fuse" });
    await expect(daily).toBeVisible();
    await expect(daily.locator(".daily-modifier-label")).toHaveText(DAILY_CHALLENGE.modifier.label);
    for (const bot of getDailyOpponents(DAILY_CHALLENGE)) {
      await expect(daily.getByRole("heading", { level: 4 })).toContainText(bot.name);
    }
    await expect(daily.locator(".trait-pill", { hasText: "Board" })).toContainText(
      `${DAILY_CHALLENGE.arena.cols}×${DAILY_CHALLENGE.arena.rows}`
    );
    await expect(daily.locator(".daily-status")).toContainText("Not cleared yet");
    await expect(daily.locator(".daily-note")).toContainText("unranked");

    await daily.getByRole("button", { name: "Play today's fuse" }).click();

    await expect(daily).toBeHidden();
    const chip = page.locator(".hud-chip-daily");
    await expect(chip).toContainText("Daily Fuse");
    await expect(chip).toContainText(DAILY_CHALLENGE.modifier.label);
    await expect(statusChip(page)).toHaveText(/^Warmup$|^[123]$|Fuse!|Live/);
  });

  test("Daily Fuse shows a stored streak and today's clear", async ({ page }) => {
    await page.addInitScript((day) => {
      window.localStorage.setItem(
        "neon-fuse:daily-progress",
        JSON.stringify({
          totalClears: 5,
          longestStreak: 4,
          runLength: 3,
          lastClearedKey: day,
          bestTimeMs: 41_000,
          recent: { [day]: 52_000 }
        })
      );
    }, DAILY_DAY);
    await pinDailyClock(page);
    await openTitle(page);

    const dailyMode = page.getByRole("region", { name: "Solo" }).getByRole("button", { name: "Daily Fuse" });
    await expect(dailyMode).toContainText("Streak 3");
    await dailyMode.click();

    const daily = page.getByRole("dialog", { name: "Daily Fuse" });
    await expect(daily.locator(".daily-streak-count")).toHaveText("3");
    await expect(daily.locator(".daily-status")).toContainText("Cleared today in 0:52");
    await expect(daily.locator(".trait-pill", { hasText: "Longest" })).toContainText("4 days");
    await expect(daily.getByRole("button", { name: "Replay today's fuse" })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(daily).toBeHidden();
  });

  test("the title screen menu opens with Escape-to-close and returns focus", async ({ page }) => {
    await openTitle(page);

    const menuButton = page.getByRole("button", { name: "Menu", exact: true });
    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".shell-menu-item").first()).toBeFocused();
    await expect(page.locator(".shell-menu-panel").getByRole("link", { name: "Privacy" })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await expect(menuButton).toBeFocused();
  });

  test("Profile falls back to the account name while profile sync is offline", async ({ page }) => {
    await openShell(page);

    await openPauseItem(page, /Profile$/);

    const profile = page.getByRole("dialog", { name: "Fighter Profile" });
    await expect(profile).toBeVisible();
    await expect(profile.getByRole("heading", { name: TEST_PILOT })).toBeVisible();
    await expect(profile.getByRole("heading", { name: "Match Record" })).toBeVisible();

    const achievements = profile.getByLabel("Achievement progress");
    for (const name of ["Ladder Climber", "Overclocked", "Megagrid"]) {
      await expect(achievements.getByText(name, { exact: true })).toBeVisible();
    }

    await profile.getByRole("button", { name: "Close profile" }).click();
    await expect(profile).toBeHidden();
  });

  test("High Scores lists the leaderboard", async ({ page }) => {
    await stubHighScores(page);
    await openShell(page);

    await openPauseItem(page, "High Scores");

    const scores = page.getByRole("dialog", { name: "High Scores" });
    await expect(scores).toBeVisible();
    await expect(scores.getByText("ACE")).toBeVisible();
    await expect(scores.getByText("4200").or(scores.getByText("4,200"))).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(scores).toBeHidden();
  });

  test("Tracks and Bot Lab open from the menu", async ({ page }) => {
    await openShell(page);

    await openPauseItem(page, "Tracks");
    const tracks = page.getByRole("dialog", { name: "Music" });
    await expect(tracks).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tracks).toBeHidden();

    await openPauseItem(page, "Bots");
    const botLab = page.getByRole("dialog", { name: "Bot Lab" });
    await expect(botLab).toBeVisible();
    await expect(botLab.getByLabel("Bot profile info")).toBeVisible();
    await botLab.getByRole("button", { name: "Close Bot Lab" }).click();
    await expect(botLab).toBeHidden();
  });

  test("a first visit opens How to play once", async ({ page }) => {
    await signIn(page, { firstVisit: true });
    await page.goto("/");

    const guide = page.getByRole("dialog", { name: "How to play" });
    await expect(guide).toBeVisible();
    await expect(guide.getByText("Arrow keys or WASD")).toBeVisible();
    await expect(guide.getByText("Touch: D-pad")).toBeVisible();
    await guide.getByRole("button", { name: "Got it" }).click();
    await expect(guide).toBeHidden();
    await expect(page.getByRole("button", { name: "Quick match" })).toBeVisible();

    // The device now counts as a returning player.
    await page.reload();
    await expect(page.getByRole("button", { name: "Quick match" })).toBeVisible();
    await expect(guide).toBeHidden();
  });

  test("How to play and Settings open from the menu", async ({ page }) => {
    await openShell(page);
    await expect(page.getByRole("dialog", { name: "How to play" })).toBeHidden();

    await openPauseItem(page, "How to play");
    const guide = page.getByRole("dialog", { name: "How to play" });
    await expect(guide).toBeVisible();
    await expect(guide.getByRole("heading", { name: "Perks" })).toBeVisible();
    await expect(guide.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(guide).toBeHidden();

    await openPauseItem(page, "Settings");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings).toBeVisible();
    await expect(settings.getByRole("slider", { name: "Music" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
  });
});

test.describe("touch layout", () => {
  test.skip(({ isMobile }) => !isMobile, "phone project only");

  test("phones get the D-pad and action buttons", async ({ page }) => {
    await openShell(page);

    const touch = page.getByRole("complementary", { name: "Touch controls" });
    await expect(touch).toBeVisible();
    await expect(touch.getByRole("group", { name: "Move" })).toBeVisible();
    await expect(touch.getByRole("button", { name: "Plant bomb" })).toBeVisible();
    await expect(touch.getByRole("button", { name: "Reset round" })).toBeVisible();
    // The Perks chip stays out of the crowded phone HUD until a perk is held.
    await expect(page.locator(".hud-chip-perks")).toBeHidden();
    // Detonate appears only while the player holds Remote.
    await expect(touch.getByRole("button", { name: "Detonate remote bomb" })).toHaveCount(0);
  });
});
