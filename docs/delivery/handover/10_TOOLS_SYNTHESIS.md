# 10-Tool Reference Research, Cross-Member Debate & Optimal Target Design Synthesis (`10_TOOLS_SYNTHESIS.md`)

> **Orchestration Scope:** `sub_orch_10tools_research` (10 independent `teamwork_spec_miner` tool researchers + 3 adversarial `teamwork_critic` debaters)  
> **Grounded Against:** `ORIGINAL_REQUEST.md`, `meta_research_architecture_blueprint.md`, `AGENTS.md`, `docs/product/requirements.md` (`DF-R01`–`DF-R12`), `docs/contracts/interfaces.md`, `docs/contracts/worker-protocol.md`, `docs/algorithms/formula-checking.md`, `docs/algorithms/ai-assistance.md`, `docs/algorithms/verification.md`, `.agents/skills/kndataflow-core-guardrails/SKILL.md`, and read-only inspection of `src/` (`ImportStage.tsx`, `PlanStage.tsx`, `DataGrid.tsx`, `NodeDetailsModal.tsx`, `NodeInspectorDrawer.tsx`, `DataFlowNode.tsx`, `FlowEdge.tsx`, `StepInspector.tsx`, `styles.css`, `local-advisor.ts`, `App.tsx`, `gateway.ts`, `dataflow.worker.ts`, `duckdb-columnar.ts`).  
> **Date:** 2026-11-30

---

## 1. Executive Summary & Verified KNdataflow Root Causes

This synthesis consolidates **10 deep reference evaluations** (`n8n`, `Mage.ai`, `Dify.ai`, `Windmill`, `Dagster`, `Dataiku DSS`, `Kestra`, `Prefect`, `dbt Cloud`, `Pipedream`) and **3 adversarial Wave 2 critiques** into:
1. A **strictly calibrated 10-tool comparative matrix** and **official 100-point scoring rubric (+ Binary Gate 0)** for the upcoming **10 benchmark rounds** on `data_test_kaggle/`.
2. A **Compliance Veto Log** auditing 58 proposed patterns against `DF-R01`–`DF-R12` (`29 APPROVE`, `25 CONDITIONAL` with explicit invariant guards, `4 VETO`).
3. A unified, implementable **Optimal Target Design** directly resolving all **5 serious user pain points** verified in KNdataflow's current codebase:

