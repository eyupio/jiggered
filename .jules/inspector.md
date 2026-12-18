## 2026-11-13 - Exempt panels need their own write guard
**Finding:** The read-only tab guard in `app.js` lets everything inside `#history-panel` through so the tab can browse and export, which also lets the episode Delete button reach `store.dispatch`. That throws in a read-only tab or during a restore, and nothing caught it: the click did nothing and said nothing.
**Learning:** The global capture-phase guard only protects panels it does not exempt. A write inside an exempt panel has to handle the store's refusal itself.
**Prevention:** When a handler in an exempt panel (or any new one) calls `store.dispatch`, catch the error and toast its message, as `history.js` now does. Check the `safe` selector list in `app.js` when adding a write control.

## 2026-11-20 - The keyboard Undo bypasses the read-only click guard
**Finding:** `app.js`'s capture guard only intercepts events whose target is a button, field or form. Ctrl/⌘+Z has the page body as its target, so the toast's keyboard Undo ran `store.dispatch` unguarded and threw silently when the tab was read-only, a restore was running or the device was signed out.
**Learning:** The guard protects controls, not actions; any action reachable from a bare key press needs its own handling of the store's refusal.
**Prevention:** Run toast Undo callbacks through `runUndo` (catch and toast the message). Hide the toast before running it, or the refusal message is hidden at once.

## 2026-12-04 - Undo closures must capture the document they undo
**Finding:** A drop on a later time in Today's timeline is saved to that day's Plan, but its toast Undo computed `planId(key())` when it ran. After moving Today to another day within the toast's 12 seconds, Undo removed nothing from the real Plan and saved an empty Plan for the day now shown.
**Learning:** `key()` and `id()` in `today.js` follow the day on screen, not the day an action was taken on; a deferred callback that reads them targets whatever is shown later.
**Prevention:** Resolve the document id once, before dispatching, and use that constant in the Undo (as the logged-entry path does with `target`).

## 2026-12-18 - Exempt Help panel reopened setup without catching the refusal
**Finding:** `#help-panel` is exempt from the read-only guard, and its "Review first-use setup" button ran `reopenSetup`, whose settings write threw uncaught in a read-only tab or during a restore. The click switched to Today and said nothing.
**Learning:** Every selector in the guard's `safe` list is a place where a write handler must handle the store's refusal itself, not only History.
**Prevention:** Before adding a control to an exempt panel, trace what its click calls; grep `ctx.reopenSetup`-style context callbacks for `store.dispatch` without a try/catch.
