# Project: DataFlow Assistant (KNdataflow) — Production Upgrade & 10-Tool Benchmark

> **Authoritative Reference Documents:**
> - `ORIGINAL_REQUEST.md`: `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\.agents\teamwork\ORIGINAL_REQUEST.md`
> - `10_TOOLS_SYNTHESIS.md`: `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\.agents\teamwork\sub_orch_10tools_research\10_TOOLS_SYNTHESIS.md`
> - `survey_specs_and_ui.md`: `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\.agents\teamwork\teamwork_explorer_survey_codebase\survey_specs_and_ui.md`
> - `survey_backend_and_data.md`: `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\.agents\teamwork\teamwork_explorer_survey_backend_data\survey_backend_and_data.md`

---

## Architecture

- **Core Paradigm:** Browser-local, offline-after-init deterministic data cleaning & transformation studio (`React 19 + TypeScript + Tailwind v4 + React Flow + TanStack Table/Virtual + DuckDB-WASM Web Worker`).
- **Module Boundaries (`dependency-cruiser.cjs`):**
  - `src/domain/` — Pure schemas, canonical cells, diagnostics, lineage, local NL advisor, formula parser, recipe catalog, AI privacy DTOs (zero outer-layer imports).
  - `src/adapters/` — 4-gate `CSV`, `XLSX`, `JSON` importers + scientific notation / missing-token numeric inference + leading-zero text preservation.
  - `src/profiler/` — Column profiling, 72 diagnostic families, Health Score (`30/25/30/15` + `unavailable`), Excel formula audit (`FX01`–`FX09`).
  - `src/planner/` — Plan validation/normalization (`<= 32` steps), step-by-step preview diffs, node bundle reports.
  - `src/compiler/` — Deterministic JS transform execution for 9 allowlisted ops (+ `rename_column`).
  - `src/verifier/` — Independent semantic reference recomputation & readback verifier (`VERIFY_FAILED` / `UNVERIFIABLE` blocks export).
  - `src/worker/` — `WorkerClient`, `WorkerScheduler` (stale fencing via `generation/epoch/revision/requestId/draftSeq`), `dataflow.worker.ts`, unified `canonical_memory` (`<5 MiB`) & `duckdb_columnar` (`>=5 MiB`) execution with independent verification & `CompoundCachePolicy` prefix checkpoints.
  - `src/edge/` — Privacy-safe `AiGatewayService` (`p1..p40` anonymized DTOs, 24h canonical-digest cache before rate-limit, Gemini `responseSchema` -> Groq `json_schema` within `12s`, 0-token local fallback).
  - `src/views/` — Full-row verified exporters (`CSV` UTF-8 BOM + formula escape, `XLSX` values-only, `HTML` offline report) & 6-family analytics dashboard (`ViewFilterSpec`).
  - `src/storage/` — Versioned local recipes in IndexedDB with graceful RAM fallback.
  - `src/workspace/` — 2+1 Docked Workbench UI (`ImportStage` 2-path Welcome Studio + Stage-1 NL Goal Bar + Blueprint Mini-DAG; `PlanStage` collapsible left rail + React Flow canvas + 4-tab Inspection Dock + `Form|Spec` drawer + 3-Col NDV `NodeDetailsModal`; commercial `@tanstack/react-table` + `@tanstack/react-virtual` `DataGrid`; Safe Formula Studio; GPU motion tokens + `prefers-reduced-motion`).

---

## Code Layout

