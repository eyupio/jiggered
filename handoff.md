# Handoff

## Objective

Finish the deferred signed-in critique follow-ups and keep working through the
current UI audit backlog. The phone navigation/admin bar is merged; the next
phase is the detached Episode symptom error.

## Current state

- Base: `main` at `06f59da` before this merge (includes #193, the
  energy-and-symptom stages #199–#207 and later dependency and fix merges)
- Branch: `fix/phone-admin-navigation` (merged)
- PR: [#245](https://github.com/eyupio/jiggered/pull/245), squashed as `a3a62d2`
- Phase: merged into `main` on 2026-12-28; all required checks passed

## Completed on main

- #193 (merged as `4f81a67`) led Today with the first-run check-in and activity
  picker, removed the desktop inner-scroll sidebar, and closed the phone
  timeline by default.
- #199–#207 delivered the staged energy planning and symptom diary releases:
  Today preferences, one-tap capture, plan adjustments, weekly recap, migraine
  and FND shortcuts, appointment summaries, fictional-week demo and release
  rehearsal.
- #238–#244 added recent fixes and dependency updates.
- #245 (merged as `a3a62d2`) moved the phone Admin entry into the account menu
  and fitted the remaining phone tabs at 320–390 pixels.

## Changes merged in #245

- Added an admin-only **Admin** item to the account menu. On phones, where the
  seven-tab bar had no room for the extra admin tab, the tab is hidden and the
  menu item opens the same Admin panel. Desktop keeps the Admin tab and also
  gets the menu shortcut.
- Tightened the phone tab bar spacing so the remaining labels stay inside the
  bar at 320 and 390 pixels, while retaining horizontal overflow for enlarged
  text.
- Updated the admin, product-improvements and account browser checks to cover
  the phone menu route and the fitted tab bar.

## Validation

- `npm --prefix test run check` passes (179 logic tests, formatting, ESLint and
  Stylelint).
- `node test/browser-admin.cjs` passes, including 320/390 phone checks for the
  hidden Admin tab, the account-menu route and tab-bar fit.
- `node test/browser-product-improvements.cjs` passes at 320, 375, 768, 960
  and 1280 pixels.
- `node test/browser-accounts.cjs` and `node test/browser.cjs` pass.
- CI `test`, `browser`, `image` and CodeQL checks all passed before merge.
- Local `go test -race ./...` hit a pre-existing TOTP 30-second-boundary flake
  in `TestTwoFactorBlocksPasswordOnlyAndRecoveryReplay`; the isolated rerun
  passed and CI's `test` job passed.

## Merge outcome

- PR #245 squashed into `main` as `a3a62d2` on 2026-12-28.
- Required checks passed before merge; the remote branch was deleted.
- The next work item is still unimplemented on `main`.

## Outstanding

- Next actionable P2: the detached Episode symptom error. The validation message
  still appears in the save bar instead of near the symptom chips; move or
  mirror it beside the symptom field, mark the fieldset/control invalid, keep
  focus with the problem, and add a regression check.
- UI audit backlog from 2026-12-28, in priority order: duplicate quick captures
  from a double tap on **Something changed**; Today's first activity tile sitting
  screens below the phone fold; Plan's Today column hiding already-logged
  activities; Dashboard's 15px colour-only day cells and undersized filters;
  Spoons-mode copy still saying “points”; note-only Episodes defaulting to
  **Still going**; **Ended earlier…** hiding the end-time field; and a refused
  Fretboard save removing the card without an edit-recovery path.
- The timeline palette remains for the tested drag and tap-to-place path; if it
  is removed later, update `test/browser-calendar.cjs`.

## Decisions and risks

- Phone Admin lives in the account menu rather than adding another bottom-bar
  target; desktop keeps both entry points. If the account menu is later
  reorganised, preserve this phone route.
- The phone tab bar still scrolls sideways when browser text is enlarged; the
  default 320–390 widths fit without scrolling.
- Test fixture data and browser checks remain fictional; no live services or
  personal records were used.
