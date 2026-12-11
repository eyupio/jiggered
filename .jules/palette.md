## 2026-11-19 - A toggle states its state once
**Learning:** The password Show/Hide button changed both its `aria-label` and `aria-pressed`, so a screen reader said "Hide password, pressed": two contradictory statements of one state.
**Action:** A toggle either keeps a fixed label and sets `aria-pressed`, or swaps its label and omits `aria-pressed`. Never both.

## 2026-12-10 - A plain element cannot be named
**Learning:** The logged-activity count was `<b aria-label="2 times logged">×2</b>`. A `<b>` or `<span>` has the generic role, where ARIA prohibits a name, so screen readers ignored the label and read "times 2".
**Action:** Give spoken text to a non-interactive element as an `aria-hidden` visual part plus an `sr-only` span; keep `aria-label` for buttons, inputs and landmarks.
