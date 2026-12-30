import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const password = "a long enough password";
const greeting = (page: Page) => page.getByRole("heading", { name: "10 words for you today, Mina" });

async function signUpWithForm(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "I'm new here" }).click();
  await page.getByLabel("Name").fill("Mina");
  await page.getByLabel("Email").fill(`${randomUUID()}@example.com`);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(greeting(page)).toBeVisible();
}

/** Skips the form, which the first test covers. */
async function signUp(page: Page) {
  const response = await page.request.post("/api/auth/register", {
    data: { email: `${randomUUID()}@example.com`, name: "Mina", password, timezone: "Europe/Berlin" },
  });
  expect(response.status()).toBe(201);
  await page.goto("/");
  await expect(greeting(page)).toBeVisible();
}

test("learn words, survive a lost response, and see the progress", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signUpWithForm(page);
  await page.getByRole("link", { name: "Start learning" }).click();
  await expect(page.getByText("Underpad")).toBeVisible();

  // The server saves the first review, but the browser never hears back and retries.
  let dropped = false;
  await page.route("**/api/study/reviews", async (route) => {
    if (dropped) return route.continue();
    dropped = true;
    await route.fetch();
    await route.abort();
  });
  await page.keyboard.press("Space");
  await expect(page.locator(".answer")).toContainText("die Unterlage");
  await page.keyboard.press("3");
  await expect(page.getByText("Disposable gloves")).toBeVisible();
  expect(dropped).toBe(true);

  for (let i = 0; i < 9; i++) {
    await page.getByRole("button", { name: "Show German word" }).click();
    await page.getByRole("button", { name: "Good" }).click();
  }
  await expect(page.getByRole("heading", { name: "10 words learned in this round" })).toBeVisible();
  await page.getByRole("link", { name: "Today" }).click();
  await expect(page.getByRole("heading", { name: "You're done for today, Mina" })).toBeVisible();
  await expect(page.locator(".figures div").filter({ hasText: "Reviews today" })).toContainText("10");
  expect(errors).toEqual([]);
});

test("a forgotten word comes back in the same round", async ({ page }) => {
  await signUp(page);
  await page.goto("/learn?topic=laboratory");
  const first = await page.locator(".prompt").innerText();
  await page.getByRole("button", { name: "Show German word" }).click();
  await page.getByRole("button", { name: "Forgot" }).click();
  for (let i = 0; i < 9; i++) {
    await page.getByRole("button", { name: "Show German word" }).click();
    await page.getByRole("button", { name: "Easy" }).click();
  }
  await expect(page.locator(".prompt")).toHaveText(first);
});

test("finish a picture quiz and a typing question", async ({ page }) => {
  await signUp(page);
  await page.getByRole("link", { name: "Take a quiz" }).click();
  await page.getByRole("button", { name: "Start 10 questions" }).click();
  for (let i = 0; i < 10; i++) {
    await page.locator(".options button").first().click();
    await page.getByRole("button", { name: i < 9 ? "Next question" : "See result" }).click();
  }
  await expect(page.getByRole("heading", { name: /\d+ of 10 right/ })).toBeVisible();
  await page.getByRole("button", { name: "Change quiz" }).click();
  await page.getByText("Write the German word yourself").click();
  await page.getByRole("button", { name: "Start 10 questions" }).click();
  await page.getByRole("textbox", { name: "German word" }).fill("Unsinn");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Not quite")).toBeVisible();
});

test("search words, change settings, sign out", async ({ page }) => {
  await signUp(page);
  await page.getByRole("link", { name: "Words" }).click();
  await page.getByLabel("Search German or English").fill("fussst");
  await expect(page.getByText("1 word", { exact: true })).toBeVisible();
  await expect(page.locator(".words")).toContainText("die Fußstütze");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("New words per day").fill("4");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  await page.getByRole("link", { name: "Today" }).click();
  await expect(page.getByRole("heading", { name: "4 words for you today, Mina" })).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a teacher sets homework and follows a learner", async ({ page, browser }, info) => {
  await signUp(page);
  await page.goto("/classes");
  await page.getByLabel("Class name").fill("Station 3");
  await page.getByRole("button", { name: "Create class" }).click();
  const code = await page.locator(".code").innerText();
  await page.getByLabel("Topic").selectOption("laboratory");
  await page.getByLabel("Due").fill("2030-01-15");
  await page.getByRole("button", { name: "Set homework" }).click();
  await expect(page.getByText("0 of 0 done")).toBeVisible();

  const context = await browser.newContext({ baseURL: info.project.use.baseURL! });
  const learner = await context.newPage();
  await signUp(learner);
  await learner.goto("/classes");
  await learner.getByLabel("Class code").fill(code.toLowerCase());
  await learner.getByRole("button", { name: "Join class" }).click();
  await learner.getByRole("link", { name: /Laboratory/ }).click();
  await learner.getByRole("button", { name: "Show German word" }).click();
  await learner.getByRole("button", { name: "Good" }).click();
  await learner.getByRole("link", { name: "Today" }).click();
  await expect(learner.getByRole("heading", { name: "Homework" })).toBeVisible();
  await context.close();

  await page.reload();
  await expect(page.getByRole("row", { name: /Mina/ })).toContainText("1 / 15");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("learn offline, even after a reload, and sync later", async ({ page, context }) => {
  await signUp(page);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.getByRole("link", { name: "Start learning" }).click();
  await expect(page.getByText("Underpad")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  const rate = async (name: string) => {
    await page.getByRole("button", { name: "Show German word" }).click();
    await page.getByRole("button", { name }).click();
  };
  await rate("Good");
  await rate("Good");
  await expect(page.getByText("2 answers saved on this device")).toBeVisible();
  await page.reload();
  await expect(page.locator(".prompt")).toHaveText("Mask");
  await rate("Good");
  await context.setOffline(false);
  await expect.poll(async () => (await (await page.request.get("/api/stats")).json()).reviewedToday).toBe(3);
  await expect(page.getByText("You're offline")).toBeHidden();
});

test("no page scrolls sideways", async ({ page }) => {
  await signUp(page);
  for (const path of ["/", "/learn", "/quiz", "/words", "/classes", "/settings"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
});