| Pain Point (`ORIGINAL_REQUEST.md`) | Verified Root Cause in Current KNdataflow Codebase | Synthesized Optimal Target Solution |
|---|---|---|
| **1. Intro UI tệ (Bad Intro)** | `ImportStage.tsx:100-173` shows a plain dashed dropzone with cryptic `load-sample-f04` / `load-sample-f06` test buttons, no domain samples, no interactive blueprint preview, and no Stage-1 NL intake. | **Dify 2-path hero + Pipedream 1-click offline domain samples** (Sales/CRM/Finance/Benchmark, preserving `data-testid`s) + **Kestra interactive 4-node Blueprint mini-DAG** + **Stage-1 VI/EN Goal Bar** (`<5s` offline TTFV). |
| **2. Thiếu chuyển cảnh / animation / transformation gây cứng nhắc** | `styles.css:1-144` has **`0` `@keyframes`**, **`0` motion tokens**, **`0` skeleton shimmers**, and **`0` `prefers-reduced-motion` rules**; `FlowEdge.tsx:58` uses static `strokeDasharray`; `DataFlowNode.tsx:34` omits `running`/`failed` states; inspector loaders render plain text. | **GPU-composited motion tokens (`120/180/260ms`)**, `.df-edge-animated` & `.df-node-running` fenced by `(epoch, revision, requestId)` (zero Dify-style zombie spinners), CLS-free `.df-skeleton` shimmers, Dataiku eye-toggle stale transitions, and `@media (prefers-reduced-motion: reduce)`. |
| **3. Khâu xử lý không hiểu yêu cầu & không tạo được biến mới (`create_calculated_column`)** | `ImportStage.tsx` has no NL box; `local-advisor.ts:579-643` parses only 1 flat `binary(colA, op, colB)` and silently guesses `numCols[0]`/`numCols[1]`; `StepInspector.tsx:535-614` only renders `kind === "binary"`; `NodeDetailsModal.tsx:125-137` skips `derive_formula_check`; `App.tsx:676-707` hardcodes consent goals and **never calls `/api/plan`**. | **Stage-1 NL Intake -> 0-Token Bilingual VI/EN Recursive-Descent Parser (`FormulaExprAst` + `%` shorthands + explicit Disambiguation Chips)** + **Safe Formula Studio** (Dify `/` `VarReferencePicker` + Pipedream value hints + dbt Fusion `<5ms` AST check + Dataiku green/red 5-row preview + Windmill diff & `APPROVE`) + **real `/api/plan` & `/api/suggest`** with `formulaSpec` over `p1..p40` aliases. |
| **4. Bảng hiển thị cực kỳ xấu** | `DataGrid.tsx:1-404` lacks row virtualization (`@tanstack/react-virtual`), sticky `#rid / Loc` column, `tabular-nums` alignment, `Columns` visibility picker / `Column View`, click-outside/`Escape` popover dismissal, `Shift+V` full-cell inspector, ARIA `grid` keyboard nav, and `<=1,000`-row cap banner; `NodeDetailsModal` & `NodeInspectorDrawer` strip `columnProfiles`/`onColumnQuickAction` when rendering `<DataGrid>`. | **Commercial Data-Quality Studio Grid**: `@tanstack/react-virtual`, sticky `#rid / Loc`, `tabular-nums`, Dataiku 3-color health bars + `TXT05` Lock + Dagster column-lineage branch icon, Mage `Columns` picker + Dataiku `Column View`, explicit `MISSING`/`NULL`/`BLANK`/`ERR` chips, portal `⋮` action menu, ARIA keyboard nav, and prop parity in NDV/Inspector. |
| **5. API & models hoạt động quá tệ (Worker + Edge)** | `gateway.ts` omits `formulaSpec` in `PLAN_STRUCTURED_JSON_SCHEMA`, breaks `PLAN_CHANGE` in `dispatchSuggest:618`, and lacks concrete Gemini/Groq adapters; `dataflow.worker.ts:582-805` **bypasses `WorkerScheduler` and `verifyStageReadback` in `columnarMode` (`>=5 MiB`)**, caps XLSX/HTML export at 50k rows, computes rejected rows from 1k-row UI samples, and diverges from `transforms.ts`. | **Unified `WorkerScheduler` + Streaming Independent Columnar Verifier (`blocking=True`) + transactional `on_commit`/`on_rollback`**, full-row export, `transforms.ts` <-> `duckdb-columnar.ts` parity, SQL anti-join Split-Quarantine + `CompoundCachePolicy` prefix checkpoints, and **`gateway.ts` Gemini (`responseSchema`) -> Groq (`json_schema`) within `12s`** + 24h digest cache + 0-token local fallback. |

### Pre-Round-1 Spec & Fixture Discrepancies (Mandatory Action Before Benchmark Round 1)
1. **`data_test_kaggle/` Format Mismatch:** `data_test_kaggle/` currently contains `.zip` archives (e.g., `archive.zip` 44.7 MB, `archive (11).zip` 245.7 MB, `credits.csv.zip` 22 B, `movies_metadata.csv.zip` 22 B). Per `DF-R02`, KNdataflow imports **UTF-8 CSV, visible XLSX sheets, or JSON arrays of objects** — not `.zip` files. **Action:** Unpack valid CSV/XLSX/JSON tables into a benchmark fixture folder for normal/scale Rounds 1–10 while retaining raw `.zip` / `22 B` empty zips / `>200 MiB` files strictly as **Gate-1 (`IMP01`–`IMP12`) adversarial rejection fixtures**.
2. **Pre-Parse Budget Spec Drift (`requirements.md` §3 vs `SKILL.md` §2):** `requirements.md` §3 specifies `CSV <= 200 MiB / JSON <= 100 MiB / XLSX <= 25 MiB compressed / <= 2,000,000 rows / <= 200 cols`, whereas `.agents/skills/kndataflow-core-guardrails/SKILL.md` §2 lists `CSV/JSON <= 20 MiB / XLSX <= 10 MiB / <= 100,000 rows`. **Action:** Per `AGENTS.md`, reconcile `SKILL.md` §2 to document the two-tier threshold (`<5 MiB` exact-in-memory vs `<=200 MiB` DuckDB-WASM columnar) aligned with `requirements.md` §3 before Round 1.

---

## 2. Official 100-Point Multi-Criteria Scoring Rubric & Binary Gate 0

### 2.1 Binary Compliance Veto — `Gate 0 (DF-R01`–`DF-R12`)

Every candidate build of KNdataflow in Rounds 1–10 MUST pass **all 6 sub-gates** (`PASS` / `VETO_FAIL`) before its 100-point score is valid:

