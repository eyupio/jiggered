const assert = require("node:assert/strict");
const { runBrowser } = require("./support/browser.cjs");
const fixture = require("./fixtures/energy-and-symptom-week.json");

const { baseline, expected } = fixture;
const loaded = (page) => page.locator("body:not(.app-loading) #t-today").waitFor();
const saved = (page) =>
  page.waitForFunction(() => document.querySelector("#sync")?.dataset.state === "saved");
const exportAccount = async (page) => {
  const response = await page.request.get("/api/export");
  assert.ok(response.ok(), "Account export succeeds");
  return response.json();
};

runBrowser({ name: "fictional-week" }, async (harness) => {
  const browser = await harness.launchBrowser();
  const errors = [];
  const pages = [];
  for (const [name, width, colorScheme] of [
    ["desktop", 1440, "light"],
    ["phone", 390, "dark"],
  ]) {
    const phone = name === "phone";
    const context = await browser.newContext({
      baseURL: harness.base,
      viewport: { width, height: phone ? 844 : 1000 },
      isMobile: phone,
      hasTouch: phone,
      timezoneId: fixture.timeZone,
      colorScheme,
    });
    await context.clock.install({ time: new Date(fixture.clock) });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/login");
    await page.locator("#username").fill("tester");
    await page.locator("#password").fill("local-preview-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await loaded(page);
    await saved(page);

    const open = async (tab) => {
      const trigger = page.locator(`#t-${tab}`);
      if (phone) await trigger.tap();
      else {
        await trigger.focus();
        await trigger.press("Enter");
      }
      await page.locator(`#${tab}-panel`).waitFor();
    };
    pages.push({ name, page, open });
    for (const [tab, marker] of [
      ["today", "#onboarding"],
      ["plan", "#plan-start-add"],
      ["episode", "#ep-when"],
      ["history", "#history-range"],
    ]) {
      await open(tab);
      await page.locator(marker).waitFor();
      await harness.screenshot(page, `week-fresh-${name}-${tab}.png`);
    }
    assert.deepEqual(
      Object.keys(await exportAccount(page)),
      ["settings"],
      "the fresh Account has only automatically seeded settings",
    );
  }

  const desktop = pages[0].page;
  // Each viewport has its own browser context and device copy.
  await pages[0].open("account");
  await desktop.locator("#account-tab-data").click();
  const fresh = await exportAccount(desktop);
  await desktop.locator('[name="import-mode"][value="overwrite"]').check();
  await desktop.locator("#import-file").setInputFiles({
    name: "fictional-week.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(baseline)),
  });
  await desktop.locator("#importform [type=submit]").click();
  await desktop.locator("#import-confirm").waitFor();
  assert.deepEqual(await exportAccount(desktop), fresh, "Restore preview is read-only");
  const backup = desktop.waitForEvent("download");
  await desktop.locator("#import-confirm").click();
  await backup;
  await desktop.locator("#import-msg").filter({ hasText: "Restored 5 records" }).waitFor();
  assert.deepEqual(
    await exportAccount(desktop),
    baseline,
    "Restore and JSON Export preserve the week",
  );

  await pages[1].page.reload();
  await loaded(pages[1].page);
  for (const { name, page, open } of pages) {
    for (const [tab, marker, content] of [
      ["today", "#today-ongoing", /Light sensitivity/],
      ["plan", "#plan-list", /Work call[\s\S]*Food shop/],
      ["episode", "#episode-ongoing", /Light sensitivity/],
      ["history", "#history-record-count", /1 day.*1 episode/i],
    ]) {
      await open(tab);
      const visible = page.locator(marker).filter({ hasText: content });
      await visible.waitFor();
      await harness.screenshot(page, `week-planner-${name}-${tab}.png`);
    }
    const browse = page.locator("#history-records summary");
    if (name === "phone") await browse.tap();
    else await browse.press("Enter");
    await page.locator("#eps .ep").filter({ hasText: "Light sensitivity" }).waitFor();
    const edit = page.locator(`#eps [data-id="${expected.ongoingEpisode}"].edit`);
    if (name === "phone") await edit.tap();
    else await edit.press("Enter");
    assert.equal(
      await page.locator("#ep-when").inputValue(),
      baseline[expected.ongoingEpisode].when,
    );
    const back = page.locator("#ep-cancel");
    if (name === "phone") await back.tap();
    else await back.press("Enter");
    await page.locator("#history-panel").waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `${name} History fits the viewport`,
    );
  }

  await pages[0].open("plan");
  const { entry, from, to } = expected.shopMove;
  const planList = desktop.locator("#plan-list");
  const confirm = desktop.locator("#plan-adjust-save");
  await planList.getByRole("button", { name: "Adjust Work call" }).press("Enter");
  await confirm.press("Enter");
  assert.deepEqual(await exportAccount(desktop), baseline, "keeping the call does not log it");
  const adjustShop = () =>
    planList.getByRole("button", { name: "Adjust Food shop" }).press("Enter");
  await adjustShop();
  await desktop.locator("#plan-adjust-action").selectOption("move");
  await desktop.locator("#plan-adjust-date").fill(to);
  const previewText = desktop.locator("#plan-adjust-preview");
  assert.match(await previewText.textContent(), /Walk to post box/);
  assert.match(await previewText.textContent(), /Projected after the move: 3 spoons/);
  await harness.screenshot(desktop, "stage3-move-desktop.png");
  const moveSaved = () =>
    desktop.waitForResponse(
      (response) => response.url().endsWith("/api/docs/plan-move") && response.ok(),
    );
  const firstMove = moveSaved();
  await confirm.press("Enter");
  await firstMove;
  const undoMove = moveSaved();
  await desktop.locator("#toastbar").getByRole("button", { name: "Undo" }).press("Enter");
  await undoMove;
  await saved(desktop);
  assert.deepEqual(await exportAccount(desktop), baseline, "Undo returns both reservations");

  // The server commits both documents, but the first response disappears.
  let replied;
  const lostReply = new Promise((resolve) => {
    replied = resolve;
  });
  const moveRoute = "**/api/docs/plan-move";
  await desktop.route(
    moveRoute,
    async (route) => {
      const response = await route.fetch();
      await route.abort();
      replied(response.status());
    },
    { times: 1 },
  );
  await adjustShop();
  await desktop.locator("#plan-adjust-action").selectOption("move");
  const retry = desktop.waitForResponse(
    (response) => response.url().endsWith("/api/docs/plan-move") && response.status() === 409,
  );
  await confirm.press("Enter");
  assert.equal(await lostReply, 200);
  await retry;
  await saved(desktop);
  const exported = await exportAccount(desktop);
  assert.deepEqual(
    exported[`p-${from}`].entries,
    baseline[`p-${from}`].entries.filter(({ id }) => id !== entry),
    "the shop releases its reservation while the call stays",
  );
  assert.deepEqual(
    exported[`p-${to}`].entries,
    [
      ...baseline[`p-${to}`].entries,
      {
        ...baseline[`p-${from}`].entries.find(({ id }) => id === entry),
        adjustments: [{ action: "move", from, to, activity: "Food shop" }],
      },
    ],
    "one shop reservation appears on the destination date",
  );
  assert.deepEqual(exported[`d-${from}`], baseline[`d-${from}`], "actual usage is unchanged");
  assert.deepEqual(exported[expected.ongoingEpisode], baseline[expected.ongoingEpisode]);
  // Keyboard capture and Undo use the real server. The check-in is untouched.
  await pages[0].open("today");
  await desktop.route("**/api/docs/e-*", (route) =>
    route.fulfill({ status: 422, json: { error: "Fictional capture refusal" } }),
  );
  await desktop.locator("#capture-now").press("Enter");
  await desktop.locator("#capture-status").filter({ hasText: "Capture refused" }).waitFor();
  await desktop.unroute("**/api/docs/e-*");
  await desktop.locator("#recovery").getByRole("button", { name: "Retry" }).click();
  await desktop.locator("#capture-status").filter({ hasText: "Capture saved" }).waitFor();
  await desktop.locator("#capture-undo").press("Enter");
  await desktop.locator("#capture-status").filter({ hasText: "Capture undone" }).waitFor();
  assert.deepEqual(await exportAccount(desktop), exported);
  assert.equal(await desktop.evaluate(() => document.activeElement.id), "capture-now");

  const handset = pages[1].page.context();
  let phone = pages[1].page;
  await pages[1].open("today");
  await phone.evaluate(() => navigator.serviceWorker.ready);
  await phone.reload();
  await loaded(phone);
  await handset.clock.setFixedTime(new Date(expected.changeFromUsual.capturedAt));
  const captureButton = phone.locator("#capture-now");
  const target = await captureButton.boundingBox();
  assert.ok(target && target.height >= 44 && target.y + target.height <= 844);
  await harness.screenshot(phone, "capture-today-dark.png");
  await handset.setOffline(true);
  await captureButton.tap();
  await phone.locator("#capture-status").filter({ hasText: "queued on this device" }).waitFor();
  await phone.close();
  phone = await handset.newPage();
  phone.on("pageerror", (error) => errors.push(error.message));
  await phone.goto("/");
  await loaded(phone);
  await phone.locator("#t-history").tap();
  const section = phone.locator("#history-records");
  if ((await section.getAttribute("open")) == null) await section.locator("summary").tap();
  const row = phone.locator("#eps .ep").filter({ hasText: "Something changed" });
  await row.waitFor();
  assert.equal(await row.count(), 1);
  const editCapture = row.getByRole("button", { name: "Edit" });
  const captureId = await editCapture.getAttribute("data-id");
  await editCapture.tap();
  assert.equal(await phone.locator("#ep-when").inputValue(), "", "unknown onset remains blank");
  await phone.locator("#ep-change").check();
  await phone.locator("#ep-save").tap();
  await phone.locator("#eptoast").filter({ hasText: "queued on this device" }).waitFor();
  await handset.setOffline(false);
  await phone.evaluate(() => window.dispatchEvent(new Event("online")));
  await phone.locator("#eptoast").filter({ hasText: "Saved." }).waitFor();
  const withoutOnset = (await exportAccount(phone))[captureId];
  assert.equal(withoutOnset.when, "");
  assert.equal(withoutOnset.changeFromUsual, true);
  await phone.locator("#ep-when").fill(expected.changeFromUsual.approximateOnset);
  await phone.locator("#ep-save").tap();
  await phone.locator("#eptoast").filter({ hasText: "Saved." }).waitFor();
  // Reach the return action by scrolling the form as on a phone.
  await phone.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await harness.screenshot(phone, "capture-detail-dark.png");
  await phone.locator("#ep-cancel").tap();
  await phone.locator("#eps .ep").filter({ hasText: "Approximate onset" }).waitFor();

  await phone.locator(`#eps [data-id="${captureId}"].edit`).tap();
  assert.equal(
    await phone.locator("#ep-dur").inputValue(),
    "",
    "recent onset leaves duration unrecorded",
  );
  await phone.locator("#ep-notes").fill("Noticed a change while getting ready");
  await phone.locator("#ep-save").tap();
  await phone.locator("#eptoast").filter({ hasText: "Saved." }).waitFor();
  await phone.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await phone.locator("#ep-cancel").tap();

  const snapshots = await exportAccount(phone);
  assert.equal(Object.keys(snapshots).filter((id) => id.startsWith("e-")).length, 2);
  assert.equal(
    snapshots[captureId].capturedAt,
    new Date(expected.changeFromUsual.capturedAt).toISOString(),
  );
  assert.equal(snapshots[captureId].when, expected.changeFromUsual.approximateOnset);
  assert.equal(snapshots[captureId].changeFromUsual, true);
  assert.equal(snapshots[captureId].duration, "");

  await phone.locator("#t-today").tap();
  await phone.locator(`#today-ongoing [data-end-episode-now="${expected.ongoingEpisode}"]`).tap();
  await saved(phone);
  const finished = await exportAccount(phone);
  assert.ok(finished[expected.ongoingEpisode].endedAt, "legacy Episode still ends");
  for (const id of [captureId, expected.ongoingEpisode]) {
    const response = await phone.request.delete(`/api/docs/${id}`, {
      headers: { "X-Requested-With": "jiggered" },
    });
    assert.equal(response.status(), 204);
  }
  const records = {
    [captureId]: finished[captureId],
    [expected.ongoingEpisode]: finished[expected.ongoingEpisode],
  };
  const preview = await phone.request.post("/api/restore/preview?mode=add", {
    headers: { "X-Requested-With": "jiggered" },
    data: records,
  });
  assert.ok(preview.ok());
  const restored = await phone.request.post("/api/restore?mode=add", {
    headers: { "X-Requested-With": "jiggered", "If-Match": (await preview.json()).token },
    data: records,
  });
  assert.ok(restored.ok());
  assert.deepEqual(await exportAccount(phone), finished);
  await phone.reload();
  await loaded(phone);
  await phone.locator("#t-history").tap();
  if ((await section.getAttribute("open")) == null) await section.locator("summary").tap();
  const captureRow = phone
    .locator("#eps .ep")
    .filter({ has: phone.locator(`[data-id="${captureId}"]`) });
  assert.doesNotMatch(await captureRow.textContent(), /Linked plan adjustment/);
  await captureRow.getByRole("button", { name: "Edit" }).tap();
  await phone.locator("#ep-plan").tap();
  await phone.locator("#plan-list").getByRole("button", { name: "Adjust Cook dinner" }).tap();
  await phone.locator("#plan-adjust-action").selectOption("swap");
  await phone.locator("#plan-adjust-swap").selectOption(expected.dinnerSwap.name);
  const link = phone.locator("#plan-adjust-link");
  assert.equal(await link.isChecked(), false);
  await harness.screenshot(phone, "stage3-swap-phone.png");
  await link.check();
  const swapSaved = phone.waitForResponse(
    (response) => response.url().endsWith(`/api/docs/p-${from}`) && response.ok(),
  );
  await phone.locator("#plan-adjust-save").tap();
  await swapSaved;
  await saved(phone);
  const swapped = await exportAccount(phone);
  const dinner = swapped[`p-${from}`].entries.find((item) => item.id === expected.dinnerSwap.entry);
  assert.equal(dinner.a, expected.dinnerSwap.name);
  assert.equal(dinner.c, expected.dinnerSwap.cost);
  assert.equal(dinner.adjustments[0].episode, captureId);
  assert.deepEqual(swapped[`d-${from}`], baseline[`d-${from}`]);
  await phone.locator("#t-history").tap();
  if ((await section.getAttribute("open")) == null) await section.locator("summary").tap();
  assert.match(await captureRow.textContent(), /Swapped Cook dinner for Soup and toast/);
  assert.doesNotMatch(await captureRow.textContent(), /Food shop/);

  // Keep the text-scaling probe separate from the native-size touch walkthrough.
  await phone.reload();
  await loaded(phone);
  await phone.locator("#t-today").tap();
  await phone.setViewportSize({ width: 320, height: 844 });
  await phone.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  const enlarged = await phone.locator("#capture-now").boundingBox();
  assert.ok(enlarged && enlarged.x >= 0 && enlarged.x + enlarged.width <= 320);
  await phone.locator("#t-history").press("Enter");
  if ((await section.getAttribute("open")) == null) await section.locator("summary").press("Enter");
  await phone.locator(`#eps [data-id="${captureId}"].edit`).press("Enter");
  for (const id of ["ep-title", "ep-when", "ep-change-row", "ep-save", "ep-cancel"]) {
    const box = await phone.locator(`#${id}`).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 320, `${id} fits with enlarged text`);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Fictional week: fresh and planner walkthroughs, offline capture and details, Undo, legacy finish, JSON Export and Restore, atomic plan move, Undo, keep and linked swap",
  );
});
