const assert = require("node:assert/strict");
const { runBrowser } = require("./support/browser.cjs");
const fixture = require("../web/fictional-week.json");

const { baseline, expected } = fixture;
const loaded = (page) => page.locator("body:not(.app-loading) #t-today").waitFor();
const saved = (page) =>
  page.waitForFunction(() => document.querySelector("#sync")?.dataset.state === "saved");
const chooseTodayView = async (page, value) => {
  await page.locator("#t-account").click();
  await page.locator("#account-tab-profile").click();
  await page.locator('[name="todayView"]').selectOption(value);
  await page.locator("#profile-save").click();
  await page.locator("#profile-msg").filter({ hasText: "Saved." }).waitFor();
  await page.locator("#t-today").click();
  await page.locator(`#today-panel[data-view="${value}"]`).waitFor();
};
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
  await chooseTodayView(desktop, "symptoms");
  await desktop.locator(".checkin-panel").waitFor({ state: "hidden" });
  await harness.screenshot(desktop, "stage4-fresh-diary-desktop.png");
  await desktop.locator("#capture-now").press("Enter");
  await desktop.locator("#capture-status").filter({ hasText: "Capture saved" }).waitFor();
  const diary = await exportAccount(desktop);
  assert.equal(Object.keys(diary).filter((id) => id.startsWith("e-")).length, 1);
  assert.ok(!Object.keys(diary).some((id) => id.startsWith("d-")));
  await desktop.locator("#capture-undo").press("Enter");
  await desktop.locator("#capture-status").filter({ hasText: "Capture undone" }).waitFor();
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
  await saved(desktop);
  const kept = await exportAccount(desktop);
  assert.deepEqual(kept[`d-${from}`], baseline[`d-${from}`], "keeping the call does not log it");
  const keptCall = kept[`p-${from}`].entries.find((row) => row.a === "Work call");
  assert.equal(keptCall.adjustments.at(-1).action, "keep");
  assert.equal(keptCall.adjustments.at(-1).episode, undefined);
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
  assert.deepEqual(await exportAccount(desktop), kept, "Undo returns both reservations");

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
    kept[`p-${from}`].entries.filter(({ id }) => id !== entry),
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
  // Return the shop so the Both walkthrough can move it while offline.
  const resetShop = moveSaved();
  await desktop.locator("#toastbar").getByRole("button", { name: "Undo" }).press("Enter");
  await resetShop;
  await saved(desktop);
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
  assert.deepEqual(await exportAccount(desktop), kept);
  assert.equal(await desktop.evaluate(() => document.activeElement.id), "capture-now");

  const handset = pages[1].page.context();
  let phone = pages[1].page;
  await pages[1].open("today");
  await phone.evaluate(() => navigator.serviceWorker.ready);
  await phone.reload();
  await loaded(phone);
  await handset.clock.setFixedTime(new Date(expected.changeFromUsual.capturedAt));
  await chooseTodayView(phone, "both");
  await phone.locator("#t-account").tap();
  await phone.locator("#account-tab-profile").tap();
  await phone.locator("#profile-form").getByText("Symptom shortcuts", { exact: true }).tap();
  await phone.locator("#profile-episode-pins").fill("Words felt jumbled");
  await phone.locator("#profile-save").tap();
  await phone.locator("#profile-msg").filter({ hasText: "Saved." }).waitFor();
  await phone.locator("#t-today").tap();
  const captureButton = phone.locator("#capture-now");
  const target = await captureButton.boundingBox();
  assert.ok(target && target.height >= 44 && target.y + target.height <= 844);
  await harness.screenshot(phone, "capture-today-dark.png");
  await handset.setOffline(true);
  await captureButton.tap();
  await phone.locator("#capture-status").filter({ hasText: "queued on this device" }).waitFor();
  await phone.locator("#capture-adjust").tap();
  await phone.locator("#plan-list").getByRole("button", { name: "Adjust Food shop" }).tap();
  await phone.locator("#plan-adjust-action").selectOption("move");
  assert.equal(await phone.locator("#plan-adjust-link").isChecked(), false);
  await phone.locator("#plan-adjust-link").check();
  await phone.locator("#plan-adjust-save").tap();
  await phone.locator("#plan-adjust").waitFor({ state: "hidden" });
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
  await phone.locator("#ep-sym-shortcuts summary").tap();
  await phone.getByRole("button", { name: "Add light sensitivity", exact: true }).tap();
  await phone.getByRole("button", { name: "Add walking change", exact: true }).tap();
  await phone.getByRole("button", { name: "Add walking change", exact: true }).tap();
  assert.match(await phone.locator("#ep-shortcut-status").textContent(), /already selected/);
  await phone.getByRole("button", { name: "Words felt jumbled", exact: true }).tap();
  await phone.locator("#ep-extra summary").tap();
  await phone.locator("#ep-headache").selectOption("no");
  await phone.locator("#ep-medication").fill("Fictional medicine");
  await phone.locator("#ep-impact").fill("Left the shop early");
  await harness.screenshot(phone, "stage5-combined-shortcuts-phone.png");
  await phone.locator("#ep-save").tap();
  await phone.locator("#eptoast").filter({ hasText: "queued on this device" }).waitFor();
  await handset.setOffline(false);
  await phone.evaluate(() => window.dispatchEvent(new Event("online")));
  await phone.locator("#eptoast").filter({ hasText: "Saved." }).waitFor();
  const withoutOnset = (await exportAccount(phone))[captureId];
  assert.equal(withoutOnset.when, "");
  assert.equal(withoutOnset.changeFromUsual, true);
  assert.deepEqual(withoutOnset.symptoms.toSorted(), [
    "Light sensitivity",
    "Walking changed",
    "Words felt jumbled",
  ]);
  assert.equal(withoutOnset.headache, "no");
  assert.equal(withoutOnset.medicationTaken, "Fictional medicine");
  assert.equal(withoutOnset.episodeImpact, "Left the shop early");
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
  if ((await phone.locator("#ep-extra").getAttribute("open")) == null)
    await phone.locator("#ep-extra summary").tap();
  await phone.locator("#ep-recovered").fill(expected.changeFromUsual.approximateOnset);
  await phone.locator("#ep-recovery").fill("Could read again after resting");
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

  const checkAppointment = async (ended) => {
    const filter = phone.locator("#history-filter-panel");
    if ((await filter.getAttribute("open")) == null) await filter.locator("summary").tap();
    const date = expected.changeFromUsual.capturedAt.slice(0, 10);
    await phone.locator("#hist-from").fill(date);
    await phone.locator("#hist-to").fill(date);
    await phone.locator("#history-prepare").tap();
    const summary = phone.locator("#summary-preview");
    assert.match(await summary.textContent(), /Episodes \(2\)/);
    assert.match(await summary.textContent(), /Started before this period/);
    assert.match(await summary.textContent(), /1 day with an Episode time recorded/);
    assert.doesNotMatch(
      await summary.textContent(),
      /Fictional medicine|Noticed a change while getting ready/,
    );
    assert.equal((await summary.textContent()).includes("Still going"), !ended);
    assert.equal(
      await summary.evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
      "appointment preview fits the phone",
    );
    const impact = summary.locator('td[data-label="What was noticed"] p').filter({
      hasText: "Impact:",
    });
    assert.equal(
      await impact.evaluate((el) => getComputedStyle(el).gridColumnStart),
      "2",
      "impact stays in the value column on the phone",
    );
    if (ended) await harness.screenshot(phone, "stage6-restored-appointment-phone.png");
    await phone.locator("#sum-preview").tap();
    await phone.locator("#history-share > summary").tap();
    await phone.locator("#history-range").selectOption("30");
  };
  await checkAppointment(false);

  await handset.clock.setFixedTime(new Date("2026-11-19T20:00:00Z"));
  await phone.locator("#t-today").tap();
  await phone.locator(`#today-ongoing [data-end-episode-now="${expected.ongoingEpisode}"]`).tap();
  await saved(phone);
  const finished = await exportAccount(phone);
  assert.ok(finished[expected.ongoingEpisode].endedAt, "legacy Episode still ends");
  assert.equal(finished[expected.ongoingEpisode].duration, "Over a day");
  await handset.clock.setFixedTime(new Date(expected.changeFromUsual.capturedAt));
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
  await phone.locator("#t-account").tap();
  await phone.locator("#account-tab-profile").tap();
  const shortcutSettings = phone
    .locator("#profile-form details")
    .filter({ has: phone.getByText("Symptom shortcuts", { exact: true }) });
  if ((await shortcutSettings.getAttribute("open")) == null)
    await shortcutSettings.locator("summary").tap();
  await phone.locator('[name="episodeTemplates"]').selectOption("migraine");
  await phone.locator("#profile-episode-pins").fill("Speech felt slower");
  await phone.locator("#profile-save").tap();
  await phone.locator("#profile-msg").filter({ hasText: "Saved." }).waitFor();
  await phone.locator("#t-history").tap();
  await checkAppointment(true);
  if ((await section.getAttribute("open")) == null) await section.locator("summary").tap();
  const captureRow = phone
    .locator("#eps .ep")
    .filter({ has: phone.locator(`[data-id="${captureId}"]`) });
  assert.match(await captureRow.textContent(), /Linked plan adjustment · Moved Food shop/);
  await captureRow.getByRole("button", { name: "Edit" }).tap();
  const editedShortcuts = phone.locator("#ep-sym-shortcuts");
  if ((await editedShortcuts.getAttribute("open")) == null)
    await editedShortcuts.locator("summary").tap();
  assert.equal(await phone.locator("#ep-shortcuts-fnd").isVisible(), false);
  await editedShortcuts.getByRole("button", { name: "Speech felt slower", exact: true }).waitFor();
  assert.equal(await phone.locator('input[name="sym"][value="Walking changed"]').isChecked(), true);
  assert.equal(
    await phone.locator('input[name="sym"][value="Words felt jumbled"]').isChecked(),
    true,
  );
  assert.equal(await phone.locator("#ep-recovery").inputValue(), "Could read again after resting");
  assert.equal(
    await phone.locator("#ep-recovered").inputValue(),
    expected.changeFromUsual.approximateOnset,
  );
  await handset.setOffline(true);
  await phone.evaluate(() => window.dispatchEvent(new Event("offline")));
  if ((await phone.locator("#ep-extra").getAttribute("open")) == null)
    await phone.locator("#ep-extra summary").tap();
  const replayedImpact = "Left the shop early and rested at home";
  await phone.locator("#ep-impact").fill(replayedImpact);
  await phone.locator("#ep-save").tap();
  await phone.locator("#eptoast").filter({ hasText: "queued on this device" }).waitFor();
  assert.deepEqual(
    (await exportAccount(desktop))[captureId],
    finished[captureId],
    "the offline edit has not reached the server",
  );
  await handset.setOffline(false);
  await phone.evaluate(() => window.dispatchEvent(new Event("online")));
  await phone.locator("#eptoast").filter({ hasText: "Saved." }).waitFor();
  const replayed = await exportAccount(phone);
  assert.deepEqual(replayed[captureId], {
    ...finished[captureId],
    episodeImpact: replayedImpact,
  });
  assert.equal(Object.keys(replayed).filter((id) => id.startsWith("e-")).length, 2);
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
  assert.doesNotMatch(await captureRow.textContent(), /Work call/);
  assert.match(await captureRow.textContent(), /Moved Food shop/);

  await handset.clock.setFixedTime(new Date(expected.explicitlySymptomFree + "T12:00:00Z"));
  await phone.locator("#t-today").tap();
  await phone.locator("#today-symptom-free").tap();
  await phone.locator("#today-observation-status").filter({ hasText: "Saved." }).waitFor();
  assert.equal(
    (await exportAccount(phone))[`d-${expected.explicitlySymptomFree}`].symptomFree,
    true,
  );
  await handset.clock.setFixedTime(new Date(expected.changeFromUsual.capturedAt));
  await phone.locator("#t-history").tap();
  await phone.locator("#history-range").selectOption("7");
  await phone.locator("#history-recap summary").tap();
  const recap = phone.locator("#recap-days");
  const recapDate = (date) =>
    recap.locator("li").filter({ has: phone.locator(`[data-recap-day="${date}"]`) });
  assert.match(await recapDate(expected.unobserved).textContent(), /No observations recorded/);
  assert.match(
    await recapDate(expected.explicitlySymptomFree).textContent(),
    /Marked symptom-free/,
  );
  assert.match(await recapDate(from).textContent(), /Moved Food shop.*Linked to a symptom entry/s);
  await harness.screenshot(phone, "stage4-weekly-recap-phone.png");
  await recapDate(from).locator("button").tap();
  assert.equal(await phone.locator("#hist-from").inputValue(), from);

  await phone.locator("#history-range").selectOption("7");
  await recapDate(expected.explicitlySymptomFree).locator("button").tap();
  await phone.locator("[data-matrix-open]").tap();
  await phone
    .locator("#today-symptom-free")
    .filter({ hasText: "Remove symptom-free record" })
    .tap();
  await phone.locator("#today-observation-status").filter({ hasText: "Saved." }).waitFor();
  await phone.locator("#today-symptom-free").waitFor({ state: "hidden" });
  assert.equal(
    (await exportAccount(phone))[`d-${expected.explicitlySymptomFree}`].symptomFree,
    false,
  );
  await phone.locator("#day-back").tap();
  await phone.locator("#t-history").tap();
  await phone.locator("#history-range").selectOption("7");
  assert.match(
    await recapDate(expected.explicitlySymptomFree).textContent(),
    /No observations recorded/,
  );

  await desktop.reload();
  await loaded(desktop);
  await chooseTodayView(desktop, "energy");
  await desktop.locator("#capture-now").waitFor({ state: "hidden" });
  await desktop.locator("#today-plan [data-plan-action=complete][data-id=call]").click();
  await saved(desktop);
  const logged = await exportAccount(desktop);
  assert.ok(logged[`d-${from}`].entries.some((item) => item.a === "Work call"));
  assert.equal(logged.settings.profile.energyTheme, "spoons");
  await phone.reload();
  await loaded(phone);
  await chooseTodayView(phone, "both");

  // Keep the text-scaling probe separate from the native-size touch walkthrough.
  await phone.reload();
  await loaded(phone);
  await phone.locator("#t-today").tap();
  await phone.setViewportSize({ width: 320, height: 844 });
  await phone.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
    window.scrollTo(0, 0);
  });
  const enlarged = await phone.locator("#capture-now").boundingBox();
  assert.ok(enlarged && enlarged.x >= 0 && enlarged.x + enlarged.width <= 320);
  const adjustAction = await phone.locator("#capture-adjust").boundingBox();
  const remaining = await phone.locator("#today-plan h3").boundingBox();
  assert.ok(adjustAction && adjustAction.x >= 0 && adjustAction.x + adjustAction.width <= 320);
  assert.ok(
    remaining && enlarged.y < adjustAction.y + adjustAction.height && adjustAction.y < remaining.y,
  );
  const nextCommitment = await phone
    .locator("#today-plan")
    .getByText("Soup and toast")
    .boundingBox();
  const tabs = await phone.locator("#tabs").boundingBox();
  // At 200% text the name wraps to two lines; its first line must show above the tab bar without scrolling.
  // (This once passed whole only because the page overflowed to 407px and the phone zoomed out.)
  assert.ok(nextCommitment && tabs && nextCommitment.y + nextCommitment.height / 2 < tabs.y);
  await harness.screenshot(phone, "stage4-both-enlarged-phone.png");
  // Reflow: nothing on the page, the header included, may be wider than the phone at 200% text.
  const pageWidth = () => phone.evaluate(() => document.documentElement.scrollWidth);
  assert.equal(await pageWidth(), 320, "Today reflows at 320px with 200% text");
  // Scroll the tab bar itself first: with the Dashboard tab added, History starts past the tab bar's own edge.
  await phone.locator("#tabs").evaluate((bar) => (bar.scrollLeft = bar.scrollWidth));
  await phone.locator("#t-history").press("Enter");
  if ((await section.getAttribute("open")) == null) await section.locator("summary").press("Enter");
  await phone.locator(`#eps [data-id="${captureId}"].edit`).press("Enter");
  for (const id of ["ep-title", "ep-when", "ep-change-row", "ep-save", "ep-cancel"]) {
    const box = await phone.locator(`#${id}`).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 320, `${id} fits with enlarged text`);
  }
  assert.equal(await pageWidth(), 320, "History reflows at 320px with 200% text");
  const shortcuts = phone.locator("#ep-sym-shortcuts");
  if ((await shortcuts.getAttribute("open")) == null)
    await shortcuts.locator("summary").press("Enter");
  for (const button of await shortcuts.getByRole("button").all()) {
    const box = await button.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.x + box.width <= 320 && box.height >= 44,
      "shortcut stays within the viewport at 200% text",
    );
  }
  await desktop.locator("#t-episode").click();
  await desktop.locator("#ep-change").check();
  assert.equal(await desktop.locator("#ep-when").inputValue(), "");
  assert.equal(await desktop.locator("#ep-dur").inputValue(), "");
  await desktop.locator("#ep-save").click();
  await desktop.locator("#eptoast").filter({ hasText: "Saved." }).waitFor();
  const newChange = Object.entries(await exportAccount(desktop)).find(
    ([id, episode]) => id.startsWith("e-") && id !== captureId && episode.changeFromUsual,
  )?.[1];
  assert.ok(newChange?.capturedLocal);
  assert.equal(newChange.when, "");
  assert.equal(newChange.endedAt, "");
  assert.deepEqual(errors, []);
  console.log(
    "Fictional week: Today views, offline capture with combined shortcuts and linked shop move, recap and symptom-free correction, boundary-aware appointment summary and offline replay after Restore, legacy finish, atomic move and Undo, keep, linked swap and Done",
  );
});