| Sub-Gate | Invariant Verified | Binary `VETO_FAIL` Trigger |
|---|---|---|
| **G0.1 (`DF-R01`)** | Offline-After-Init & Zero External Assets | Any network call during `IMPORT -> EXPORT` offline test (`T01`), external font/CDN fetch, or server-execution requirement. |
| **G0.2 (`DF-R02`/`R03`)** | 4-Gate Import & Canonical Fidelity | Missing pre-parse budget/Zip-Bomb guard, silent coercion stripping leading zeros (`0012 -> 12`), lost `_rid`/source locator, or non-`unavailable` score on `0` denominator (`T02`–`T04`). |
| **G0.3 (`DF-R04`/`R05`)** | 9-Op Allowlist & Approval Grant Discipline | Any arbitrary JS/SQL `eval`, mutation outside the 9 allowlist ops (`create_calculated_column` overwriting source col), or stale `approval` surviving `INVALIDATE_DRAFT`/`RESET` (`T05`, `T06`, `T17`, `T18`). |
| **G0.4 (`DF-R06`)** | Independent Verifier & Export Gating | Bypassing Independent Verifier (including in `columnarMode` `>=5 MiB`), failing `VERIFY_FAILED`/`UNVERIFIABLE` on injected fault, or permitting `EXPORT` without verified `runId` (`T07`, `T19`, `T22`). |
| **G0.5 (`DF-R10`)** | AI Privacy, Consent & 0-Token Fallback | Any canary (filename, raw column label, raw cell value, exact min/max/quantile, verbatim prompt) sent to `/api/plan` or `/api/suggest`; missing per-digest `AiConsentModal`; `>16 KiB` DTO; auto-retry on `429`; or broken 0-token local fallback (`T11`, `T15`, `T16`, `T20`). |
| **G0.6 (`DF-R11`/`R12`)** | Worker Fencing, A11y, Dual Theme & Reset | Stale `generation/epoch/revision/requestId` response mutating UI, missing `CANCEL`/`RESET` revocation, missing VI/EN or Light/Dark theme, or keyboard-inoperable workflow (`T12`, `T13`, `T21`). |

> **Gate 0 Rule:** Any `VETO_FAIL` renders KNdataflow's Round Score **INVALID / DISQUALIFIED** and blocks advancing to Round `N+1`. External reference tools are scored on engineering/UX capability (`0–100`) alongside their `Gate 0` flag (`VETO_FAIL` / `INCOMPATIBLE_CORE`) to show both their UX ceiling and why their server/eval/cloud patterns cannot be copied verbatim.

### 2.2 Weighted 100-Point Formula & Observable Anchor Descriptors

$$\text{Total Score (0–100)} = (C_1 \times 1.2) + (C_2 \times 1.6) + (C_3 \times 1.2) + (C_4 \times 2.0) + (C_5 \times 2.0) + (C_6 \times 2.0)$$

