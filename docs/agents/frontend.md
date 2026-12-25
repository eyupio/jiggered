# Frontend conventions

The rules for `web/`, moved out of the root [AGENTS.md](../../AGENTS.md) so they load only when
read. The security rules (CSP, the write header, escaping) stay in the root file.

- **Public pages use `public.go`'s registry.** Page templates live in
  `web/public/`; keep routes, navigation, sitemap and `llms.txt` in step. `Nav` is the
  short header label (empty means footer only), `publicFooterGroups` lists every page once,
  and an unknown address renders `web/public/notfound.html`. Only
  `publicAssets` (and the `/fonts/` prefix) in `routes()` are served as static
  files without login; everything else under `web/` sits behind `requireAuth`.
  The canonical public origin is explicit, and indexing is opt-in.
- **Pages name their scripts and styles by version** (`/v/<hash>/app.js`, rewritten into `index.html` and `login.html`
  by `static.versionPage`; relative `import`s stay inside it). Reason: a CDN in front (Cloudflare's default is four
  hours) kept old files and ran them against a new page. A new top-level script or stylesheet that a page loads must
  be added to `versionedFiles` in `main.go` and to `SHELL` in `sw.js` (a test checks every stylesheet `index.html` links); `sw.js` is rewritten per build by `static.serviceWorker`.
- **`index.html` preloads every module `app.js` imports** (`<link rel="modulepreload">`), so the app starts after one
  round trip of scripts, not one per layer of imports. A new or removed `import` changes that list and
  `versionedFiles`; `TestTheAppPagePreloadsExactlyTheModulesItImports` says which name is missing.
- **One browser editing tab owns a Web Lock**; read-only tabs never write cache/outbox/drafts. Restore holds the network queue and pauses dispatch. Baseline-aware edits surface same-field/deleted-record conflicts in Recovery.
- **Drafts expire after seven days.** Refused operations are retained explicitly in recovery, not presented as saved.
  Keep persistence acknowledgements distinct from network acknowledgements.
- **Tools are self-contained modules** (`web/tools.js` is the launcher; a tool exports `meta` and `mount(ctx, root)`
  and keeps its own `t-<slug>` document). Fretboard (`web/fretboard.js`, rules in `web/fretboard-model.js`) edits its
  board with `boardPatch` operations, which merge item by item so two devices never overwrite each other's cards.
  Add a new tool to `TOOLS` in `tools.js`, `SHELL` in `sw.js`, and its stylesheet to `versionedFiles` if it has one.
- **The Admin tab does not exist for non-admins**: `app.js` imports `admin.js` and
  `mount()`s it only while `/api/me` says admin. Keep it out of `index.html`.
- **`web/sw.js` lists every file the app needs** (`SHELL`); a test fails if a module
  ships without being listed. It must never cache `/api/` or public server-rendered
  pages.
