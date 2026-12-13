# How it works

Storage, sync, accounts, configuration and routing in detail, moved out of the root
[AGENTS.md](../../AGENTS.md) so it loads only when read.

- **Storage** (`db.go`): `users`, `docs(user_id, id, body, rev, size, updated_at)`,
  `sessions(.., user_id, ..)`, `audit_log`, `instance_settings`, `doc_revs(user_id, id, rev)` (the last revision of a
  deleted doc, so recreating it never reuses a revision; a DELETE with `If-Match` of an older revision gets a 409). Docs are opaque
  JSON objects per person; the server does not interpret them, the frontend owns
  their shape. Ids are allow-listed: `d-YYYY-MM-DD`, `p-YYYY-MM-DD`, `e-<digits>`, `settings`,
  and `t-<slug>` (one document per tool in the Tools tab; `validateToolDoc` only bounds it).
- **Sync**: the frontend queues _operations_ ("add this entry"), shows the server
  copy with them applied, and saves with `If-Match: "<rev>"`. A 409 returns the
  current doc and the operations are replayed on it, so two devices merge. `GET /api/docs` is always the whole account (never a
  page: omitted docs would look deleted) with a weak ETag over each doc's id, revision, size and save time; a client that
  holds the current snapshot sends it and gets 304. `sync.js` forgets the tag whenever anything else changes its copy.
- **Accounts**: created by an admin (temporary password, must be changed before
  anything else works), by `jiggered user add`, or through verified-email registration when enabled.
  `/register` and `/login` share the account forms; `/welcome` is the public landing page.
  Signed-out `/` serves the landing; signed-in `/` serves the private app. The last active
  admin can't be demoted, disabled or deleted; nobody can do that to themselves
  through the admin API.
- **Configuration lives in the database.** `APP_DB` and `APP_ADDR` locate it;
  `APP_PUBLIC_ORIGIN` and `APP_PUBLIC_INDEXING` are optional overrides of public-page metadata and
  indexing, which default to on once Admin's public application URL is set (`accounts.no_index` opts out). `APP_USERNAME`, `APP_PASSWORD(_HASH)`,
  `APP_SECURE_COOKIE`, `APP_TRUST_PROXY`, `APP_PROXY_HOPS` are one-time seeds,
  read only to fill in what the database lacks; the database wins after that.
  The tables in `README.md` are the reference: keep them and `.env.example` in
  step with `loadConfig` and `settings.go`.
- **Routes use Go 1.22+ method patterns** on the stdlib `http.ServeMux`. No router
  framework.

## Images and releases

Pushes to `main` publish `dev` plus a short SHA tag; a `v*` tag publishes
`latest`, the semver tags and the SHA. `latest` is reserved for releases. Pull
requests build the image but do not push. The README's tag table is the source
of truth and must change with `image.yml`.

`cleanup-packages.yml` prunes untagged GHCR versions daily with `.github/scripts/ghcr-prune.sh`. It keeps
anything tagged, recent, or a child of a kept index, so multi-platform tags keep pulling.