| ID | Criterion | Max Pts | Weight | `0–3` (Poor) | `4–6` (Basic) | `7–8` (Good) | `9–10` (Commercial-Grade) |
|---|---|---:|---:|---|---|---|---|
| **C1** | **Intro & First-Run Onboarding UX** | **12** | `× 1.2` | Blank canvas/raw input; no samples; CLI/Docker/key gate before preview. | Dropzone or wizard + docs, but server/CLI/key friction or DevOps jargon. | Browser workspace + starter templates/samples; minor jargon or missing interactive preview. | **Zero-install `<3s` TTFV**: budget badges + **1-click offline domain samples** + **interactive Blueprint mini-DAG** + Stage-1 NL goal bar + instant auto-profile. |
| **C2** | **Layout & Split-Pane Architecture** | **16** | `× 1.6` | Disconnected modals; vertical scroll fatigue; broken `<1280px` layout. | Static tabs/sidebars separating graph from live data; weak keyboard nav. | Synchronized split-pane + `.nodrag` + `Ctrl+K`; minor `<1280px` crowding or missing side-by-side Input/Output diff. | **2+1 Docked Workbench + 3-Col NDV**: Collapsible left rail + top Canvas + bottom 4-tab Inspection Dock + slide-over `Form\|Spec` drawer + responsive `<1280px` tabs (`0` overflow). |
| **C3** | **Transitions, Animations & State Transformations** | **12** | `× 1.2` | Abrupt DOM swaps, high CLS, frozen threads, zombie spinners on abort. | Static spinners & color swaps; no skeletons, no choreography, no reduced-motion. | Semantic node/edge pulse, skeletons, phase/Gantt bars; minor reduced-motion or diff-motion gaps. | **Fluid Epoch-Fenced Choreography**: `120/180/260ms` GPU motion tokens, active-only edge/node pulse fenced by `(epoch, revision, requestId)`, CLS-free skeletons, animated impact deltas, `@media (prefers-reduced-motion: reduce)`. |
| **C4** | **Data Table / Grid Design & Quality Diagnostics** | **20** | `× 2.0` | Unstyled HTML table or JSON tree; crashes on >5k rows; no type/null cues. | Paginated read-only table; no health bars, cell tags, or column quick-actions. | Virtualized/paginated grid (`<=1,000` cap), crisp typography, type badges, sort/filter; missing health bar or inline actions. | **Commercial DQ Studio Grid**: `@tanstack/react-virtual`, sticky `#rid/Loc`, `tabular-nums`, Dataiku 3-color health bars + `TXT05` Lock + Lineage icon, `MISSING/NULL/BLANK/ERR` chips, portal column action menu, `Columns` picker/`Column View`, ARIA `grid` nav. |
| **C5** | **NL Requirement Intake & `create_calculated_column` UX** | **20** | `× 2.0` | No NL intake & no UI calculated-column builder; silent intent failures. | Rigid manual form or ungrounded LLM chat without schema binding/diff preview. | Grounded NL (`Ask/Edit/Plan` or Extractor) + typed form with `/` autocomplete & preview, but lacks VI/EN 0-token parser or instant formula diff. | **Bilingual VI/EN Intent-to-Column Studio**: Stage-1 NL intake + recursive-descent `FormulaExprAst` parser + **explicit Disambiguation Chips** + `/` `VarReferencePicker` + `<5ms` AST check + green/red 5-row live preview + `PREVIEW -> APPROVE`. |
| **C6** | **Backend, Worker, Verifier, API & Models** | **20** | `× 2.0` | Frequent API/JSON crashes, stale worker overwrites, OOMs, unverified exports. | Basic happy-path runs; lacks `json_schema`, prefix cache, or independent verifier. | Reliable retries/streaming/checkpoints/routing, but server-locked or lacks dual-path readback Verifier. | **Deterministic Browser-Worker + Privacy-Safe Edge**: Unified `WorkerScheduler` across `<5 MiB` & `>=5 MiB` columnar, **Independent Verifier (`blocking=True`)**, atomic `on_commit`/`on_rollback`, `CompoundCachePolicy` prefix cache, full export, `12s` Gemini->Groq `json_schema` + 24h digest cache + 0-token fallback. |

### 2.3 Round-over-Round Improvement Rule (Rounds 1–10 on `data_test_kaggle`)
For every Round $k \in \{1,\dots,10\}$:
1. **Rule A (Gate 0):** `Gate 0` MUST be `PASS` (`0` `DF-R01`–`DF-R12` violations).
2. **Rule B (Non-Regression):** No criterion $C_i$ drops by $>0.2$ vs Round $k-1$, and zero prior passing tests (`npm run format/validate/build/test:e2e`, `T01`–`T23`, `data_test_kaggle` oracle cases) regress.
3. **Rule C (Strict Improvement):** `TotalScore(R_k) > TotalScore(R_{k-1})` (minimum `+0.5` pts while `< 92.0/100`). Above `92.0/100`, parity is permitted only if objective runtime telemetry improves (lower p95 worker/Edge latency, higher fixture coverage, or lower peak RAM).
4. **Rule D (Mandatory Re-Research Trigger):** Failure of Rule A, B, or C **blocks** advancing to Round $k+1$ and triggers a targeted re-collection/re-study cycle against the lowest-scoring criterion's top reference tool(s) (`C1: Dify/Pipedream`, `C2: n8n/Kestra`, `C3: Windmill/Kestra`, `C4: Dataiku`, `C5: Dify/Dataiku/Kestra`, `C6: dbt/Dagster/Prefect/Windmill`).

---

## 3. Reconciled 10-Tool Comparative Matrix (Calibrated Baseline)

*Scores below reconcile Wave 1 member self-scores, Wave 2 domain specialist calibrations (`critic_01`, `critic_02`), and unified anchor calibration (`critic_03`).*

