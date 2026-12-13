# AGENTS.md

Guidance for coding agents in this repository. Claude Code reaches it through the root
`CLAUDE.md`, which only imports this file. The Zoomies AI Context block lives here and nowhere else,
because Claude Code expands the import and would otherwise load it twice; `TestClaudeCodeLoadsOneZoomiesBlock`
fails a reinstall that adds a second copy. `README.md` is the user-facing setup guide; this file is the
index and the rules.

## What this is

Jiggered ("worn out", Yorkshire) is a small self-hosted tracker for daily
energy check-ins and symptom episodes. One Go binary (module
`github.com/eyupio/jiggered`, Go version in `go.mod`) serves a static ES-module frontend and a
JSON API backed by SQLite. Several people can each have an account, with an
admin to manage them; password login. It ships as one container image on GHCR.

## Contributor guide

[CONTRIBUTING.md](CONTRIBUTING.md) owns the local setup, code map, checks and
browser-scenario list. Use `npm ci --prefix test` for the locked development
tools, `npm --prefix test run check` for formatting/lint/logic tests, and
`npm --prefix test run browser` for all the browser scenarios with one fixture build.
`node test/browser-public.cjs` checks public pages with the same prebuilt fixture.
Keep those instructions current when changing the workflow or tooling.

## Domain language

[GLOSSARY.md](GLOSSARY.md) is the canonical vocabulary (Day, Entry, Allowance, Held changes and so on); use
its terms in code, UI copy and docs, and respect its `_Avoid_` lists. Decisions that are hard to reverse live in
[docs/adr/](docs/adr/). Update the glossary when a term is settled, not afterwards.

## Rules for every change

- **Writes need the `X-Requested-With: jiggered` header** (in `guard`), and every
  non-GET request is checked against `Sec-Fetch-Site` (`rejectCrossSite`). Frontend
  calls go through `api()` in `web/util.js` or `web/sync.js`, which set the header.
- **The CSP is strict** (`securityHeaders`): same-origin only, no inline script or
  style, fonts self-hosted. No new third-party origins without changing it on purpose.
- **SQLite is a single connection** (`SetMaxOpenConns(1)`, WAL, `_txlock=immediate`).
  So never use `s.db` while a transaction or open `rows` is held on the same
  goroutine: it deadlocks. Call `audit()` after the commit, not inside it.
- **Schema changes append a migration** to `migrations` in `db.go`; never edit one
  that has shipped. An upgrade snapshots the database to `backups/` first, and
  `migrate_test.go` upgrades a real legacy-shaped database.
- **Everything about docs and sessions is scoped to the signed-in person**, using
  `authOf(r)`, never an id from the request.
- **Admin writes require `X-Jiggered-Password` for a fresh password check and revalidate actor/session/role in the mutation transaction.**
- **Admin endpoints return account metadata only, never a personal doc body.**
  Shared product defaults (`product_defaults` in `instance_settings`) are intentionally visible to signed-in users;
  edits require admin plus a current ETag and never rewrite existing personal lists.
- **Admin endpoints do not expose personal doc bodies.** There is a test
  (`TestAdminCannotReadAnyonesLogs`); a new admin endpoint must not weaken it. The
  backup download is the one documented exception (it is the whole database).
- **Build HTML with the `html` tag in `web/util.js`**, which escapes by default.
  Never concatenate typed text into `innerHTML`.
- **Dependencies are pure Go** (`modernc.org/sqlite`, `golang.org/x/crypto`). The
  image builds with `CGO_ENABLED=0`; do not add a cgo dependency.
- **Secrets**: `.env`, `*.db` and `/backups/` are gitignored and excluded from the
  Docker context. Never commit them or a real password hash.
- This is a personal health log; the README carries a health warning. Keep it.

## Read when working in

- Storage, sync, accounts, configuration, routes, images and releases:
  [docs/agents/architecture.md](docs/agents/architecture.md).
- `web/`: public pages, versioned assets, the service worker, tabs, drafts, tools, the Admin tab:
  [docs/agents/frontend.md](docs/agents/frontend.md).
- Setup, code map, checks, browser scenarios: [CONTRIBUTING.md](CONTRIBUTING.md).
- Configuration variables and image tags: the tables in `README.md`.

## Git

The repository documents no branch or commit conventions beyond the above. Its
existing commit messages are short imperative sentences in sentence case.

## Memory file hierarchy

Keep this file and every `CLAUDE.md` under 200 lines. This root file is the always-loaded
index and the universal rules; the root `CLAUDE.md` imports it, so there is one copy of the rules. A `CLAUDE.md` in a
subfolder, if one is ever justified by that folder's own tooling, appends scoped context and must never
contradict or overwrite this file. There is none today: the Go code is one flat
package; frontend and browser tooling is managed by `test/package.json`. Detail that applies to one area lives in
`docs/agents/`, linked from the list above, and loads only when read.

<!-- zoomies-ai-context:start -->

## Zoomies AI Context

Before using prepared repository context, read `.zoomies/AI_CONTEXT.md`. It explains available access routes, revision checks and selective retrieval.

<!-- zoomies-ai-context:end -->
