## 2026-12-04 - Quota tests that only use tiny bodies cannot see the size arithmetic
Learning: `TestQuotas` wrote `{}` everywhere except one far-over-the-limit body, so dropping `-oldSize` from the byte check (which locks a full account out of trimming its own data) or turning `>` into `>=` both left it green.
Risk: A limit's arithmetic is only tested by writes near its edge; values far from it pass under any comparison.
Action: For each limit, test exactly-at, one-over, and a replacement or shrink while full (`TestByteQuotaCountsTheDocumentBeingReplaced`).
