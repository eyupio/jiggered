# Contributing

Jiggered is a Go HTTP server with SQLite and an embedded, plain JavaScript
frontend. There is no frontend build step. Start with a small change in the
existing module responsible for the behavior.

## Tools and setup

Install Go **1.27.4** (the version in `go.mod`), Node **22.13+ or 24+**, npm,
and a C compiler for Go's race detector. Production builds use pure Go and do
not need a C compiler. Docker is optional; Compose must support the optional
`env_file` syntax (2.24+).

```sh
git clone https://github.com/eyupio/jiggered.git
cd jiggered
npm ci --prefix test
npm --prefix test run browser:install
```

On Linux, Playwright may also need system libraries. Install them with
`test/node_modules/.bin/playwright install --with-deps chromium`.
The locked npm packages are development tools; they are neither served to users
nor installed in the production container. Commit `test/package-lock.json`
when changing `test/package.json`. Dependabot checks both Go and npm dependencies.

## Run locally

Start the server in terminal 1:

```sh
mkdir -p .local
APP_DB=./.local/jiggered.db APP_SECURE_COOKIE=false go run .
```

In terminal 2, use the **same database path** to create an administrator:

```sh
APP_DB=./.local/jiggered.db go run . user add developer --admin
```

Open <http://localhost:8080/login>, sign in with the printed temporary password,
and choose a new password. The server starts without accounts; creating the
first account is a separate step. No `.env` file is required for `go run`.
`APP_SECURE_COOKIE=false` seeds a new database for local HTTP. For an existing
local database, use `APP_DB=./.local/jiggered.db go run . settings set secure_cookie false`.
Use secure cookies behind HTTPS for deployment; see [README.md](README.md).

`go run . help` lists CLI commands. Configuration and accounts live in the
database; changing seed environment variables does not override saved settings.
Use a disposable database for development and keep real health data and backup
archives outside the checkout.

## Propose a symptom shortcut

Open a feature request with the task it should make easier, sample button and
saved wording, and one fictional Episode. Use words a person could say about
what they noticed. Keep the group optional and composable with existing groups
and pinned phrases. It should be possible to record a change from usual without
guessing an onset, and disabling the group should leave old Episodes readable.

For example, propose **Add trouble gripping** with the saved phrase
**Grip felt weaker than usual**. In the fictional example, Noor notices the
change on Monday, captures it on Tuesday and records the end on Thursday. The
appointment summary for Monday through Thursday should show one Episode, three
dates with a recorded Episode time, and one date without a symptom observation.
It should show Noor's phrase after the shortcut is disabled and after an Account
export and restore. Any private note stays omitted unless Noor selects it.

Point to the wording and expected summary in the PR. Reuse the
[fictional week](web/fictional-week.json) and add a focused assertion to
[test/browser-fictional-week.cjs](test/browser-fictional-week.cjs) if the proposal
changes capture, export, restore, or the appointment summary. Keep real logs
and personal examples out of issues, PRs and test data.

## Find the right file

| Area                                                | Files                                                                                                                                                |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup, routes, static assets and security headers | `main.go`                                                                                                                                            |
| Database opening and append-only schema migrations  | `db.go`                                                                                                                                              |
| Login, accounts, sessions and administrator actions | `auth.go`, `users.go`, `account.go`, `admin.go`                                                                                                      |
| Enrollment, recovery and two-factor authentication  | `security_accounts.go`, `totp.go`, `internal/qr/`                                                                                                    |
| Personal documents, validation and restores         | `docs.go`, `validate.go`, `restore.go`                                                                                                               |
| Instance settings and shared defaults               | `settings.go`, `defaults.go`                                                                                                                         |
| CLI and local backup archives                       | `cli.go`, `backup.go`, `backup_archive.go`                                                                                                           |
| Remote backups and email                            | `remote_services.go`, `remote_s3.go`, `notifications.go`, `branded_email.go`                                                                         |
| Queued account email and local usage measurement    | `account_mail.go`, `usage.go`                                                                                                                        |
| Frontend boot and tab selection                     | `web/app.js`                                                                                                                                         |
| Data rules, queued operations and device storage    | `web/model.js`, `web/sync.js`, `web/device.js`                                                                                                       |
| Today, Episode, History, Account and Admin views    | `web/today.js`, `web/episodes.js`, `web/history.js`, `web/account.js`, `web/admin.js`                                                                |
| Plan, calendar and planner views                    | `web/planner.js`, `web/planner-model.js`, `web/calendar.js`, `web/calendar-model.js`                                                                 |
| History charts and matrix                           | `web/history-charts.js`, `web/history-matrix.js`, `web/history-model.js`                                                                             |
| Tools tab and Fretboard                             | `web/tools.js`, `web/fretboard.js`, `web/fretboard-model.js`                                                                                         |
| Public pages, navigation and sitemap                | `public.go`, `web/public/`, `web/public.css`                                                                                                         |
| Shared product defaults                             | `defaults.go`, `web/defaults.json`                                                                                                                   |
| Shared editors, picking, help and escaped HTML      | `web/editor.js`, `web/picker.js`, `web/help.js`, `web/tooltips.js`, `web/util.js`                                                                    |
| Shared styling and public page styling              | `web/tokens.css`, `web/style.css`, `web/presence.css`, `web/public-base.css`, `web/public.css`                                                       |
| App styling, in the order `index.html` loads it     | `web/dashboard.css` (shell, Today), `web/history.css`, `web/admin.css`, `web/energy.css`, `web/planner.css` (timeline and calendar), `web/tools.css` |
| Server, frontend logic and browser tests            | `*_test.go`, `test/*.test.mjs`, `test/browser*.cjs`                                                                                                  |
| Browser lifecycle and suite runner                  | `test/support/`                                                                                                                                      |
| Image, local container deployment and CI            | `Dockerfile`, `compose.yaml`, `.github/workflows/image.yml`                                                                                          |

