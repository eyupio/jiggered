// Real-browser check of Today: the first-run checklist, the check-in that collapses to one line with Undo, and the
// activity picker: groups start open so a new list shows buttons, a logged activity turns green with a count
// and -/+ buttons in place, and groups the person opens stay open.
// Needs Playwright (see the README); run with `node test/browser-today.cjs`. It builds a temporary binary and database.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { runBrowser } = require("./support/browser.cjs");
const saved = (page) =>
  page.waitForFunction(() => document.querySelector("#sync")?.dataset.state === "saved");
const groups = (page) =>
  page.evaluate(() => [...document.querySelectorAll("#acts details.act-group")].map((d) => d.open));

runBrowser({ name: "today", portEnv: "JIGGERED_TODAY_PORT" }, async (harness) => {
  const { base } = harness;
  const browser = await harness.launchBrowser();
  const page = await (
    await browser.newContext({ viewport: { width: 390, height: 900 } })
  ).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(base + "/login");
  await page.locator("#username").fill("tester");
  await page.locator("#password").fill("local-preview-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator("#acts details.act-group").first().waitFor();
  await saved(page);

  // A new account gets the first-run checklist, with nothing ticked yet.
  await page.locator("#onboarding").waitFor();
  assert.equal(
    await page.locator("#onboarding li.done").count(),
    0,
    "nothing is ticked before anything is logged",
  );

  // The compact setup strip leaves the check-in on the first phone screen.
  const checkin = await page.locator("#checkin").boundingBox();
  assert.ok(checkin && checkin.y + checkin.height <= 844, "the check-in is on the first screen");

  // The check-in collapses to one line once chosen; changing or clearing it offers Undo.
  await page.locator('#checkin [data-s="amber"]').click();
  await saved(page);
  assert.ok(await page.locator("#checkin-done").isVisible(), "a chosen check-in becomes one line");
  assert.equal(await page.locator("#checkin").isVisible(), false);
  assert.match(await page.locator("#checkin-done-text").textContent(), /Amber/);
  assert.ok(await page.locator("#step-checkin.done").count(), "the check-in step ticks itself");
  await page.locator("#checkin-change").click();
  await page.locator('#checkin [data-s="amber"]').click(); // tapping the chosen one clears it
  await saved(page);
  assert.match(await page.locator("#advice").textContent(), /Pick one/);
  await page.locator("#toastbar button", { hasText: "Undo" }).click();
  await saved(page);
  assert.match(
    await page.locator("#checkin-done-text").textContent(),
    /Amber/,
    "Undo restores the cleared check-in",
  );

  // Groups start open, so a new list shows buttons straight away; nothing is pinned yet.
  const initial = await groups(page);
  assert.ok(initial.length >= 2, "the default list has several groups");
  assert.deepEqual(
    initial.filter((x) => !x),
    [],
    "every group starts open",
  );
  assert.equal(await page.locator("#acts .act.on").count(), 0, "nothing is logged yet");

  // Log the first group's first activity.
  const firstButton = page.locator("#acts details.act-group[open] button.act").first();
  const name = (await firstButton.locator("span").first().textContent()).trim();
  const inList = (el) =>
    el.evaluate((e) => {
      const a = e.getBoundingClientRect(),
        b = document.getElementById("acts").getBoundingClientRect();
      return { x: a.x - b.x, y: a.y - b.y };
    });
  const before = await inList(firstButton);
  const beforeHeight = await firstButton.evaluate((el) => el.getBoundingClientRect().height);
  await firstButton.click();
  await saved(page);

  const card = page.locator("#acts details.act-group .act.on", { hasText: name }).first();
  await card.waitFor();
  const after = await inList(card);
  assert.ok(
    Math.abs((await card.evaluate((el) => el.getBoundingClientRect().height)) - beforeHeight) < 2,
    "selection keeps the tile height",
  );
  assert.equal(await page.getByRole("heading", { name: "So far", exact: true }).count(), 0);
  assert.ok(
    Math.abs(after.y - before.y) < 2 && Math.abs(after.x - before.x) < 2,
    "a logged activity changes in place instead of moving",
  );
  assert.equal(await page.locator("#onboarding li.done").count(), 2, "both first steps are ticked");
  assert.match(
    await page.locator("#onboarding-title").textContent(),
    /set for today/,
    "the finished checklist stays up for now",
  );
  assert.equal((await card.locator('.count [aria-hidden="true"]').textContent()).trim(), "×1");
  // A bare <b> cannot carry a name, so the count is spoken from text, not an aria-label.
  assert.equal((await card.locator(".count .sr-only").textContent()).trim(), "1 time logged");
  assert.equal(
    await page.locator("#acts details.act-group button.act", { hasText: name }).count(),
    0,
    "the plain button became the logged card",
  );
  // The keyboard's place follows the tile: it lands on the card's "+", and Ctrl+Z takes the log back while the
  // toast with Undo is on screen.
  assert.equal(
    await card.locator('[data-step="1"]').evaluate((el) => el === document.activeElement),
    true,
    "focus follows the tile to its + button",
  );
  await page.keyboard.press("Control+z");
  await page.locator("#entries li").first().waitFor({ state: "detached" });
  assert.equal(await page.locator("#acts .act.on").count(), 0, "Ctrl+Z took the activity back");
  // Log it again from the keyboard: Enter on the tile, focus lands on the card's +.
  const again = page.locator("#acts details.act-group[open] button.act", { hasText: name }).first();
  await again.focus();
  await page.keyboard.press("Enter");
  await saved(page);
  await card.waitFor();
  assert.equal(
    await card.locator('[data-step="1"]').evaluate((el) => el === document.activeElement),
    true,
    "Enter on a tile leaves focus on the logged card, not the page",
  );
  const green = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--green").trim(),
  );
  const border = await card.evaluate((el) => getComputedStyle(el).borderTopColor);
  assert.ok(green && border !== "rgba(0, 0, 0, 0)", "the card has a visible green border");
  assert.equal(
    await card.locator('[data-step="1"]').getAttribute("aria-label"),
    `Add one more ${name}`,
  );
  assert.equal(
    await card.locator('[data-step="-1"]').getAttribute("aria-label"),
    `Remove one ${name}`,
  );

  // + logs another, - takes one off (with Undo), and the entries list agrees at every step.
  const entries = () => page.locator("#entries li").count();
  assert.equal(await entries(), 1);
  await card.locator('[data-step="1"]').click();
  await saved(page);
  assert.equal((await card.locator('.count [aria-hidden="true"]').textContent()).trim(), "×2");
  assert.equal(await entries(), 2);
  await card.locator('[data-step="-1"]').click();
  await saved(page);
  assert.equal((await card.locator('.count [aria-hidden="true"]').textContent()).trim(), "×1");
  assert.equal(await entries(), 1);
  await page.locator("#toastbar button", { hasText: "Undo removal" }).click();
  await saved(page);
  assert.equal(
    (await card.locator('.count [aria-hidden="true"]').textContent()).trim(),
    "×2",
    "Undo puts the removed one back",
  );

  // Closing every group hides everything, logged or not; reopening shows the card where it was.
  while (await page.locator("#acts details.act-group[open] summary").count())
    await page.locator("#acts details.act-group[open] summary").first().click();
  assert.deepEqual((await groups(page)).filter(Boolean), []);
  assert.equal(await card.isVisible(), false, "a logged activity lives in its group");
  await page.locator("#acts details.act-group summary").first().click();
  assert.ok(await card.isVisible());

  // A group the person opened stays open after tapping inside it.
  await page.locator("#acts details.act-group summary").nth(1).click();
  await page.locator("#acts details.act-group[open] button.act").first().click();
  await saved(page);
  assert.equal(
    (await groups(page)).filter(Boolean).length,
    2,
    "the opened groups stay open after tapping",
  );

  // Taking the last one off returns the plain button.
  await card.locator('[data-step="-1"]').click();
  await card.locator('[data-step="-1"]').click();
  await saved(page);
  assert.equal(await page.locator("#acts .act.on", { hasText: name }).count(), 0);
  assert.equal(
    await page.locator("#acts button.act", { hasText: name }).count(),
    1,
    "the plain button is back",
  );

  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    false,
    "no horizontal overflow at phone width",
  );

  // The new visual must preserve the ledger's full value: a bounded ring
  // must never hide overspending, recovery above the allowance, or a zero allowance.
  for (const sample of [
    { status: "green", penalty: 0, costs: [4], left: 6, fill: 60, level: "ready" },
    { status: "green", penalty: 0, costs: [7, 7], left: -4, fill: 0, level: "over" },
    { status: "green", penalty: 0, costs: [-3], left: 13, fill: 100, level: "ready" },
    { status: "red", penalty: 10, costs: [], left: 0, fill: 0, level: "empty" },
  ]) {
    // Unload the app before fixture writes: reload-time normalization may otherwise
    // save a newer revision between GET and PUT. The server must keep refusing stale writes.
    await page.goto(base + "/api/me");
    const result = await page.evaluate(async (sample) => {
      const now = new Date(),
        date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const id = "d-" + date,
        docs = await (await fetch("/api/docs")).json();
      const body = {
        date,
        budget: 10,
        sleepPenalty: 3,
        status: sample.status,
        statusPenalty: sample.penalty,
        entries: sample.costs.map((c, i) => ({
          id: "visual-" + i,
          a: "Visual check " + i,
          c,
          t: "10:00",
        })),
      };
      const response = await fetch("/api/docs/" + id, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "jiggered",
          "If-Match": `"${docs[id].rev}"`,
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.text() };
    }, sample);
    assert.equal(result.status, 200, `sample accepted by the real document API: ${result.body}`);
    await page.goto(base + "/");
    await saved(page);
    assert.equal(
      Number((await page.locator("#left").textContent()).trim().split(/\s/)[0]),
      sample.left,
      "readout preserves the full balance",
    );
    assert.equal(
      Number(
        (await page.locator("#energy-progress").getAttribute("stroke-dasharray")).split(" ")[0],
      ),
      sample.fill,
      "ring reflects the allowance",
    );
    assert.equal(await page.locator("#energy-visual").getAttribute("data-level"), sample.level);
  }
  // Energy pills use individual entry IDs, even when activity names repeat.
  const logCustom = async (name, cost, time) => {
    await page.locator("#other-activity").click();
    await page.locator("#entry-name").fill(name);
    await page.locator("#entry-cost").fill(String(cost));
    await page.locator("#entry-time").fill(time);
    await page.locator('#entry-form button[type="submit"]').click();
    await saved(page);
  };
  assert.equal(
    await page.locator("#energy-activities").isVisible(),
    false,
    "empty days have no pill controls",
  );
  await logCustom("Rest & recover <quietly>", -3, "09:00");
  await logCustom("Rest & recover <quietly>", 0, "12:00");
  const pills = page.locator("#energy-activity-pills li");
  assert.equal(await pills.count(), 2);
  assert.match(await pills.first().textContent(), /Rest & recover <quietly>.*09:00.*\+3/);
  assert.equal(
    await pills.first().locator(".energy-activity-name").textContent(),
    "Rest & recover <quietly>",
    "names are escaped",
  );
  const firstId = await pills.first().locator('[data-action="edit"]').getAttribute("data-entry");
  const secondId = await pills.nth(1).locator('[data-action="edit"]').getAttribute("data-entry");
  assert.notEqual(firstId, secondId);
  await pills.first().locator('[data-action="edit"]').focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await page.locator("#entry-time").inputValue(),
    "09:00",
    "keyboard edit opens the correct duplicate",
  );
  await page.locator("#entry-name").fill("A gentle recovery break");
  // The form says what the number will look like everywhere else: a cost of 2 shows as −2, a recovery of 2 as +2.
  await page.locator("#entry-cost").fill("2");
  assert.match(await page.locator("#entry-effect").textContent(), /Uses 2 points\. Shown as −2\./);
  await page.locator("#entry-cost").fill("-1");
  assert.match(
    await page.locator("#entry-effect").textContent(),
    /Gives back 1 point\. Shown as \+1\./,
  );
  await page.locator("#entry-cost").fill("0");
  assert.match(await page.locator("#entry-effect").textContent(), /Only records the activity/);
  await page.locator("#entry-cost").fill("-2");
  assert.match(await page.locator("#entry-effect").textContent(), /Shown as \+2\./);
  await page.locator('#entry-form button[type="submit"]').click();
  await saved(page);
  assert.match(await pills.first().textContent(), /A gentle recovery break/);
  assert.match(await pills.first().textContent(), /\+2/, "corrected costs update the pill");
  assert.match(await pills.nth(1).textContent(), /Rest & recover <quietly>/);
  await pills.first().locator('[data-action="remove"]').click();
  await saved(page);
  assert.equal(await pills.count(), 1);
  assert.equal(
    await pills.first().locator('[data-action="edit"]').getAttribute("data-entry"),
    secondId,
    "removal preserves the other duplicate",
  );
  assert.equal(
    await pills
      .first()
      .locator('[data-action="edit"]')
      .evaluate((el) => el === document.activeElement),
    true,
    "focus stays on a remaining pill",
  );
  await page.locator("#toastbar button", { hasText: "Undo removal" }).click();
  await saved(page);
  assert.equal(await pills.count(), 2);
  assert.equal(
    await pills.first().locator('[data-action="edit"]').getAttribute("data-entry"),
    firstId,
    "Undo restores entry identity and order",
  );
  await page.locator("#day-prev").click();
  assert.equal(await pills.count(), 0, "pills follow the selected day");
  await logCustom("Yesterday’s quiet walk", 2, "15:00");
  assert.match(await pills.first().textContent(), /Yesterday’s quiet walk/);
  await page.locator("#day-back").click();
  assert.equal(await pills.count(), 2, "returning to today restores its own pills");
  await logCustom("A long activity name that should stay within the energy card", 1, "13:45");
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: width === 390 ? "dark" : "light" });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      false,
      `pills fit at ${width}px`,
    );
    assert.ok(
      await pills
        .last()
        .evaluate(
          (el) =>
            el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1,
        ),
      "long names fit their card",
    );
    if (process.env.JIGGERED_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.JIGGERED_SCREENSHOT_DIR, { recursive: true });
      await page.locator(".energy-panel").screenshot({
        path: path.join(process.env.JIGGERED_SCREENSHOT_DIR, `energy-pills-${width}.png`),
      });
    }
  }
  await page.reload();
  await saved(page);
  assert.equal(await pills.count(), 3, "pills survive reload and sync");
  // An episode that is still going can be ended with one tap, and the length is worked out from when it started.
  const ongoing = await page.evaluate(async () => {
    const started = new Date(Date.now() - 2 * 3600_000);
    const p = (n) => String(n).padStart(2, "0");
    const when = `${started.getFullYear()}-${p(started.getMonth() + 1)}-${p(started.getDate())}T${p(started.getHours())}:${p(started.getMinutes())}`;
    const r = await fetch("/api/docs/e-1700000000001", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "jiggered",
        "If-None-Match": "*",
      },
      body: JSON.stringify({
        when,
        symptoms: ["Headache"],
        onset: "Sudden",
        duration: "Still going",
        before: [],
        notes: "",
      }),
    });
    return r.status;
  });
  assert.equal(ongoing, 200, "the ongoing episode was accepted");
  await page.reload();
  await saved(page);
  const banner = page.locator("#today-ongoing");
  await banner.waitFor();
  await banner.locator("[data-end-episode-now]").click();
  for (let i = 0, ended = false; !ended; i++) {
    assert.ok(i < 100, "the ended episode reaches the server");
    ended = await page.evaluate(async () => {
      const r = await fetch("/api/docs", { credentials: "same-origin" });
      const doc = (await r.json())["e-1700000000001"]?.body;
      return doc?.duration === "1–4 hours" && !!doc?.endedAt;
    });
    if (!ended) await page.waitForTimeout(100);
  }
  await banner.waitFor({ state: "hidden" }); // the banner goes once the episode has ended
  await page.locator("#t-history").click();
  assert.equal(await page.locator("#view-heading").textContent(), "History");
  await page.reload();
  await saved(page);
  assert.equal(
    await page.locator("#view-heading").textContent(),
    "History",
    "view heading survives a direct reload",
  );
  // Fourteen recent past days, half with Poor sleep, so the Dashboard's sleep finding has enough days to show.
  await page.goto(base + "/api/me");
  const sleepSeed = await page.evaluate(async () => {
    const statuses = [];
    for (let i = 0; i < 14; i++) {
      const when = new Date();
      when.setDate(when.getDate() - 20 - i); // clear of the days the steps above touched
      const date = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
      const poor = i % 2 === 0;
      const r = await fetch("/api/docs/d-" + date, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "jiggered",
          "If-None-Match": "*",
        },
        body: JSON.stringify({
          date,
          poorSleep: poor,
          status: poor ? (i % 4 === 0 ? "red" : "amber") : "green",
          entries: [],
        }),
      });
      statuses.push(r.status);
    }
    return statuses;
  });
  assert.deepEqual(sleepSeed, Array(14).fill(200), "recent sleep days seeded");
  await page.goto(base + "/");
  await saved(page);
  // The Dashboard: three answers, the 12-week grid with its filters, and steps into the tabs that do the work.
  await page.locator("#t-dashboard").click();
  assert.equal(await page.locator("#view-heading").textContent(), "Where things stand.");
  assert.equal(await page.locator("#dash-answers [data-card]").count(), 2);
  const gridDays = await page.evaluate(() => {
    const now = new Date();
    return 7 * 11 + ((now.getDay() + 6) % 7) + 1; // 11 whole weeks, then this week up to today
  });
  assert.equal(await page.locator("#dash-weeks .dash-day").count(), gridDays);
  assert.equal(await page.locator("#dash-weeks .dash-day.is-today").count(), 1);
  await page.locator('[data-lens="all"]').click();
  assert.equal(await page.locator('[data-lens="all"]').getAttribute("aria-checked"), "true");
  assert.match(
    await page.locator("#dash-finding").textContent(),
    /Not enough days yet|checked-in days/,
  );
  // Useful / Not for me on a finding: the redraw keeps the keyboard where the person was.
  await page.locator('[data-lens="sleep"]').click();
  assert.match(
    await page.locator("#dash-finding").textContent(),
    /days with Poor sleep were Amber or Red/,
  );
  const useful = page.locator('#dash-finding [data-feedback="useful"]');
  await useful.click();
  assert.equal(await useful.getAttribute("aria-pressed"), "true");
  assert.ok(
    await useful.evaluate((b) => b === document.activeElement),
    "focus stays on Useful after the redraw",
  );
  await page.locator('#dash-finding [data-feedback="hidden"]').click();
  await page.locator("#toastbar").filter({ hasText: "Hidden from your Dashboard" }).waitFor();
  assert.ok(
    await page.evaluate(() => {
      const a = document.activeElement;
      return !!a && (a.matches("[data-lens]") || a.id === "dash-activity");
    }),
    "focus moves to the filter now showing",
  );
  assert.equal(
    await page.locator('[data-lens="sleep"]').getAttribute("aria-checked"),
    "false",
    "a hidden finding is not the one shown",
  );
  await page.locator("#dash-weeks .dash-day.is-today").click();
  assert.match(await page.locator("#dash-daynote").textContent(), /Open this day/);
  await page.locator('[data-dash-open="today"]').click();
  await page.locator("[data-dash-back]").waitFor();
  assert.ok(await page.locator("[data-dash-back]").evaluate((b) => b === document.activeElement));
  assert.equal(await page.locator(".dash-record").isVisible(), false, "the detail stands alone");
  await page.keyboard.press("Escape");
  await page.locator('[data-dash-open="today"]').waitFor();
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "the Dashboard fits the phone",
  );
  await page.locator('[data-card="today"] [data-dash-go]').click();
  assert.ok(["today", "plan"].includes(await page.evaluate(() => document.body.dataset.view)));
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await page
      .locator("#energy-progress")
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    "0s",
  );
  // Already over today's Allowance with no Plan: the Dashboard says so rather than blaming a Plan that needs nothing.
  await page.goto(base + "/api/me");
  const overSeed = await page.evaluate(async () => {
    const now = new Date();
    const id = `d-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const cur = (await (await fetch("/api/docs")).json())[id];
    const r = await fetch("/api/docs/" + id, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "jiggered",
        "If-Match": `"${cur.rev}"`,
      },
      body: JSON.stringify({
        ...cur.body,
        entries: [
          { id: "over-1", a: "Long walk", c: 10 },
          { id: "over-2", a: "Long drive", c: 10 },
        ],
      }),
    });
    return r.status;
  });
  assert.equal(overSeed, 200, "today seeded over its Allowance");
  await page.goto(base + "/");
  await saved(page);
  await page.locator("#t-dashboard").click();
  const todayCard = page.locator('[data-card="today"]');
  assert.match(await todayCard.locator(".dash-answer").textContent(), /over today's Allowance/);
  assert.doesNotMatch(await todayCard.textContent(), /Shortfall in today's Plan|Plan still needs/);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Today: checklist, check-in/Undo, groups, activity controls, energy ring, per-entry pills/edit/remove/Undo, duplicate names, past days, mobile/dark layouts, view headings, the Dashboard and reduced motion",
  );
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
