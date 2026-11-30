# KNdataflow — Architecture & Engineering Steering

- **Module Boundaries (Enforced by `dependency-cruiser.cjs`):**
  - `src/domain/`: Pure canonical types, strict Zod schemas, outlier math, and AI privacy helpers. Zero outward imports.
  - `src/adapters/`: 4-gate CSV, XLSX (`fflate` Zip-Bomb pre-parser gate + SheetJS), and strict JSON parsers.
  - `src/profiler/`: Single-pass columnar profiler, reference health score (30/25/30/15), and Excel formula AST checker (`FX01–FX09`).
  - `src/planner/` & `src/compiler/`: DAG validation, exact preview, and 9 allowlisted business operations.
  - `src/verifier/`: Independent reference verifier enforcing `rid` monotonicity, write confinement, and `VERIFY_FAILED` / `UNVERIFIABLE` guards.
  - `src/worker/`: Single-job-per-tab lifecycle scheduler (`generation`, `epoch`, `revision`, `draftSeq`, 2-second `CANCEL` watchdog) + same-origin DuckDB-WASM runtime.
  - `src/views/` & `src/storage/`: Read-only dashboard 6-chart series engine, full CSV/XLSX/HTML offline exporters, and IndexedDB recipe store with RAM fallback.
  - `src/workspace/`: React 19 + Tailwind v4 4-stage UI with React Flow DAG, Recharts dashboard, Outlier slider, Daylight Office / Data Exorcist themes, and VI/EN i18n.
  - `src/edge/`: Isolated Edge AI Gateway (`/api/plan`, `/api/suggest`) with strict byte/DTO/rate-limit enforcement and zero browser API keys.
- **Verification Gate:** Run `npm run validate` (`tsc --noEmit`, `biome check`, `depcruise`, `vitest run` including `fast-check` PBT) and `npm run test:e2e` (Playwright).