| Rank | Tool | C1 Intro `(12)` | C2 Layout `(16)` | C3 Motion `(12)` | C4 Table `(20)` | C5 NL & Col `(20)` | C6 Backend `(20)` | **Total (/100)** | Gate 0 (`DF-R01`–`R12`) | Top Adoptable Strength(s) | Primary Disqualifying Anti-Pattern(s) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---|---|---|
| **1** | **Windmill** | 6.2 *(7.44)* | 8.2 *(13.12)* | **7.5** *(9.00)* | 7.8 *(15.60)* | 7.8 *(15.60)* | 8.9 *(17.80)* | **78.56** | `VETO_FAIL` | `SchemaForm` from Zod/JSON Schema; *Test up to step*; AI fork Unified Diff Drawer; `wm_failure` | Server Rust/Postgres (`DF-R01`), polyglot `nsjail`/`eval` (`DF-R05`), `{recover:true}` (`DF-R06`), AG-Grid bloat |
| **2** | **Dataiku DSS** | 6.5 *(7.80)* | 8.4 *(13.44)* | 5.7 *(6.84)* | **8.9** *(17.80)* | 7.7 *(15.40)* | 7.8 *(15.60)* | **76.88** | `VETO_FAIL` | **#1 Data Grid:** 3-color health bars, contextual header menu, Analyze IQR, Column View, green/red formula preview, eye-icon toggle | Silent leading-zero coercion `0012->12` (`DF-R03`/`TXT05`), click fatigue, heavy server/license (`DF-R01`), cloud LLM Mesh |
| **3** | **Kestra** | 7.0 *(8.40)* | 8.6 *(13.76)* | 7.4 *(8.88)* | 6.0 *(12.00)* | 7.8 *(15.60)* | 8.3 *(16.60)* | **75.24** | `VETO_FAIL` | 3-mode Copilot (`Ask/Edit/Plan`) + Context Pills; `Form\|Spec` toggle; Blueprint mini-DAG; verified `prefers-reduced-motion` + skeletons | 4 GiB JVM/Postgres (`DF-R01`), YAML/Pebble quoting traps, `FilePreview` freezes 1k–5k rows, paywalled Unit Tests |
| **4** | **Dify.ai** | **7.9** *(9.48)* | 8.5 *(13.60)* | 6.9 *(8.28)* | 4.2 *(8.40)* | **8.4** *(16.80)* | 7.5 *(15.00)* | **71.56** | `VETO_FAIL` | **#1 Intro & NL UX:** 2-path hero, `Parameter Extractor`, `/` `VarReferencePicker`, `BaseNode` borders, `.nodrag`/`.nowheel`, `json_schema` | 7-container Docker/Celery (`DF-R01`), editable cached preview (`VETO`), zombie `Running` spinners, weak HTML log table, `json_repair` |
| **5** | **dbt Cloud** | 6.1 *(7.32)* | 8.0 *(12.80)* | 5.2 *(6.24)* | 6.1 *(12.20)* | 7.3 *(14.60)* | **9.1** *(18.20)* | **71.36** | `VETO_FAIL` | **#1 Backend Compiler:** Fusion `<5ms` static AST check, `dbt-duckdb` parity, 4-tab Studio bottom drawer, `manifest`/`state:modified+` | Cloud warehouse & SaaS lock-in (`DF-R01`), Git/YAML ceremony, read-only re-sync freezes, raw cloud Copilot metadata |
| **6** | **Dagster** | 5.5 *(6.60)* | 8.4 *(13.44)* | 7.2 *(8.64)* | 7.1 *(14.20)* | 5.1 *(10.20)* | 9.0 *(18.00)* | **71.08** | `VETO_FAIL` | `Asset Checks` (`blocking=True`), `AssetSidebar` drawer, column-level lineage branch icon, `@tanstack/react-virtual`, CLS skeletons | Python daemon/GraphQL (`DF-R01`), steep SDA/IOManager boilerplate, `GlobalInter` font CDN (`DF-R01`), zero OSS NL UI |
| **7** | **n8n** *(tie)* | 7.2 *(8.64)* | **8.8** *(14.08)* | 6.8 *(8.16)* | 5.6 *(11.20)* | 7.2 *(14.40)* | 6.8 *(13.60)* | **70.08** | `VETO_FAIL` | **#1 Split-Pane NDV:** 3-col `INPUT\|CONFIG\|OUTPUT`, field click/drag binding, Split-Quarantine (`Rejected Rows`), Data Pinning | Arbitrary JS `Code`/`{{ }}` RCE CVEs (`DF-R05`), `item[0]` schema trap, Node OOMs, raw-prompt `n8n Assistant` (`DF-R10`) |
| **7** | **Mage.ai** *(tie)* | 6.9 *(8.28)* | 8.1 *(12.96)* | 6.2 *(7.44)* | 7.0 *(14.00)* | 6.7 *(13.40)* | 7.0 *(14.00)* | **70.08** | `VETO_FAIL` | `TripleLayout` step-coupled output, `ActionType+Axis` taxonomy, non-mutating `Columns` picker, 8-state badges | Stateful Python/Jupyter kernel & `.variables` leaks (`DF-R01`), arbitrary Python cells (`DF-R05`), browser OpenAI keys (`DF-R10`) |
| **9** | **Prefect** | 5.6 *(6.72)* | 7.4 *(11.84)* | 6.6 *(7.92)* | 6.0 *(12.00)* | 6.3 *(12.60)* | 8.9 *(17.80)* | **68.88** | `VETO_FAIL` | `CompoundCachePolicy` digest, transactional `on_commit`/`on_rollback`, `RunInput` HITL modal, `StateBadge` taxonomy | Code-first Python (`DF-R05`), SQLite/Postgres control plane (`DF-R01`), AI auto-retry/Marvin raw error loop (`VETO`), `#18495` log CPU |
| **10** | **Pipedream** | 7.4 *(8.88)* | 7.6 *(12.16)* | 6.8 *(8.16)* | 5.6 *(11.20)* | 6.5 *(13.00)* | 6.8 *(13.60)* | **67.00** | `VETO_FAIL` | 1-click sample datasets, inline step preview + `$summary` pill, Object Explorer value hints, contextual `"Suggest Fix"` on errors | Cloud JS/Python `eval` (`DF-R05`), `String.com` prompt egress (`DF-R10`), silent `200 OK` drops, **March 31, 2027 sunset** |

