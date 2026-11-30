---
name: kndataflow-core-guardrails
description: Project-specific engineering guardrails for DataFlow Assistant (KNdataflow). Use whenever implementing or reviewing Worker/DuckDB-WASM lifecycle, CSV/XLSX/JSON import gates, statistical outlier thresholds, independent verification, offline HTML/CSV/XLSX export, or AI Gateway consent/privacy.
---

# KNdataflow Core Guardrails

## 1. Web Worker & DuckDB-WASM Single-Thread Lifecycle (`DF-R01`, `DF-R11`)
- Run DuckDB-WASM in-memory inside **one Web Worker** with single-thread WASM and same-origin assets; never load external extensions, fonts, or CDN scripts after bootstrap.
- Unify **both** `canonical_memory` (`< 5 MiB` and `< 25,000` rows) and `duckdb_columnar` (`>= 5 MiB` or `>= 25,000` rows — note `dataflow.worker.ts` currently routes CSV `< 5 MiB` pre-parse and M2-B enables unified `>= 25,000`-row routing, e.g. `olist_products_dataset.csv` `2.27 MiB` / `32,951` rows) under `WorkerScheduler`.
- Every worker state write and auxiliary read (`RAW_PAGE`, `VERIFIED_PAGE`, `PREVIEW_AT_NODE`, `PREVIEW_NODE_BUNDLE`, `BUILD_AI_CONSENT`, `OUTLIER_SUMMARY`) MUST check `generation`, `epoch`, `revision`, and `requestId/jobId`.
- `INVALIDATE_DRAFT` increments `draftSeq` and revokes stale previews, one-time `approval` grants (15-min TTL), and stale `CompoundCachePolicy` prefix checkpoints immediately in **both** modes, even if a later edit produces the same `planDigest`.
- `RESET` closes the old epoch and revokes snapshot, stage, grant, run, prefix-cache tables, and download URLs.

## 2. Client-Side File & Export Security (`DF-R02`, `DF-R08`, `T03`, `T09`, `F06`)
- Enforce strict two-tier `BUDGET_LIMITS` pre-parse budgets:
  - Routing tiers: `canonical_memory` (`< 5 MiB` and `< 25,000` rows) vs `duckdb_columnar` (`>= 5 MiB` or `>= 25,000` rows, unified under `WorkerScheduler`).
  - Hard pre-parse ceilings: `CSV <= 200 MiB`, `JSON <= 100 MiB`, `XLSX <= 25 MiB` compressed / `<= 150 MiB` decompressed / `<= 2,000` ZIP entries, `<= 2,000,000` rows, `<= 200` columns, `<= 20,000,000` logical cells, `<= 16 KiB` per cell, JSON depth `<= 8`.
- Guard OOXML decompression (via `fflate` byte/entry counters) before passing to SheetJS to stop Zip Bombs and path traversal.
- Preserve leading-zero text IDs (e.g. `0012`) as canonical `text` when source evidence exists; never silently coerce to number.
- Offline HTML export MUST bundle assets locally and escape/sanitize cell content (`DOMPurify` / text escaping) so markup in cells renders as plain text (`F06`).
- CSV/XLSX export MUST output 100% of verified rows (no 50k row cap and no silent XLSX-to-HTML fallback) and neutralize formula injection (`=`, `+`, `-`, `@` prefixes) per policy without corrupting verified text IDs; Split-Quarantine (`Rejected Rows`) exports verified SQL anti-join rows with formula escaping.

## 3. Statistical Outlier Thresholds (`outlier-advice.md`, `T16`, `DQ15`)
- Compute quantiles using exact order and linear interpolation `h = (n - 1) * p` on finite values only; count `missing/null/NaN/Infinity` separately as `unknown`.
- `TUKEY_IQR` requires `n >= 20` and `IQR > 0`; `P99` requires `n >= 20`. When evidence is insufficient, disable the method and return `NUM10`.
- Default action is always `KEEP`; any row-removing filter requires explicit preview and approval.

## 4. Independent Verifier & PBT (`verification.md`, `T07`, `T19`, `T23`)
- `Verifier` (`blocking=true`) MUST compute expected rowsets, `rid` identity/order, write confinement, and formula states independently of the SQL `Compiler` for **both** `canonical_memory` and `duckdb_columnar`, gating atomic staging (`on_commit` `ALTER TABLE stage_table RENAME TO working_table` / `on_rollback`).
- Missing readback or budget exhaustion returns `UNVERIFIABLE`; value/row mismatch returns `VERIFY_FAILED`. Never publish or export an unverified run.
- Pair unit tests with `fast-check` Property-Based Testing (`@fast-check/vitest`) and independent oracles (`simple-statistics`) using fixed seeds.

## 5. AI Gateway Privacy & Consent (`interfaces.md`, `DF-R10`, `T11`, `T20`)
- Never send filenames, original column labels, raw cell values, exact min/max/quantiles, PII, or verbatim user prompts to `/api/plan` or `/api/suggest`.
- Use session column aliases `p1..p40` (including optional `formulaSpec` over `p1..p40` in `/api/plan` and discriminated `OUTLIER` / `PLAN_CHANGE` schemas in `/api/suggest`), finite metric bands, and explicit user consent per canonical payload digest before dispatch.
- Run `readCache` **before** `checkRateLimit` on 24h minimal non-sensitive canonical-digest cache hits; strip optional markdown fences prior to `.strict()` Zod validation; route `GeminiProviderAdapter` -> `GroqLlamaProviderAdapter` within `12s` (`5.5s` + `4.5s`, `0` retries on `429`).
- Any network loss, `429`, `503`, or timeout falls back cleanly to the 0-token local planner (`0` gateway calls for local flows).
