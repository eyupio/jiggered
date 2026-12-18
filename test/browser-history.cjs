// Real-browser check of History: search on a large account (typing a word updates the view once, after a short pause,
// says so while it waits, and ends with the right results; the other filters react at once) and a read-only tab refusing a delete.
// Needs Playwright (see the README); run with `node test/browser-history.cjs`. It builds a temporary binary and database.
const assert = require("node:assert/strict");
const { runBrowser } = require("./support/browser.cjs");
const DAYS = 600; // every day has a check-in; even-numbered days also log "Walk"
const EPISODES = 900;

runBrowser({ name: "history", portEnv: "JIGGERED_HISTORY_PORT" }, async (harness) => {
  const browser = await harness.launchBrowser();
  const { base } = harness;
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(base + "/login");
  await page.locator("#username").fill("tester");
  await page.locator("#password").fill("local-preview-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator("#t-history").waitFor();

  // Seed through the real API, then reload so the page loads the whole account as a snapshot.
  const seeded = await page.evaluate(
    async ([days, episodes]) => {
      const headers = {
        "Content-Type": "application/json",
        "X-Requested-With": "jiggered",
        "If-None-Match": "*",
      };
      const jobs = [];
      for (let i = 0; i < days; i++) {
        const date = new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10);
        jobs.push([
          "d-" + date,
          {
            date,
            status: ["green", "amber", "red"][i % 3],
            poorSleep: i % 4 === 0,
            entries:
              i % 2 === 0
                ? [
                    { id: "w" + i, a: "Walk", c: -2, t: "09:00" },
                    { id: "k" + i, a: "Work", c: 3, t: "11:00" },
                  ]
                : [{ id: "k" + i, a: "Work", c: 3, t: "11:00" }],
          },
        ]);
      }
      for (let i = 0; i < episodes; i++) {
        const date = new Date(Date.UTC(2024, 0, 1) + (i % days) * 86400000)
          .toISOString()
          .slice(0, 10);
        jobs.push([
          "e-" + (1700000000000 + i * 1000),
          {
            when: date + "T09:00",
            symptoms: ["Headache"],
            before: ["Poor sleep"],
            notes: "n".repeat(1500),
          },
        ]);
      }
      const assertSeed = (status, id) => {
        if (status !== 200) throw new Error(`Seed ${id} failed: HTTP ${status}`);
      };
      let ok = 0;
      for (let i = 0; i < jobs.length; i += 25) {
        const results = await Promise.all(
          jobs.slice(i, i + 25).map(async ([id, body]) => {
            const response = await fetch("/api/docs/" + id, {
              method: "PUT",
              headers,
              body: JSON.stringify(body),
            });
            await response.arrayBuffer();
            assertSeed(response.status, id);
            return response.status;
          }),
        );
        ok += results.filter((status) => status === 200).length;
      }
      return ok;
    },
    [DAYS, EPISODES],
  );
  assert.equal(seeded, DAYS + EPISODES, "every seeded document was accepted");
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#sync")?.dataset.state === "saved");

  await page.locator("#t-history").click();
  await page.setViewportSize({ width: 390, height: 900 });
  for (const range of [7, 30, 90, 180, 365]) {
    await page.locator("#history-range").selectOption(String(range));
    for (const mode of ["checkin", "used", "points", "sleep", "episodes"]) {
      await page.locator("[data-matrix-mode]").selectOption(mode);
      assert.equal(
        await page.locator("[data-matrix-grid] button").count(),
        Math.min(range, 35),
        "a phone shows five weeks of the chosen range at a time, so every day stays tappable",
      );
      const sizes = await page.locator(".matrix-calendar").evaluate((el) => ({
        width: el.getBoundingClientRect().width,
        parent: el.closest(".matrix-overview").getBoundingClientRect().width,
        slots: el.querySelector("[data-matrix-grid]").children.length,
      }));
      assert.ok(sizes.width <= sizes.parent + 1, "calendar stays within its panel");
      assert.equal(sizes.slots % 7, 0, "both partial weeks have complete rows");
    }
  }
  await page.setViewportSize({ width: 1100, height: 900 });
  // On a desktop the days fill their card, whatever the period, rather than a small grid in a wide panel; the card
  // sits level with the selected day beside it; and a closed section is only its heading.
  for (const [range, layout] of [
    [7, "list"],
    [30, "calendar"],
    [90, "heatmap"],
    [180, "heatmap"],
    [365, "heatmap"],
  ]) {
    await page.locator("#history-range").selectOption(String(range));
    const fit = await page.evaluate(() => {
      const card = document.querySelector(".matrix-overview").getBoundingClientRect(),
        reading = document.querySelector(".matrix-reading").getBoundingClientRect(),
        grid = document.querySelector("[data-matrix-grid]").getBoundingClientRect();
      return {
        layout: document.querySelector("[data-matrix-calendar]").dataset.layout,
        share: grid.width / card.width,
        height: Math.abs(card.height - reading.height),
        top: Math.abs(card.top - reading.top),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.equal(fit.layout, layout, `${range} days are laid out as a ${layout}`);
    assert.ok(fit.share > 0.8, `${range} days fill their card (${Math.round(fit.share * 100)}%)`);
    assert.ok(
      fit.height <= 1 && fit.top <= 1,
      `the calendar and the day are level at ${range} days`,
    );
    assert.ok(fit.overflow <= 0, `no sideways scrolling at ${range} days`);
  }
  assert.ok(
    (await page.locator("#history-share").boundingBox()).height < 70,
    "a closed section is only its heading",
  );
  // Arrow keys follow what is on screen: down a list, along a calendar's row, down a heatmap's column.
  for (const [range, keys] of [
    [7, { ArrowDown: 1, ArrowUp: -1 }],
    [30, { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }],
    [90, { ArrowDown: 1, ArrowUp: -1, ArrowRight: 7, ArrowLeft: -7 }],
  ]) {
    await page.locator("#history-range").selectOption(String(range));
    const middle = page.locator(`[data-matrix-grid] [data-cell="${Math.floor(range / 2)}"]`);
    for (const [key, step] of Object.entries(keys)) {
      await middle.click();
      await middle.press(key);
      assert.equal(
        await page.evaluate(() => Number(document.activeElement.dataset.cell)),
        Math.floor(range / 2) + step,
        `${key} moves ${step} in the ${range}-day view`,
      );
    }
  }
  await page.locator("#history-range").selectOption("all");
  await page.locator("#history-explore > summary").click();
  await page.waitForFunction(
    ([d, e]) =>
      new RegExp(`${d} days? and ${e} episodes?`).test(
        document.getElementById("history-count").textContent,
      ),
    [DAYS, EPISODES],
  );

  // Ready-made findings over the whole period, each with a next step that opens the right tab.
  const finding = page.locator('.finding:has([data-finding-go="dashboard:sleep"])');
  assert.match(
    await finding.locator("h4").textContent(),
    /^\d+ of \d+ days with Poor sleep were Amber or Red$/,
  );
  await finding.locator("[data-finding-go]").click();
  assert.equal(await page.evaluate(() => document.body.dataset.view), "dashboard");
  assert.equal(await page.locator('[data-lens="sleep"]').getAttribute("aria-checked"), "true");
  await page.locator("#t-history").click();
  // Not for me sets a finding aside, where it can be brought back; the answer is kept in settings.
  await finding.locator('[data-feedback="hidden"]').click();
  assert.equal(await finding.count(), 0);
  const focused = () =>
    page.evaluate(() => [document.activeElement.id, document.activeElement.dataset.feedback]);
  assert.deepEqual(await focused(), ["findings-title", undefined], "focus stays in the findings");
  await page.locator(".hidden-findings > summary").click();
  await page.locator('.hidden-findings [data-key="sleep"]').click();
  assert.equal(await finding.count(), 1);
  assert.deepEqual(await focused(), ["", "useful"], "focus lands on the finding brought back");
  await finding.locator('[data-feedback="useful"]').click();
  assert.equal(
    await finding.locator('[data-feedback="useful"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.deepEqual(await focused(), ["", "useful"], "focus stays on the answer pressed");
  // A saved report brings back its period and filters.
  await page.locator("#history-filter-panel > summary").click();
  await page.locator("#hist-status").selectOption("amber");
  await page.locator("#report-name").fill("Amber days");
  await page.locator("#report-save button").click();
  await page.locator("#history-filters button[type=reset]").click();
  await page.locator("#history-range").selectOption("7");
  await page.locator("#hist-symptom").selectOption({ index: 1 });
  await page.locator("#report-list [data-report-open]:not([data-prepare])").click();
  assert.equal(
    await page.locator("#hist-symptom").inputValue(),
    "",
    "the report had no symptom filter",
  );
  assert.equal(await page.locator("#history-range").inputValue(), "all");
  assert.equal(await page.locator("#hist-status").inputValue(), "amber");
  await page.locator("[data-report-remove]").click();
  assert.equal(await page.locator("#report-list li").count(), 0);
  await page.locator("#history-filters button[type=reset]").click();
  // An appointment pack: the report keeps what to discuss, and Prepare opens its Summary with the findings.
  await page.locator("#history-share > summary").click();
  await page.locator("#sum-highlights").fill("Mornings after poor sleep");
  await page.locator("#report-name").fill("GP pack");
  await page.locator("#report-save button").click();
  await page.locator("#sum-highlights").fill("");
  await page.locator("#report-list [data-prepare]").click();
  assert.equal(await page.locator("#sum-highlights").inputValue(), "Mornings after poor sleep");
  const preview = await page.locator("#summary-preview").textContent();
  assert.match(preview, /What I want to discuss\s*Mornings after poor sleep/);
  assert.match(preview, /What the record shows.*days with Poor sleep were Amber or Red/s);
  await page.locator("#sum-findings").uncheck();
  assert.doesNotMatch(
    await page.locator("#summary-preview").textContent(),
    /What the record shows/,
  );
  await page.locator("#sum-findings").check();
  await page.locator("#sum-highlights").fill("");
  await page.locator("[data-report-remove]").click();
  assert.equal(await page.locator('[data-chart="combined"] svg').count(), 1);
  assert.match(
    await page.locator(".energy-report").textContent(),
    /1800 points used before recovery.*600 recovered.*1200 net/,
  );
  await page.locator("#chart-combined-select").selectOption("0");
  assert.match(
    await page.locator('[data-chart="combined"] [data-detail]').textContent(),
    /Used points 3/,
  );
  for (const width of [800, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    for (const selector of [
      ".label-row",
      ".history-chart",
      ".chart-legend",
      ".chart-inspector",
      ".chart-data",
    ]) {
      const positions = await page.evaluate(
        (selector) =>
          ["energy", "episodes"].map(
            (kind) =>
              document.querySelector(`[data-chart="${kind}"] ${selector}`).getBoundingClientRect()
                .top,
          ),
        selector,
      );
      assert.ok(Math.abs(positions[0] - positions[1]) < 1, `${selector} aligns at ${width}px`);
    }
  }
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-chart="combined"] .chart-data').evaluate((el) => {
      el.open = true;
    });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `no horizontal overflow at ${width}px`,
    );
    // On a phone the chart is drawn narrower so its labels are not shrunk to a few pixels.
    const axis = await page.evaluate(() => {
      const svg = document.querySelector('[data-chart="energy"] svg.history-chart'),
        label = svg.querySelector("text.chart-axis");
      return {
        viewBox: svg.getAttribute("viewBox"),
        px:
          (svg.getBoundingClientRect().width / svg.viewBox.baseVal.width) *
          parseFloat(getComputedStyle(label).fontSize),
      };
    });
    assert.match(axis.viewBox, /^0 0 320 /, `phone chart uses the narrow drawing at ${width}px`);
    assert.ok(axis.px >= 10, `chart labels render at ${axis.px.toFixed(1)}px at ${width}px`);
    // "Prepare summary" says why it is unavailable, or nothing; the preview is read as cards, not a wide table.
    await page.locator("#history-prepare").click();
    const cards = await page.evaluate(() => {
      const row = document.querySelector("#summary-preview tbody tr");
      return row
        ? {
            display: getComputedStyle(row).display,
            wider:
              document.getElementById("summary-preview").scrollWidth >
              document.getElementById("summary-preview").clientWidth,
            label: getComputedStyle(row.querySelector("td"), "::before").content,
          }
        : null;
    });
    assert.ok(cards, "the preview has rows");
    assert.equal(cards.display, "block", `preview rows are cards at ${width}px`);
    assert.equal(cards.wider, false, `the preview needs no sideways scrolling at ${width}px`);
    assert.match(cards.label, /\w/, "each cell carries its label");
  }
  await page.setViewportSize({ width: 800, height: 900 });
  await page.locator('[data-chart="combined"] .chart-data').evaluate((el) => {
    el.open = false;
  });
  if (process.env.JIGGERED_HISTORY_SCREENSHOT)
    await page
      .locator("#history-graphs")
      .screenshot({ path: process.env.JIGGERED_HISTORY_SCREENSHOT });
  await page.setViewportSize({ width: 1100, height: 900 });

  // One word, typed quickly, is one update: count how many times the charts are rebuilt while it is typed.
  await page.evaluate(() => {
    window.__rebuilds = 0;
    new MutationObserver(() => {
      window.__rebuilds++;
    }).observe(document.getElementById("history-charts"), { childList: true });
  });
  await page.evaluate(() => {
    document.getElementById("history-filter-panel").open = true;
  });
  await page.locator("#hist-query").click();
  await page.keyboard.type("walk", { delay: 40 });
  assert.equal(
    (await page.locator("#history-count").textContent()).trim(),
    "Updating…",
    "it says it is working while it waits for a pause",
  );
  const expectedDays = Math.ceil(DAYS / 2);
  await page.waitForFunction(
    (n) =>
      new RegExp(`^${n} days? and 0 episodes?`).test(
        document.getElementById("history-count").textContent.trim(),
      ),
    expectedDays,
  );
  const rebuilds = await page.evaluate(() => window.__rebuilds);
  assert.ok(
    rebuilds >= 1 && rebuilds <= 2,
    `typing "walk" rebuilt the charts ${rebuilds} times; once (at most twice for the markup swap) is expected, not once per letter`,
  );
  assert.equal((await page.locator("#days li").count()) > 0, true, "matching days are listed");
  assert.match(await page.locator("#days").first().textContent(), /\d/, "the list shows days");

  // Enter does not wait for the pause.
  await page.locator("#hist-query").fill("");
  await page.waitForFunction(
    ([d, e]) =>
      new RegExp(`^${d} days? and ${e} episodes?`).test(
        document.getElementById("history-count").textContent.trim(),
      ),
    [DAYS, EPISODES],
  );
  await page.locator("#hist-query").pressSequentially("headache");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (n) =>
      new RegExp(`^0 days and ${n} episodes?`).test(
        document.getElementById("history-count").textContent.trim(),
      ),
    EPISODES,
  );

  // Other filters react at once, and the search still applies on top of them.
  await page.locator("#hist-query").fill("");
  await page.waitForFunction(
    ([d, e]) =>
      new RegExp(`^${d} days? and ${e} episodes?`).test(
        document.getElementById("history-count").textContent.trim(),
      ),
    [DAYS, EPISODES],
  );
  // Changing the select and reading the count in the same tick: only a synchronous update can have changed it.
  const right = await page.evaluate(() => {
    const select = document.getElementById("hist-status");
    select.value = "red";
    select.dispatchEvent(new Event("input", { bubbles: true }));
    return document.getElementById("history-count").textContent.trim();
  });
  assert.match(
    right,
    new RegExp(`^${Math.floor(DAYS / 3)} days? and`),
    "a select changes the view at once, without the search pause",
  );

  // A second tab is read-only but may still browse History. Deleting an episode there is a write: it must be refused
  // with a reason, not throw and leave the person guessing.
  const reader = await context.newPage();
  const readerErrors = [];
  reader.on("pageerror", (e) => readerErrors.push(e.message));
  await reader.goto(base);
  // The read-only notice appears during start-up, before the tabs are wired: wait for the app to be ready.
  await reader.waitForFunction(() => !document.body.classList.contains("app-loading"));
  await reader.locator("#tab-reload").waitFor();
  await reader.locator("#t-history").click();
  await reader.locator("#history-panel").waitFor();
  await reader.locator("#history-range").selectOption("all");
  await reader.locator("#history-records > summary").click();
  await reader.locator("#eps .del").first().waitFor();
  const before = await reader.locator("#eps .del").count();
  await reader.locator("#eps .del").first().click();
  await reader.locator("#toastbar:not([hidden])").waitFor();
  assert.match(
    await reader.locator("#toastbar").textContent(),
    /active Jiggered tab/,
    "a read-only tab says why an episode can't be deleted",
  );
  assert.equal(await reader.locator("#eps .del").count(), before, "nothing was deleted");
  assert.deepEqual(readerErrors, [], "refusing the delete is not an uncaught error");

  // Help is exempt from the read-only guard too, so "Review first-use setup" must refuse the same way.
  await reader.locator('[data-help=""]').first().click();
  await reader
    .locator("#help-panel [data-help-setup]")
    .evaluate((b) => b.closest("details").setAttribute("open", ""));
  await reader.locator("#help-panel [data-help-setup]").click();
  assert.deepEqual(readerErrors, [], "refusing the setup is not an uncaught error");

  assert.deepEqual(errors, []);
  console.log(
    `PASS: History search on ${DAYS} days and ${EPISODES} episodes: one update per typed word with "Updating…" shown, correct results, Enter and selects immediate`,
  );
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