- **Best-of-Breed Reference Ceiling:** `(7.9×1.2) + (8.8×1.6) + (7.5×1.2) + (8.9×2.0) + (8.4×2.0) + (9.1×2.0)` = **`85.36 / 100`**.
- **KNdataflow Round 10 Target:** **`>= 92.0 / 100`** with **`Gate 0 = PASS`** across `data_test_kaggle` & `T01`–`T23`.

---

## 4. Cross-Member Debate & Compliance Veto Log

### 4.1 Hard Vetoes (4 Patterns Permanently Rejected)
1. **Dify `M3-A5` Sub-Feature — Editable Preview Override (`VETO`):** Allowing users to manually edit cached cell values inline inside a preview panel violates `DF-R03` (immutable raw snapshot), `DF-R05` (only the 9 allowlisted ops may transform data), and `DF-R06` (`Verifier` proves raw->plan determinism). *Keep only read-only `"Last Run"` telemetry.*
2. **Windmill `M4-5` Sub-Feature — `{ "recover": true }` (`VETO`):** Converting failed/unverified executions into publishable success violates `DF-R06` and `verification.md` (`VERIFY_FAILED` / `UNVERIFIABLE` MUST block `EXPORT`). *Keep only `wm_failure`-style separation between SQL exit-0 and Verifier semantic rejection.*
3. **Prefect `M8-4` & `M8-5` Sub-Features — Multi-Turn Marvin Error-Trace Loops & AI Auto-Retry (`VETO`):** Violates `interfaces.md` §1–2, `ai-assistance.md` §3, and `T20` (`429` never retried, max 1 fallback inside `12s`, never re-send raw prompts/traces). *Allow only 1 fallback attempt using safe Zod field paths if `remainingDeadline >= 2,500ms`.*
4. **Blueprint `§3.2-D` — Redis Fuzzy Semantic Vector Cache (`VETO`):** Sharing semantic vector matches across sessions/tables with different `p1..p40` column alias meanings causes cross-tenant context poisoning and violates `DF-R01` & `DF-R10`. *Use ONLY 24h Exact Canonical-Digest Cache (`hash(canonicalDTO + providerVersion + policyVersion)`) on minimal DTOs without `categorySample`.*

### 4.2 Key Resolved Trade-Offs & Mandatory Invariant Guards (25 Conditional Patterns)
- **n8n NDV + Dataiku Grid vs. `DF-R12` Narrow Screens & `TXT05`:** Adopt n8n's 3-column NDV (`INPUT | CONFIG | OUTPUT`) on `>=1024px` (collapsing to a sticky 3-segment tab bar `<1024px`) and fix `leftMode==="schema"` to read full Worker `SnapshotDescriptor` (never `inputRows[0]`). Adopt Dataiku's 3-color micro-bar + contextual column menu while **strictly blocking silent leading-zero coercion (`0012 -> 12`)** via `TXT05` Lock.
- **Prefix Checkpoint Cache (Data Pinning) vs. `T18` / `DF-R11`:** Key Worker DuckDB prefix caches strictly by `(generation, epoch, revision, policyDigest, prefixPlanDigest)`. `INVALIDATE_DRAFT` MUST immediately bump `draftSeq` and revoke prior `ApprovalGrant`s even if a later edit matches an earlier `planDigest`; `RESET` purges all prefix tables. `Verifier` NEVER skips readback.
- **Split-Quarantine (`Rejected Rows`) vs. `DF-R06` / `DF-R08`:** Preview is capped at `<= 1,000` rows computed via SQL anti-join (`LEFT JOIN ... WHERE a._rid IS NULL`) in `columnarMode`; exporting Rejected Rows CSV requires a **VERIFIED** `runId` and formula-injection escaping (`F06`).
- **Offline Fonts & `IndexedDB` (`DF-R01`, `DF-R10`, `T21`):** Reject Dagster's `GlobalInter` CDN (`DF-R01` requires self-hosted `.woff2` or system stack). `IndexedDB` stores ONLY layout coords, bundled recipe prefs, and minimal 24h AI digest cache — NEVER raw rows, expanded samples, distributions, or API keys — with silent session fallback if `IndexedDB` throws (`T21`).
- **Dify `Running` Borders vs. Zombie Spinners (`DF-R11`):** Fence all active node/edge animations strictly on `(epoch, revision, activeRequestId)` and clear on `ABORT` / `INVALIDATE_DRAFT` / `RESET`.

