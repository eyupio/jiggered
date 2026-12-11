## 2026-12-04 - Quota tests that only use tiny bodies cannot see the size arithmetic
Learning: `TestQuotas` wrote `{}` everywhere except one far-over-the-limit body, so dropping `-oldSize` from the byte check (which locks a full account out of trimming its own data) or turning `>` into `>=` both left it green.
Risk: A limit's arithmetic is only tested by writes near its edge; values far from it pass under any comparison.
Action: For each limit, test exactly-at, one-over, and a replacement or shrink while full (`TestByteQuotaCountsTheDocumentBeingReplaced`).

## 2026-12-11 - Replay tests that reuse the same code cannot tell a high-water mark from a used-code check
Learning: Every two-step replay test resubmitted the exact step just consumed, so weakening `step <= last` to `step == last` (and the guarded UPDATE with it) left the whole suite green while an unused, older code inside the skew window was accepted.
Risk: A one-time-code guard that only blocks exact repeats lets an overheard code from the previous window open a session after a newer one was used.
Action: For a monotonic counter, test a value below the mark that was never used, not only the value at it (`TestAnAuthenticatorCodeNeverGoesBackwards`).
