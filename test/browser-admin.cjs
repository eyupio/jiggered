const path = require("node:path");
// Real-browser coverage for the administration workspace; no external services.
const assert = require("node:assert/strict");
const { runBrowser } = require("./support/browser.cjs");
const fs = require("node:fs");
runBrowser(
  {
    name: "admin",
    username: "admin",
    password: "preview-password1",
    portEnv: "JIGGERED_ADMIN_PORT",
  },
  async (harness) => {
    const { base } = harness;
    const browser = await harness.launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } }),
      errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "/login");
    await page.locator("#username").fill("admin");
    await page.locator("#password").fill("preview-password1");
    await page.locator("#signin-form [type=submit]").click();
    await page.locator("#t-admin").click();
    await page.locator("#users-msg").filter({ hasText: "Updated" }).waitFor();
    const sections = ["people", "email", "backups", "defaults", "connection", "activity"];
    assert.equal(await page.locator(".admin-section:visible").count(), 1);
    assert.equal(await page.locator("#admin-tab-people").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#svc-host").isVisible(), false);
    // Arrow keys, Home and End move both focus and the selected panel.
    await page.locator("#admin-tab-people").focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(
      await page.locator("#admin-tab-email").evaluate((el) => el === document.activeElement),
      true,
    );
    await page.keyboard.press("End");
    assert.equal(await page.locator("#admin-tab-activity").getAttribute("aria-selected"), "true");
    await page.keyboard.press("Home");
    assert.equal(await page.locator("#admin-tab-people").getAttribute("aria-selected"), "true");
    await page.locator("#new-name").fill("unfinished-member");
    await page.locator("#admin-tab-activity").click();
    await page.locator("#admin-tab-people").click();
    assert.equal(await page.locator("#new-name").inputValue(), "unfinished-member");
    // Service edits and password reuse survive moving between menus.
    await page.locator("#admin-tab-email").click();
    await page.locator("#svc-status").filter({ hasText: "Paused" }).waitFor({ state: "attached" });
    await page.locator("#svc-public_url").fill("https://jiggered.example.com");
    await page.locator("#svc-password").fill("preview-password1");
    await page.locator("#services-form [type=submit]").click();
    await page.locator("#svc-msg").filter({ hasText: "Configuration saved" }).waitFor();
    const authStatus = await page.locator("#svc-auth-status").textContent();
    await page.locator("#svc-host").fill("unfinished.example.com");
    await page.locator("#admin-tab-backups").click();
    assert.equal(await page.locator("#svc-host").isVisible(), false);
    assert.equal(await page.locator("#svc-bucket").isVisible(), true);
    assert.equal(await page.locator("#svc-auth-status").textContent(), authStatus);
    await page.locator("#svc-bucket").fill("unfinished-backups");
    await page.locator("#admin-tab-email").click();
    assert.equal(await page.locator("#svc-host").inputValue(), "unfinished.example.com");
    assert.equal(await page.locator("#svc-bucket").inputValue(), "unfinished-backups");
    // An invalid hidden field is revealed by native form validation.
    await page.locator("#svc-port").fill("0");
    await page.locator("#admin-tab-backups").click();
    await page.locator("#services-form [type=submit]").click();
    assert.equal(await page.locator("#admin-tab-email").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#svc-port").isVisible(), true);
    await page.locator("#svc-port").fill("587");
    await page.locator("#admin-tab-backups").click();
    const interval = await page.locator("#svc-interval_hours").inputValue();
    await page.locator("#svc-interval_hours").fill("0");
    await page.locator("#admin-tab-email").click();
    await page.locator("#svc-port").fill("0");
    await page.locator("#services-form [type=submit]").click();
    assert.equal(
      await page.locator("#admin-tab-backups").getAttribute("aria-selected"),
      "true",
      "first invalid section stays visible when several fields are invalid",
    );
    await page.locator("#svc-interval_hours").fill(interval);
    await page.locator("#admin-tab-email").click();
    await page.locator("#svc-port").fill("587");
    // Validate every section at desktop/tablet/phone widths in both themes.
    const shots = process.env.JIGGERED_SCREENSHOT_DIR;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
      for (const width of [1440, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const section of sections) {
          await page.locator("#admin-tab-" + section).click();
          assert.equal(
            await page.locator(".admin-section:visible").count(),
            1,
            section + " focused panel",
          );
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
            false,
            section + " overflow " + width + " " + theme,
          );
          if (width <= 390) {
            const phoneTabs = await page.evaluate(() => {
              const bar = document.querySelector("#tabs"),
                bounds = bar.getBoundingClientRect(),
                hidden = (el) => getComputedStyle(el).display === "none",
                buttons = [...bar.querySelectorAll("button")].filter((b) => !hidden(b));
              return {
                adminHidden: hidden(document.querySelector("#t-admin")),
                overflow: bar.scrollWidth > bar.clientWidth + 1,
                outside: buttons
                  .filter((b) => {
                    const r = b.getBoundingClientRect();
                    return r.left < bounds.left - 1 || r.right > bounds.right + 1;
                  })
                  .map((b) => b.textContent.trim()),
              };
            });
            assert.equal(phoneTabs.adminHidden, true, `admin tab hidden at ${width}`);
            assert.equal(phoneTabs.overflow, false, `phone tab bar fits at ${width}`);
            assert.deepEqual(phoneTabs.outside, [], `all phone tabs are reachable at ${width}`);
          }
          if (
            shots &&
            ((width === 1440 && theme === "light") || (width === 390 && theme === "dark"))
          )
            await page.screenshot({
              path: path.join(shots, "admin-" + section + "-" + width + "-" + theme + ".png"),
              fullPage: true,
            });
        }
      }
    }
    // Manual backup encryption is independent of the admin confirmation password.
    await page.locator("#admin-tab-backups").click();
    await page.locator("#backup-encrypt").check();
    await page.locator("#backup-pw").fill("preview-password1");
    await page.locator("#backup-encryption-password").fill("archive-password1");
    await page.locator("#backup-encryption-confirm").fill("different-password");
    await page.locator("#backup").click();
    await page.locator("#backup-msg").filter({ hasText: "match it in both fields" }).waitFor();
    await page.locator("#backup-encryption-confirm").fill("archive-password1");
    const downloadReady = page.waitForEvent("download");
    await page.locator("#backup").click();
    const download = await downloadReady;
    assert.match(download.suggestedFilename(), /\.zip\.enc$/);
    const content = fs.readFileSync(await download.path());
    assert.equal(
      content.subarray(0, Buffer.byteLength("jiggered-backup-enc-v1\n")).toString(),
      "jiggered-backup-enc-v1\n",
    );
    await page.locator("#backup-msg").filter({ hasText: "Backup downloaded" }).waitFor();
    assert.equal(await page.locator("#backup-encryption-password").inputValue(), "");
    // Adding a member keeps account management inside its own section.
    await page.locator("#admin-tab-people").click();
    await page.locator("#new-name").fill("newmember");
    await page.locator("#admin-confirm-pw").fill("preview-password1");
    await page.locator("#adduser [type=submit]").click();
    await page.locator("#adduser-msg").filter({ hasText: "Created newmember" }).waitFor();
    // The temporary password is shown once, in a dialog that takes the screen, with Copy ready under the cursor.
    await page.locator("#reveal[open]").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "reveal-copy");
    assert.match(await page.locator("#reveal-pw").textContent(), /Temporary password: \S+/);
    await page.keyboard.press("Escape");
    await page.locator("#reveal").waitFor({ state: "hidden" });
    // The dialog's "close" event (which clears the password) is queued separately from the attribute
    // change that hides it, so give it a tick rather than racing it.
    await page.waitForFunction(() => document.getElementById("reveal-pw").textContent === "");
    const row = page.locator('[data-name="newmember"]');
    assert.equal(await row.locator('[data-act="reset"]').isVisible(), false);
    await row.locator("summary").click();
    assert.equal(await row.locator('[data-act="reset"]').isVisible(), true);
    // A long list is paged: twenty people, then a button for the rest, and a new search starts from twenty again.
    for (let i = 1; i <= 22; i++) {
      const created = await page.context().request.post(base + "/api/admin/users", {
        headers: { "X-Requested-With": "jiggered", "X-Jiggered-Password": "preview-password1" },
        data: { username: `bulk-${String(i).padStart(2, "0")}`, role: "user" },
      });
      assert.equal(created.status(), 201);
    }
    await page.locator("#users-retry").click();
    await page.locator("#people-matches").filter({ hasText: "Showing the first 20" }).waitFor();
    assert.equal(await page.locator("#users > li[data-id]").count(), 20);
    await page.locator("[data-more-people]").click();
    assert.equal(await page.locator("#users > li[data-id]").count(), 24, "admin + newmember + 22");
    assert.equal(await page.locator("[data-more-people]").count(), 0, "nothing left to show");
    await page.locator("#people-search").fill("bulk-1");
    assert.equal(await page.locator("#users > li[data-id]").count(), 10);
    await page.locator("#people-search").fill("");
    assert.equal(
      await page.locator("#users > li[data-id]").count(),
      20,
      "a changed filter starts again",
    );
    // Setup that is unfinished is said at the top of People, with the way to the tab that fixes it.
    await page.locator("#admin-tab-connection").click();
    const secure = await page.locator("#px-cookie").textContent();
    await page.locator("#admin-tab-people").click();
    assert.equal(
      await page.locator("#setup-notes").isVisible(),
      /plain http/.test(secure),
      "the strip is shown exactly when the Connection tab reports plain-http cookies",
    );
    if (await page.locator("#setup-notes").isVisible()) {
      await page.locator("#setup-notes [data-audit-open=connection]").click();
      assert.equal(
        await page.locator("#admin-tab-connection").getAttribute("aria-selected"),
        "true",
      );
      await page.locator("#admin-tab-people").click();
    }
    await page.locator("#brand-home").click();
    assert.equal(await page.locator("#t-dashboard").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#dashboard-panel").isVisible(), true);
    assert.equal(
      await page.locator("#t-admin").isVisible(),
      false,
      "admin tab is in the menu on phones",
    );
    await page.locator("#account-menu summary").click();
    assert.equal(await page.locator("#menu-admin").isVisible(), true);
    await page.locator("#menu-admin").click();
    assert.equal(await page.locator("#admin-panel").isVisible(), true);
    assert.equal(await page.locator("#admin-tab-people").getAttribute("aria-selected"), "true");
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(await page.locator("#t-admin").isVisible(), true, "admin tab returns on desktop");
    await page.locator("#t-dashboard").click();
    await page.locator("#t-admin").click();
    assert.equal(await page.locator("#admin-tab-people").getAttribute("aria-selected"), "true");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: admin sections, keyboard navigation, preserved edits/password cache, validation, account actions and responsive themes.",
    );
  },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