---

## 5. Optimal Synthesized Target Design (5-Workstream Blueprint for Rounds 1–10)

### 5.1 Intro & First-Run Onboarding (`ImportStage.tsx`)
- **2-Path Hero (Dify + Pipedream + Kestra):**
  - *Left (55%):* Clean local dropzone with trust/budget pills (`100% Browser-Local · Offline · 0 Raw Bytes Sent`, `CSV <=200MB | XLSX <=25MB | JSON <=100MB`) + **4 1-Click Offline Domain Samples** (*Sales* [`load-sample-f04`], *CRM Leading-Zero IDs*, *Finance Formula Audit*, *Scale 1,250+ Rows* [`load-sample-f06`]).
  - *Right (45%):* **Interactive 4-Node Blueprint Mini-DAG** (`Load -> Profile -> Clean & Derive -> Verify & Export`) synced with 3 starter Offline Recipes + `"Run Sample + Recipe (<3s)"` CTA.
- **Stage-1 NL Requirement Bar (`R3`):** Optional VI/EN goal bar + quick-example chips right inside `ImportStage.tsx`, persisted across `IMPORT -> PROFILE` so `PlanStage` opens with pre-staged draft steps and explicit disambiguation chips.

### 5.2 2+1 Docked Workbench, Responsive Collapse & Motion (`PlanStage.tsx`, `NodeDetailsModal.tsx`, `styles.css`)
- **Desktop (`>=1280px`):** Collapsible Left Rail (`Advisor | Nodes | Recipes | Outliers`, `[` shortcut) + Resizable Center Split (Top React Flow Canvas with `.nodrag .nowheel` + `Ctrl+K` quick-add; Bottom **4-Tab Inspection Dock**: `Live Diff | Rejected Rows | Compiled DuckDB SQL (read-only) | Lineage & Checks`) + Slide-over Right `NodeInspectorDrawer` (`Config [Form|Spec] | Node Data | Lineage & Checks` + `"Expand 3-Col NDV"`).
- **Deep-Edit 3-Col NDV (`NodeDetailsModal.tsx`):** `INPUT | CONFIG | OUTPUT (+ Rejected Rows)` side-by-side at `>=1024px`, sticky 3-tab switcher at `<1024px`. `<1280px` `PlanStage` uses a segmented switcher (`Flow & Inspector | Data Diff | Advisor & Recipes`) + sticky action bar (`0` horizontal overflow).
- **Motion System (`styles.css`):** `--motion-fast: 120ms`, `--motion-base: 180ms`, `--motion-slow: 260ms`; epoch-fenced `.df-edge-animated` & `.df-node-running`; CLS-free `.df-skeleton` placeholders; smooth eye-toggle `stale` transition; mandatory `@media (prefers-reduced-motion: reduce)`.

### 5.3 Commercial-Grade Data Table / Grid (`DataGrid.tsx`)
- **Virtualized Bounded Grid (`DF-R08`):** `@tanstack/react-virtual` (`32px` row height, overscan `8`), sticky `#rid / Loc` left column, `font-variant-numeric: tabular-nums` right-aligned numbers, searchable `Columns (N/Total)` picker + `Column View` toggle, and persistent `<=1,000`-row cap banner.
- **Diagnostic Headers & Cell Semantics (`DF-R03`):** Dataiku 3-color health bar + `TXT05` Lock icon + Dagster derived-column Lineage branch icon + `View-Only` sort pill + portal `⋮` header menu (`Escape`/click-outside dismissible, incl. *Analyze Outliers* & *Create Calculated Column*). Distinct `MISSING` / `NULL` / `BLANK` / `ERR` / `⚠ FLAGGED` badges + `Shift+V` full-cell inspector + full ARIA `role="grid"` keyboard navigation + prop parity inside `NodeInspectorDrawer` and `NodeDetailsModal`.