- `src/adapters/` (`csv.ts`, `xlsx.ts`, `json.ts`)
- `src/domain/` (`canonical.ts`, `diagnostics.ts`, `plan.ts`, `worker-protocol.ts`, `outlier.ts`, `lineage.ts`, `formula-parser.ts` [new], `local-advisor.ts`, `recipe-catalog.ts`, `ai-privacy.ts`, `index.ts`)
- `src/profiler/` (`profile.ts`, `formula.ts`)
- `src/planner/` (`planner.ts`)
- `src/compiler/` (`transforms.ts`)
- `src/verifier/` (`verifier.ts`)
- `src/worker/` (`client.ts`, `scheduler.ts`, `engine.ts`, `dataflow.worker.ts`, `duckdb-columnar.ts`, `duckdb-runtime.ts`, `index.ts`)
- `src/edge/` (`gateway.ts`, `providers.ts` [new], `index.ts`)
- `src/views/` (`export-csv.ts`, `export-xlsx.ts`, `export-html.ts`, `dashboard/series.ts`)
- `src/storage/` (`recipes.ts`)
- `src/workspace/` (`App.tsx`, `i18n.ts`, `styles.css`, `index.ts`, `components/*.tsx`, `components/flow/*.tsx`)
- `vite.config.ts` (adds `/api/plan` & `/api/suggest` dev/preview middleware)
- `docs/` (`product/requirements.md`, `contracts/interfaces.md`, `contracts/worker-protocol.md`, `algorithms/*.md`, `quality/acceptance.md`, `README.md`, `.agents/skills/kndataflow-core-guardrails/SKILL.md`)
- `tests/` (`unit/*.test.ts`, `property/*.test.ts`, `e2e/*.spec.ts`)
- `data_test_kaggle/` (raw Kaggle `.zip` archives; unpacked valid CSV fixtures placed in `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\kaggle_unpacked\` for Rounds 1–10 & E2E benchmarks, retaining raw `.zip` / 22 B / >200 MiB files as Gate-1 rejection fixtures)

---

## Feature Inventory

Every Survey feature (`DF-R01`–`DF-R12` and `R1`–`R4`) is assigned a Milestone (zero unassigned):

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | `DF-R01` Offline & Zero External Assets | Browser-local execution, offline-after-init, 0 external CDN fonts/scripts, raw data stays local | M1, M2, M3, M5, E2E | Survey (`requirements.md`) |
| 2 | `DF-R02` 4-Gate Ingestion & Scientific/Missing Inference | CSV/XLSX/JSON validation, Zip-Bomb & `200 MiB / 2M / 20M` budgets, `1.01e-06` & `"N/A"`/`"NULL"` numeric inference, unpacked Kaggle + Gate-1 `.zip` fixtures | M1, M2, M5, E2E | Survey (`requirements.md`, `survey_backend_and_data.md`) |
| 3 | `DF-R03` Canonical Fidelity, Health Score & Lineage | Immutable `_rid`, `TXT05` leading-zero preservation, distinct `MISSING`/`NULL`/`BLANK`/`ERR`, `unavailable` on 0-denom, 72 diagnostics | M2, M3, M5, E2E | Survey (`requirements.md`) |
| 4 | `DF-R04` Draft, Preview, Ambiguity & Approval Gate | `<= 32` steps, `INVALIDATE_DRAFT`, 1-time 15-min TTL `APPROVE` grant, unified across `<5 MiB` & `>=5 MiB` columnar mode | M2, M3, M5, E2E | Survey (`requirements.md`, `10_TOOLS_SYNTHESIS.md`) |
| 5 | `DF-R05` 9 Allowlist Ops & Bilingual NL + `create_calculated_column` | Stage-1 NL Goal Bar, recursive-descent VI/EN `FormulaExprAst` parser, `%` shorthands, Disambiguation Chips, Safe Formula Studio, compiler/DuckDB parity | M1, M2, M3, M4, M5, E2E | Survey + R3 (`survey_backend_and_data.md`) |
| 6 | `DF-R06` Independent Verifier & Export Gate | Independent semantic reference verification for BOTH `canonical_memory` and `duckdb_columnar`, atomic commit/rollback, `VERIFY_FAILED` blocks export | M1, M2, M5, E2E | Survey + `10_TOOLS_SYNTHESIS.md` |
| 7 | `DF-R07` 6-Family Analytics Dashboard | Interactive charts with independent `ViewFilterSpec`, valid/excluded counts, sampling notes | M3, M5, E2E | Survey (`requirements.md`) |
| 8 | `DF-R08` Bounded Preview (`<=1,000`) vs Full Export + Quarantine | Preview cap banner, full-row CSV (BOM + formula escape) / XLSX (no 50k cap or silent HTML fallback) / HTML export, SQL anti-join Rejected Rows | M2, M3, M5, E2E | Survey + `survey_backend_and_data.md` |
| 9 | `DF-R09` Versioned Local Recipes & Blueprints | IndexedDB + RAM fallback, column rebinding, starter offline recipes synced with Intro Blueprint | M3, M5, E2E | Survey + `10_TOOLS_SYNTHESIS.md` |
| 10 | `DF-R10` Privacy-Safe Edge AI (`/api/plan`, `/api/suggest`) & Fallback | Gemini `responseSchema` -> Groq `json_schema` adapters, cache-before-rate-limit, `formulaSpec` & `PLAN_CHANGE`, consent modal wiring, 0-token fallback | M1, M2, M3, M4, M5, E2E | Survey + R3 (`10_TOOLS_SYNTHESIS.md`) |
| 11 | `DF-R11` Worker Fencing, Cancel, Reset & Prefix Cache | `generation/epoch/revision/requestId/draftSeq` fencing, `CompoundCachePolicy`, 2s `CANCEL`, `RESET`, epoch-fenced UI spinners | M2, M3, M5, E2E | Survey + `10_TOOLS_SYNTHESIS.md` |
| 12 | `DF-R12` Bilingual VI/EN, Dual Theme, A11y & Scope Clarity | Full VI/EN, `Daylight Office` & `Data Exorcist` theme parity (`--bg-row-hover`), ARIA `grid` keyboard nav, responsive `<1280px` | M3, M4, M5, E2E | Survey + `survey_specs_and_ui.md` |
| 13 | `R2-Intro` Intro & First-Run Welcome Studio | Dify 2-path hero, 4 1-click offline domain sample cards, Kestra interactive 4-node Blueprint mini-DAG, Stage-1 NL Goal Bar, locked Stage 2-4 hints | M3, M4, M5, E2E | R2 (`10_TOOLS_SYNTHESIS.md`) |
| 14 | `R2-Motion` Smooth Transitions, Animations & Transformations | GPU motion tokens (`120/180/260ms`), `@keyframes`, preserved tab state, animated stepper rail, Dagre smooth `fitView`, CLS skeletons, `prefers-reduced-motion` | M3, M4, M5, E2E | R2 (`survey_specs_and_ui.md`, `10_TOOLS_SYNTHESIS.md`) |
| 15 | `R2-Grid` Commercial-Grade Data Display Table (`DataGrid.tsx`) | `@tanstack/react-table` + `@tanstack/react-virtual`, sticky `#rid`, resize/sort, `tabular-nums`, Dataiku 3-color health bars + Lock + Lineage, portal `⋮` menu, `Columns` picker, `Shift+V` cell inspector | M3, M4, M5, E2E | R2 (`survey_specs_and_ui.md`, `10_TOOLS_SYNTHESIS.md`) |
| 16 | `R4-Bench` >=10 Rounds Multi-Member Execution & 10-Tool Comparison | 10 real execution rounds on `data_test_kaggle` + repo tests, multi-member comparisons, mandatory re-research on non-improvement, 100-pt rubric vs 10 tools (`>= 92.0` + `Gate 0 PASS`) | M4, M5 | R4 (`10_TOOLS_SYNTHESIS.md`) |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|---|---|---|---|
| 1 | **M1: Docs/Contracts Sync & Kaggle Fixture Prep** | Reconcile `SKILL.md` (`20 MiB` -> `200 MiB` columnar), `README.md`, `acceptance.md`, `requirements.md`, `interfaces.md`, `worker-protocol.md`, `formula-checking.md`, `ai-assistance.md`, `verification.md`; unpack `data_test_kaggle/*.zip` valid CSVs to scratch `kaggle_unpacked/` and write fixture manifest; update `AGENTS.md`-compliant docs for `Stage 1 NL`, `formulaSpec`, `PLAN_CHANGE`, and `columnarMode` Verifier. | none | DONE |
| 2 | **E2E: Requirement-Driven E2E Testing Track** | Independently build `TEST_INFRA.md` + 4-Tier opaque-box Playwright/Vitest E2E test suite (`Tiers 1–4`, covering `DF-R01`–`DF-R12` + `R1`–`R4` on `data_test_kaggle`) and publish `TEST_READY.md` in teamwork state root. | none (runs parallel) | IN_PROGRESS (`sub_orch_e2e_track_r2`) |
| 3 | **M2: Backend, NL/Formula Parser, Worker/DuckDB Parity & Edge AI** | Implement `formula-parser.ts`, upgraded `local-advisor.ts` (bilingual + disambiguation + no hijack), `csv.ts` scientific/missing numeric inference, `transforms.ts` date/currency parity, unified `WorkerScheduler` + Independent Columnar Verifier + full-row export + Split-Quarantine, and `EdgeProviderAdapter` (`GeminiProviderAdapter`, `GroqLlamaProviderAdapter`, `/api/plan`, `/api/suggest`, cache-before-rate-limit). | M1 | IN_PROGRESS (`sub_orch_m2_backend_ai`) |
| 4 | **M3: UI/UX Redesign (Intro, Layout, Motion, Commercial DataGrid, Formula Studio & AI Wiring)** | Rebuild `ImportStage.tsx` (2-path Welcome Studio, 4 domain sample cards, Blueprint Mini-DAG, Stage-1 NL Goal Bar), `PlanStage.tsx` (2+1 Docked Workbench + 4-tab dock + responsive `<1280px`), `NodeDetailsModal.tsx` (3-Col NDV), `styles.css` (motion tokens, `@keyframes`, skeletons, `prefers-reduced-motion`), `DataGrid.tsx` (`@tanstack/react-table` + `@tanstack/react-virtual`, sticky `#rid`, portal `⋮` menu, 3-color health bars, `Columns` picker, `Shift+V`, ARIA grid nav), `StepInspector.tsx` (Safe Formula Studio), and `App.tsx` live `/api/plan` & `/api/suggest` + fallback wiring. | M2 | PLANNED |
| 5 | **M4: 10-Round Iterative Execution, Multi-Member Benchmarking & Optimization** | Execute Rounds 1–10 on `data_test_kaggle` (`T-K01`..`T-K08`, `NL-01`..`NL-10`) + repo checks (`validate`, `build`, `test:e2e`); in every round, multiple evaluator members run the shared benchmark, compare/critique against each other & 10 reference tools on the 100-pt rubric + `Gate 0`, trigger mandatory reference re-study (`Rule D`) if non-improving, implement targeted improvements, and verify progress until Round 10 reaches `>= 92.0 / 100` + `Gate 0 PASS`. | M3 | PLANNED |
| 6 | **M5: Final Milestone (E2E Tiers 1–4 + Tier 5 Adversarial Hardening + Whole-Project Audit)** | Phase 1: Pass 100% of E2E `TEST_READY.md` Tiers 1–4 sequentially. Phase 2: Dedicated Tier-5 Challenger-first adversarial hardening until 0 remaining gaps. Whole-project `teamwork_auditor` audit + final `format`, `validate`, `build`, `test:e2e`. | M4, E2E (`TEST_READY.md`) | PLANNED |

---

## Interface Contracts

### `local-advisor.ts` & `formula-parser.ts` ↔ `PlanStage.tsx` / `ImportStage.tsx`
- `parseNaturalIntentRich(prompt, columns, diagnostics, existingSteps)` MUST:
  - Never trigger premature auto-clean hijack when prompt contains an explicit op or formula.
  - Return structured `DisambiguationItem[]` (`{ clause, ambiguityType, candidates[] }`) when column binding is ambiguous, instead of silently defaulting to `columns[0]`.
  - Parse full `FormulaExprAst` (`literal`, `column`, `unary`, `binary`, `sum`, parentheses, `%` shorthands, VI/EN verbal ops) with LHS/RHS separation and collision-free `targetColumnId`.
- `ImportStage.tsx` exposes optional Stage-1 NL Goal Bar (`goalText` passed cleanly to `PlanStage` and pre-staged on workflow entry).

### `Edge` (`src/edge/gateway.ts`, `src/edge/providers.ts`) ↔ `App.tsx` / `OutlierAdvisorPanel.tsx` / Vite `/api/*`
- `POST /api/plan` and `POST /api/suggest`:
  - `AiPlanRequest` uses anonymized `p1..p40` column aliases, metric bands, and `<= 25` public catalog tokens (`<= 16 KiB`), **zero** raw rows/filenames/original labels/PII/verbatim prompts.
  - `AiGoalEnumSchema` supports all business goals including `create_calculated_column`, `extract_code_pattern`, `group_and_aggregate`, `filter_rows`, `rename_column`.
  - `PLAN_STRUCTURED_JSON_SCHEMA` includes optional `formulaSpec` over `p1..p40` aliases (`op`, `leftAlias`, `rightAlias`/`literal`, `scale`, `mode`).
  - `dispatchSuggest` handles both `OUTLIER_POLICY` and `PLAN_CHANGE` branches cleanly.
  - `readCache` executes **before** `checkRateLimit`; markdown fences stripped prior to `.strict()` validation; `GeminiProviderAdapter` -> `GroqLlamaProviderAdapter` within `12s` total deadline (`0` retries on `429`); failures fall back cleanly to 0-token local advisor with visible `origin` badge.

### `WorkerScheduler` & `DuckDbColumnarSession` (`src/worker/`) ↔ `src/workspace/`
- Both `canonical_memory` (`<5 MiB`) and `duckdb_columnar` (`>=5 MiB`) enforce:
  - `(generation, epoch, revision, requestId, draftSeq)` stale fencing and `INVALIDATE_DRAFT` / `RESET` grant & prefix-cache cleanup.
  - `validateAndNormalizePlan` + single-use 15-min TTL `APPROVE` grant validation.
  - Independent semantic verification (`blocking=True`) before atomic commit (`on_commit` / `on_rollback`) and `EXPORT` gating.
  - Exact semantic parity on `derive_formula_check` (`#CALC!`, rounding `scale`, `inferredRole: "metric"`), `aggregate_group` (`${agg}_${measureColumnId}`), full-row `EXPORT` (no 50k cap or silent HTML fallback), and SQL anti-join Split-Quarantine (`Rejected Rows` preview `<= 1,000` + verified full CSV export).

### `DataGrid.tsx` ↔ `PlanStage.tsx` / `ImportStage.tsx` / `NodeDetailsModal.tsx` / `NodeInspectorDrawer.tsx`
- Unified `<DataGrid>` props (`rows`, `columns`, `columnProfiles`, `totalRowCount`, `previewCap`, `onColumnQuickAction`, `compact`, `diffs`, `lineageMap`) honored identically across Stage 1, Stage 2 Dock, Stage 3, NDV Modal, and Inspector Drawer.
- Portal-rendered column `⋮` menu (`Escape` & outside-click close), theme-token hover (`--bg-row-hover`), sticky `#rid`, `tabular-nums`, `Columns` picker, `Column View`, `Shift+V` cell inspector, and ARIA `role="grid"` navigation.