Name a test file after the code it covers (`docs.go` is tested in `docs_test.go`) and add to that file; do not
name files after a review, a bug or a change.
Keep Go files in the current application package unless a reusable boundary
justifies a package (as the QR encoder does). Put view-specific frontend code
beside its existing view. Do not add a second implementation of shared rules.

## Make and check a change

For a first change, correct a help sentence in `web/help.js`, format it, and
check the relevant view in a local browser. Use this same sequence for code:

```sh
gofmt -w path/to/changed.go        # for Go changes
npm --prefix test run format      # frontend, tooling and current contributor docs
npm --prefix test run check       # formatter, ESLint, Stylelint, frontend logic tests
go vet ./...
staticcheck ./...                 # bug checks only, see staticcheck.conf
CGO_ENABLED=0 go build ./...
go test -race ./...
npm --prefix test run browser
```

Do not install staticcheck with a plain `go install`: the pinned v0.8.1 release
cannot read Go 1.27 export data. Build the same release against a supported
`x/tools` with the shared script, then put it on `PATH`:

```sh
.github/scripts/build-staticcheck.sh "$HOME/go/bin/staticcheck"
export PATH="$HOME/go/bin:$PATH"
```

CI runs the same script before `staticcheck ./...`; drop the override once a
staticcheck release carries it.

Stylelint (`stylelint.config.mjs`) requires spacing values that have a token to use it in the app stylesheets that
have been tokenised; `web/presence.css` and the public pages keep their own responsive scale for now.

`make check` runs the Go and frontend checks above; `make browser` runs the browser scenarios.
`.node-version` names the Node major CI uses.

The initial Go build can take several minutes while compiling SQLite. Browser
tests use disposable databases and local credentials; no S3 or external SMTP
account is needed. CI runs these checks on pull requests before building the image.
Do not commit build output, browser artifacts or database files.
`test/go.mod` is deliberate: it keeps `go ./...` out of the Go files that npm packages
in `test/node_modules` ship. Do not remove it.

The browser runner compiles once, then runs all shared scenarios:

