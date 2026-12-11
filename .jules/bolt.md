# Bolt journal

## 2026-12-11 - Per-request page rewriting is the hot path, and strings.Replacer is not the fix
**Learning:** `versionPage` runs on every HTML request. Fifteen `bytes.ReplaceAll` passes copied index.html (67 KB) fifteen times: ~3.5 ms and 1.1 MB a request. `strings.NewReplacer` (generic algorithm) only got to ~1 ms; a scan for `"/` plus a map lookup got ~0.2 ms and one allocation.
**Action:** For a fixed set of quoted names, scan for the quote prefix and look up, rather than reaching for a general replacer. Check `go test -bench VersionPage` before touching it.