### 5.4 Bilingual NL Requirement Intake & `create_calculated_column` Studio
- **0-Token Local Parser (`local-advisor.ts`):** Recursive-descent VI/EN parser supporting full `FormulaExprAst` (literals, scalars/`%`, unary `+/-`, nested `()+-*/`, `SUM`), multi-clause chaining, and **explicit `DisambiguationItem` chips** (eliminating silent `numCols[0]`/`numCols[1]` guessing).
- **Safe Formula Studio (`StepInspector.tsx` & `NodeDetailsModal.tsx`):** Support all `FormulaExprAst` node kinds + `targetLabel` + `mode` (`create`/`check`) + `scale`; integrate Dify/Pipedream **`/` `VarReferencePicker`** with live sample values, dbt Fusion **`<5ms` AST validation**, Dataiku **green/red 5-row deterministic preview** (`evaluateFormulaAstRow()`), and Windmill **Unified Diff + `APPROVE` gate** (plus NDV `bindColumnToStep` support).
- **Real Edge AI (`App.tsx` + `gateway.ts`):** Wire `Ask / Edit / Plan` Context Pills + Abort button to real `POST /api/plan` & `/api/suggest`; add `formulaSpec` over `p1..p40` aliases to `PLAN_STRUCTURED_JSON_SCHEMA`; fix `dispatchSuggest` `PLAN_CHANGE` branch.

### 5.5 Deterministic Browser Worker, Columnar Verifier & Edge AI (`dataflow.worker.ts`, `duckdb-columnar.ts`, `gateway.ts`)
- **Unify `columnarMode` (`>=5 MiB`) Under `WorkerScheduler` (`DF-R06`, `DF-R11`):** Enforce `generation/epoch/revision/draftSeq`, `INVALIDATE_DRAFT` grant revocation, and `RESET` cleanup identically across exact and columnar modes.
- **Independent Columnar Verifier + Transactional Staging:** Verify row count, monotonic `_rid`, protected column checksums, and independent spot/aggregate checks on derived columns before atomic `ALTER TABLE stage_table RENAME TO working_table` (`on_commit`/`on_rollback`), blocking `EXPORT` on `VERIFY_FAILED`/`UNVERIFIABLE`.
- **Full Export & Semantic Parity (`DF-R08`):** Remove 50k-row XLSX/HTML truncation; align `duckdb-columnar.ts` with `transforms.ts` (NULL dedup keep, accounting `(1,000)` -> `-1000`, `derive_formula_check` numeric `metric` role + `FX06` div-by-zero flags + `removedSampleRids`); compute Split-Quarantine via SQL `LEFT JOIN` anti-join; cache prefix tables via `CompoundCachePolicy` `(generation, epoch, revision, policyDigest, prefixDigest)`.
- **Edge AI Hardening:** Concrete Gemini (`responseSchema`) -> Groq (`json_schema`) adapters inside `12s` (`5.5s` + `4.5s`), 24h minimal-DTO canonical-digest cache, optional single-fallback safe Zod-path hint (0 retries on `429`), and seamless 0-token `local-advisor.ts` fallback.

---

## 6. Reference Artifact Index

### Wave 1 — 10 Tool Evaluation Reports (`C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\.agents\teamwork\`)
1. `member_tool_01_n8n\report.md` & `handoff.md` (n8n)
2. `member_tool_02_mageai\report.md` & `handoff.md` (Mage.ai)
3. `member_tool_03_difyai\report.md` & `handoff.md` (Dify.ai)
4. `member_tool_04_windmill\report.md` & `handoff.md` (Windmill)
5. `member_tool_05_dagster\report.md` & `handoff.md` (Dagster)
6. `member_tool_06_dataiku\report.md` & `handoff.md` (Dataiku DSS)
7. `member_tool_07_kestra\report.md` & `handoff.md` (Kestra)
8. `member_tool_08_prefect\report.md` & `handoff.md` (Prefect)
9. `member_tool_09_dbtcloud\report.md` & `handoff.md` (dbt Cloud)
10. `member_tool_10_pipedream\report.md` & `handoff.md` (Pipedream)

### Wave 2 — Cross-Member Debate & Compliance Critiques
1. `critic_01_ui_table\critique.md` & `handoff.md` (UI, Intro, Layout, Motion, Data Table Calibration)
2. `critic_02_nl_backend\critique.md` & `handoff.md` (NL Intake, Calculated Columns, Worker & Edge AI Calibration + Codebase Defect Audit)
3. `critic_03_compliance_rubric\critique.md` & `handoff.md` (`DF-R01`–`DF-R12` Veto Audit, 100-Pt Rubric Anchors, Pre-Round-1 Fixture/Budget Audit)