| Script                                  | Coverage                                                                                                                                                                                                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/browser-demo.cjs`                 | Signed-out demo entry points, planning, summary, reset, responsive layout and account-queue isolation                                                                                                                                                                |
| `test/browser-view-state.cjs`           | Calm History, shared exports, refresh restoration, photos and regions (in-memory API fixture)                                                                                                                                                                        |
| `test/browser-energy-theme.cjs`         | Energy language, previews, saving, cross-device and responsive themes (in-memory API fixture)                                                                                                                                                                        |
| `test/browser-product-improvements.cjs` | Mobile alignment, profile row gaps, validation, reusable activity, selected-day return, private sharing and empty exports                                                                                                                                            |
| `test/browser-planner.cjs`              | Seven-day planning, repeat activities, actual cost correction, History comparisons, refresh and mobile overflow                                                                                                                                                      |
| `test/browser-calendar.cjs`             | Plan and Today timelines with a real mouse, keyboard and touch (move, resize with the points following the length, palette, tap-to-place, click-to-add, remove with a confirmation, Undo, one-day phone view, the maximised view with its focus and form round-trip) |
| `test/browser-today.cjs`                | Activity picker, logging, adjustments, Undo and the Dashboard                                                                                                                                                                                                        |
| `test/browser-tools.cjs`                | Tools launcher and Fretboard: double-click to add, real-mouse drag, right-click menu, today's three, keyboard, marquee, reload and phone layout                                                                                                                      |
| `test/browser-history.cjs`              | Large-account History, search, filters, the calendar filling its card (list, calendar, heatmap), arrow keys and the mobile calendar, findings, feedback and saved reports                                                                                            |
| `test/browser-mobile.cjs`               | Phone-width Account editors and History navigation                                                                                                                                                                                                                   |
| `test/browser-security.cjs`             | Password confirmation, revocation and reader-tab cleanup                                                                                                                                                                                                             |
| `test/browser-accounts.cjs`             | Local SMTP relay, registration, recovery, 2FA (including disable and regenerating codes), recovery-email change and mobile layout                                                                                                                                    |
| `test/browser-admin.cjs`                | Admin navigation, layout and encrypted manual backups                                                                                                                                                                                                                |
| `test/browser.cjs`                      | Full desktop/touch walkthrough, offline sync and held changes                                                                                                                                                                                                        |

The public pages have a separate browser check for JavaScript-disabled rendering,
metadata, links, signup availability and mobile layouts. CI reuses the same fixture
binary for it:

```sh
node test/browser-public.cjs
```

Run one scenario with `node test/browser-today.cjs`; it compiles its own temporary
binary. Both entry points share readiness checks, diagnostics and cleanup. The energy-theme
and view-state scenarios use in-memory API fixtures and share browser cleanup without starting
a server.

Scenarios must pass at any hour of the day. Some behaviour depends on the time (an activity dropped onto a later
time today is planned, not logged), so a scenario that places things at fixed times pins the page clock with
`context.clock.install({ time })`, as `test/browser-calendar.cjs` does, instead of relying on the wall clock.

They must also pass on a busy machine. The app finishes starting after the page's load event (its scripts are
modules, and it reads device storage first), so after `page.reload()` wait until `body` has lost `app-loading`
before clicking or reading, as `reload()` in `test/browser.cjs` does. A click straight after a reload can otherwise
land before the tabs are wired, or read a form before the app has restored it.

Optional environment variables:

- `GO_BINARY`: Go executable to use for the fixture build.
- `JIGGERED_TEST_BINARY`: existing binary, absolute or relative to the repository.
- `JIGGERED_BROWSER_PATH`: a preinstalled Chromium executable.
- `JIGGERED_BROWSER_ARGS`: JSON array of Chromium launch arguments.
- `JIGGERED_TEST_PORT`: fixed port; otherwise the harness chooses a free local port.
  Existing scenario-specific port overrides remain supported.
- `JIGGERED_SCREENSHOT_DIR`: optional review screenshots.
- `JIGGERED_ARTIFACT_DIR`: server logs and screenshots on scenario failure.
  CI uploads these diagnostics when a scenario fails. They use synthetic data.

## Rules worth knowing before editing

- Append schema changes to `migrations` in `db.go`; never rewrite a shipped
  migration or create tables during server initialization. Test an upgrade,
  not only a fresh database.
- SQLite uses one connection. Release rows or commit/rollback a transaction
  before querying through `s.db` on the same goroutine. Audit after commit.
- Document/session access uses the authenticated person, never a supplied user
  ID. Admin mutations must revalidate the actor and password. Admin APIs expose
  metadata; whole-database backups are the documented exception. Preserve the
  privacy explanation in the README.
- Add new page scripts/styles to `versionedFiles` in `main.go` and app assets to
  `SHELL` in `web/sw.js`. Only assets needed before login belong in
  `publicAssets`; use the existing asset tests to check these lists. Never cache
  API responses in the service worker.
- Use the escaping `html` tag for user text. Keep strict CSP and same-origin
  writes. The sync engine queues operations and replays conflicts; preserve
  the distinction between a saved device copy and server acknowledgement.
- Report database failures with operation context; do not log credentials,
  document bodies or SQL arguments. A failed history write must not retry an
  already completed remote backup.

## Review and project policy

Make each PR explain the concrete behavior changed and the checks run. Keep
formatting-only changes separate from behavior changes when practical. Match
the existing short, imperative commit messages; no special branch naming is
required. Contributions are licensed under the project's [MIT License](LICENSE).
Third-party font notices remain in `web/fonts/LICENSE.txt`. Report security
issues privately using [SECURITY.md](SECURITY.md), rather than a public issue.
Tagged releases and the image tag policy are documented in the README.
[Historical audits](docs/audits/README.md) are not the current product specification.
