# Handoff

## Objective

Finish the deferred signed-in critique follow-ups and keep working through the
current UI audit backlog. The phone navigation/admin bar is merged; this PR
finishes the detached Episode symptom error.

## Current state

- Base: `main` at `614d5da` (includes #193, the energy-and-symptom stages
  #199–#207, #238–#244 and #245)
- Branch: `fix/episode-symptom-error`
- PR: [#246](https://github.com/eyupio/jiggered/pull/246)
- Phase: open, targeted local validation complete; CI and review pending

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

## Changes in this PR

- Moved the Episode “Nothing to save yet” and “Tick at least one symptom or
  write a note” errors from the bottom save bar to the **What you noticed**
  fieldset.
- Marked the fieldset invalid and described by the error, moved focus and scroll
  to the fieldset, and cleared the error on the next edit.
- Added a desktop scroll margin so the error sits below the sticky tab rail
  after scrolling; covered by the desktop walkthrough.
- Added phone regression coverage in `test/browser-mobile.cjs` for both empty
  save paths, error visibility and clearing.

## Validation

- `npm --prefix test run check` passes (179 logic tests, formatting, ESLint and
  Stylelint).
- `node test/browser-mobile.cjs` passes, including the new Episode validation
  checks.
- `node test/browser.cjs` passes, including the desktop check that the Episode
  error sits below the sticky tab rail.
- `node test/browser-fictional-week.cjs` passes.
- Full CI checks must be confirmed before merge; the handoff will record the
  result.

## Outstanding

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

- Episode validation now scrolls to the symptom fieldset and focuses it; the
  message explains that a note is also accepted, so a person who meant to write
  a note can still find the Notes field below.
- Phone Admin lives in the account menu rather than adding another bottom-bar
  target; desktop keeps both entry points. If the account menu is later
  reorganised, preserve this phone route.
- The phone tab bar still scrolls sideways when browser text is enlarged; the
  default 320–390 widths fit without scrolling.
- Test fixture data and browser checks remain fictional; no live services or
  personal records were used.

## Merge outcome

- #245 squashed into `main` as `a3a62d2` on 2026-12-28; the remote branch was
  deleted.
- This PR (#246) is not merged yet.
