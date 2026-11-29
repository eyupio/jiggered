const assert = require("node:assert/strict");
const { runBrowser } = require("./support/browser.cjs");
const fixture = require("../web/fictional-week.json");

runBrowser({ name: "signed-out-demo" }, async (h) => {
  const browser = await h.launchBrowser();
  const publicContext = await browser.newContext({
    baseURL: h.base,
    viewport: { width: 320, height: 900 },
    hasTouch: true,
    isMobile: true,
    colorScheme: "dark",
  });
  const page = await publicContext.newPage();
  const accountRequests = [];
  const errors = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) accountRequests.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const day = (key) => page.locator(`[data-demo-day="${key}"]`);
  const { from, to } = fixture.expected.shopMove;

  await page.goto("/features/energy-tracking");
  await page.getByRole("link", { name: "Try planning a fictional week" }).tap();
  await page.locator("#demo-plan").waitFor();
  assert.match(await day(from).textContent(), /Food shop/);
  assert.match(await day(to).textContent(), /6 spoons projected left/);
  await page.locator("#demo-preview-move").tap();
  assert.match(await page.locator("#demo-destination").textContent(), /3 spoons projected left/);
  await page.locator("#demo-move").tap();
  assert.doesNotMatch(await day(from).textContent(), /Food shop/);
  assert.match(await day(from).textContent(), /Work call/);
  assert.equal(
    await day(to)
      .getByText(/Food shop/)
      .count(),
    2,
    "the existing Friday shop stays",
  );
  await page.getByRole("link", { name: "Explore the symptom diary" }).tap();
  await page.locator("#demo-preview-summary").tap();
  assert.match(await page.locator("#demo-week").textContent(), /Moved food shop to Fri/);
  assert.match(await page.locator("#demo-week").textContent(), /Marked symptom-free/);
  assert.match(
    await page.locator("#demo-summary").textContent(),
    /1 Episode.*1 observed symptom day.*5 without a symptom observation/s,
  );
  assert.doesNotMatch(await page.locator("#demo-summary").textContent(), /Dimmed the lights/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await h.screenshot(page, "demo-diary-narrow-dark.png");

  await page.locator("#demo-reset").tap();
  assert.doesNotMatch(await page.locator("#demo-week").textContent(), /Moved food shop/);
  await page.locator("#demo-summary").waitFor({ state: "hidden" });
  await page.getByRole("link", { name: "Adapt a busy day" }).tap();
  assert.match(await day(from).textContent(), /Food shop/);
  await page.goto("/features/symptom-tracking");
  await page.getByRole("link", { name: "Explore a fictional symptom diary" }).tap();
  await page.locator("#demo-diary").waitFor();
  assert.match(await page.locator("#demo-week").textContent(), /No observations recorded/);
  await page.getByRole("link", { name: "Self-host Jiggered", exact: true }).waitFor();
  assert.deepEqual(accountRequests, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => indexedDB.databases()), []);
  await publicContext.close();

  const accountContext = await browser.newContext({
    baseURL: h.base,
    viewport: { width: 1440, height: 900 },
  });
  const account = await accountContext.newPage();
  await account.goto("/login");
  await account.locator("#username").fill("tester");
  await account.locator("#password").fill("local-preview-password");
  await account.getByRole("button", { name: "Sign in", exact: true }).click();
  await account.locator("body:not(.app-loading) #t-today").waitFor();
  await account.waitForFunction(() => document.querySelector("#sync")?.dataset.state === "saved");
  await account.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const before = await (await account.request.get("/api/export")).json();

  let allowSave = false;
  await account.route("**/api/docs/*", (route) =>
    route.request().method() === "PUT" && !allowSave
      ? route.fulfill({ status: 503, body: "Fixture connection interruption" })
      : route.continue(),
  );
  await account.locator('#checkin [data-s="amber"]').click();
  await account
    .locator("#sync")
    .filter({ hasText: /kept on this device/ })
    .waitFor();
  await account.goto("/demo?view=plan");
  await account.locator("#demo-plan").waitFor();
  await account.getByRole("link", { name: "Open Jiggered", exact: true }).first().waitFor();
  await account.locator("#demo-preview-move").press("Enter");
  await h.screenshot(account, "demo-plan-preview-desktop.png");
  await account.locator("#demo-move").press("Enter");
  assert.match(await account.locator("#demo-status").textContent(), /Food shop moved/);
  assert.deepEqual(await (await account.request.get("/api/export")).json(), before);
  const cachedDemo = await account.evaluate(async () => {
    for (const name of await caches.keys())
      if (await (await caches.open(name)).match("/demo")) return true;
    return false;
  });
  assert.equal(cachedDemo, false, "a signed-in demo render is never cached by the worker");
  await account.getByRole("link", { name: "Open Jiggered", exact: true }).first().click();
  await account.locator("body:not(.app-loading) #t-today").waitFor();
  await account.locator("#checkin-done-text").filter({ hasText: "Amber" }).waitFor();
  await account
    .locator("#sync")
    .filter({ hasText: /kept on this device/ })
    .waitFor();
  allowSave = true;
  await account.evaluate(() => window.dispatchEvent(new Event("online")));
  await account.waitForFunction(() => document.querySelector("#sync")?.dataset.state === "saved");
  const after = await (await account.request.get("/api/export")).json();
  assert.equal(Object.keys(after).length, Object.keys(before).length + 1);
  assert.equal(Object.entries(after).find(([id]) => id.startsWith("d-"))?.[1].status, "amber");
  assert.equal(
    Object.keys(after).some((id) => id.startsWith("p-") || id.startsWith("e-")),
    false,
  );
  console.log(
    "Demo: two public entry points, plan preview and move, weekly summary, reset, phone layout and account queue isolation passed",
  );
});
