# Spec: KNdataflow v1 (P0–P5)

This spec mirrors the authoritative specification in `docs/product/requirements.md` (`DF-R01`–`DF-R12`), `docs/contracts/worker-protocol.md`, `docs/contracts/interfaces.md`, and `docs/quality/acceptance.md` (`T01`–`T23`, `DQ01`–`DQ16`, `F01`–`F10`).

## Milestones
- **P0 (Foundation):** Strict Zod domain contracts, single-job Web Worker scheduler, same-origin DuckDB-WASM runtime, static shell (React 19 + Tailwind v4 + VI/EN + 2 themes).
- **P1 (End-to-End CSV):** 4-gate CSV importer, profiler & health score, DAG planner/preview/approval, SQL transforms, independent verifier, full CSV export, 4-stage UI with React Flow.
- **P2 (Multi-Format & Formula):** `fflate` OOXML Zip-Bomb gate + SheetJS XLSX importer, strict JSON importer (`9007199254740993`, duplicate-key rejection), all 9 allowlist operations, Excel formula checker (`FX01–FX09`), full values-only XLSX export.
- **P3 (UX, Recipes, Outliers, Dashboard & Offline HTML):** IndexedDB Recipes with RAM fallback, local outlier advisor with binary-search slider, 6-family Recharts dashboard, standalone offline HTML exporter with XSS escaping.
- **P4 (Optional AI Gateway):** Isolated edge gateway (`/api/plan`, `/api/suggest`), adaptive coverage (`<= 25` tokens / `>= 95%`), rate limits (`5/min`, `30/day`), explicit per-payload consent modal, and local fallback.
- **P5 (Acceptance & Release):** Automated unit, PBT (`fast-check` + `simple-statistics`), production Vite build, and Playwright real-browser offline E2E verification.
