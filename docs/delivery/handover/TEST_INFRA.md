# E2E Test Infra: DataFlow Assistant (KNdataflow)

## Test Philosophy
- **Opaque-box, requirement-driven.** Zero dependency on implementation internals (`src/compiler`, `src/verifier`, `src/worker`, `src/edge` are never imported by `tests/e2e/**`). All tests interact through the rendered browser DOM, ARIA roles, file chooser, keyboard/mouse input, download artifacts, HTTP endpoints (`/api/plan`, `/api/suggest`), and Playwright network/media/viewport controls.
- **Methodology:** Category-Partition + Boundary Value Analysis (BVA) + Pairwise Combinatorial Testing + Real-World Workload Testing on `data_test_kaggle/`.
- **Dual-Track Tagging:**
  - `@baseline` tests (`tests/e2e/kndataflow.spec.ts` + invariant guards that apply immediately) pass on the current pre-M2/M3 codebase.
  - `@upgraded` tests (tagged alongside `@tier1`, `@tier2`, `@tier3`, `@tier4`) target M2/M3 upgraded features (Welcome Studio, Motion system, Commercial `DataGrid`, Bilingual NL & Formula Studio, DuckDB Columnar Verifier, live `/api/plan` & `/api/suggest`) and execute sequentially in Final Milestone Phase 1 (`M5`).

## Feature Inventory (All 16 PROJECT.md Features)
| # | Feature | Source | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---|---------|--------|-------:|-------:|-------:|-------:|
| 1 | `DF-R01` Offline & Zero External Assets | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 2 | `DF-R02` 4-Gate Ingestion & Scientific/Missing Inference | `PROJECT.md` / `requirements.md` | 5 | 8 | ✓ | ✓ |
| 3 | `DF-R03` Canonical Fidelity, Health Score & Lineage | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 4 | `DF-R04` Draft, Preview, Ambiguity & Approval Gate | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 5 | `DF-R05` 9 Allowlist Ops & Bilingual NL + `create_calculated_column` | `PROJECT.md` / `R3` | 5 | 6 | ✓ | ✓ |
| 6 | `DF-R06` Independent Verifier & Export Gate | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 7 | `DF-R07` 6-Family Analytics Dashboard | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 8 | `DF-R08` Bounded Preview (`<=1,000`) vs Full Export + Quarantine | `PROJECT.md` / `requirements.md` | 5 | 6 | ✓ | ✓ |
| 9 | `DF-R09` Versioned Local Recipes & Blueprints | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 10 | `DF-R10` Privacy-Safe Edge AI (`/api/plan`, `/api/suggest`) & Fallback | `PROJECT.md` / `R3` | 5 | 7 | ✓ | ✓ |
| 11 | `DF-R11` Worker Fencing, Cancel, Reset & Prefix Cache | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 12 | `DF-R12` Bilingual VI/EN, Dual Theme, A11y & Scope Clarity | `PROJECT.md` / `requirements.md` | 5 | 5 | ✓ | ✓ |
| 13 | `R2-Intro` Intro & First-Run Welcome Studio | `PROJECT.md` / `R2` | 5 | 5 | ✓ | ✓ |
| 14 | `R2-Motion` Smooth Transitions, Animations & Transformations | `PROJECT.md` / `R2` | 5 | 5 | ✓ | ✓ |
| 15 | `R2-Grid` Commercial-Grade Data Display Table (`DataGrid.tsx`) | `PROJECT.md` / `R2` | 5 | 5 | ✓ | ✓ |
| 16 | `R4-Bench` >=10 Rounds Multi-Member Execution & 10-Tool Comparison | `PROJECT.md` / `R4` | 5 | 5 | ✓ | ✓ |
| **Total** | **16 Features** | | **80** | **87** | **16** | **16** |

## Test Architecture
- **Test Runner:** Playwright (`playwright.config.ts`, `@playwright/test`, `baseURL: http://localhost:5173`, `webServer: npm run dev`).
  - Baseline verification (pre-M2/M3): `npx playwright test --grep-invert "@upgraded"`
  - Final Milestone Phase 1 sequential tiers:
    - Tier 1: `npx playwright test --grep "@tier1"`
    - Tier 2: `npx playwright test --grep "@tier2"`
    - Tier 3: `npx playwright test --grep "@tier3"`
    - Tier 4: `npx playwright test --grep "@tier4"`
  - Full suite: `npm run test:e2e`
- **Pass/Fail Semantics:**
  - Every Playwright assertion checks observable DOM/ARIA state, computed CSS tokens/bounds, network request logs, console/page errors (`0` uncaught errors), or parsed downloaded CSV/XLSX/HTML files.
  - Strict TypeScript (`npm run typecheck`), Biome formatting/lint (`npm run lint`, tabs + double quotes + sorted imports), and `npm run arch:check` must exit `0`.
  - All exports in `tests/e2e/helpers/*.ts` are consumed by `tests/e2e/*.spec.ts` (`knip` clean).
- **Kaggle Fixture Extraction Strategy (`tests/e2e/helpers/kaggle-fixtures.ts`):**
  - Checks `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\kaggle_unpacked\` first for pre-unpacked CSVs.
  - If an entry is not yet unpacked, stream-extracts only the requested CSV entry from `data_test_kaggle/*.zip` using `fflate` (`Unzip` + `UnzipInflate` / `unzipSync`) into `C:\Users\knguy\.gemini\antigravity\brain\7d6f4c2c-e0f4-4029-816b-50aad3cc45c1\scratch\kaggle_unpacked\` (zero new `package.json` dependencies).
  - Retains `data_test_kaggle/credits.csv.zip` (22 B), `data_test_kaggle/movies_metadata.csv.zip` (22 B), and extracted/simulated `>200 MiB` / `>20M` cell files (`game_lineups.csv`, `appearances.csv`) as Gate-1 rejection fixtures.
- **Directory Layout (`tests/e2e/`):**
  - `tests/e2e/kndataflow.spec.ts` — Preserved `@baseline` E2E regression tests (`T01+T05+T08+T09+T14+T21`, `5-Round Visual Flow Studio`).
  - `tests/e2e/helpers/kaggle-fixtures.ts` — On-demand `fflate` Kaggle extractor, Gate-1 malformed/BOM/XLSX/JSON/canary fixture builders, and CSV/XLSX/HTML download readers.
  - `tests/e2e/helpers/ui-locators.ts` — Preserved `data-testid`s + resilient ARIA/role selectors for M2/M3 surfaces, viewport/overflow/reduced-motion/network-audit helpers.
  - `tests/e2e/intro-motion-grid.spec.ts` — `R2-Intro`, `R2-Motion`, `R2-Grid`, `DF-R12` (Welcome Studio, 4 sample cards, Blueprint mini-DAG, Stage-1 NL bar, GPU motion tokens & `prefers-reduced-motion`, virtualized `DataGrid`, sticky `#rid`, portal `⋮` menu, `Columns` picker, `Column View`, `Shift+V`, ARIA grid nav, `1440x900` & `390x844` 0-overflow).
  - `tests/e2e/ingestion-fidelity-verifier.spec.ts` — `DF-R01`, `DF-R02`, `DF-R03`, `DF-R04`, `DF-R06`, `DF-R08`, `DF-R11` (offline-after-init, 4-gate CSV/XLSX/JSON + Gate-1 rejections, `1.01e-06` & `N/A`/`NULL`, `TXT05` leading zeros, `unavailable` Health Score, `<=32` steps, `INVALIDATE_DRAFT`, `APPROVE` TTL/single-use, Verifier export gate, bounded preview vs full CSV/XLSX/HTML + Rejected Rows, `CANCEL`/`RESET`).
  - `tests/e2e/kaggle-nl-calc.spec.ts` — `DF-R05`, `R4-Bench`, Tier 4 Kaggle workloads (`K-01`..`K-13`, `NL-01`..`NL-10`, Safe Formula Studio `/` picker, Disambiguation Chips, DuckDB columnar `>=5 MiB` parity, `0`-installment `#CALC!`, negative values, `product_category_name_translation.csv` BOM, Gate-1 Kaggle `.zip`/`>200 MiB`/`>20M` cells).
  - `tests/e2e/edge-ai-invariants.spec.ts` — `DF-R07`, `DF-R09`, `DF-R10` (AI Consent `p1..p40` canary verification, `/api/plan` & `/api/suggest` `OUTLIER`/`PLAN_CHANGE`, cache-before-rate-limit, `429`/`503`/`504`/offline local fallback, 6-family Dashboard `ViewFilterSpec`, Versioned Recipes IndexedDB/RAM fallback & rebinding).

## Real-World Application Scenarios (Tier 4)
| # | Scenario | Dataset (`data_test_kaggle`) | Features Exercised | Exact Oracle Highlights |
|---|---|---|---|---|
| 1 | `K-01` (`NL-01`, `NL-02`) | `retail_sales_dataset.csv` (`1,000` rows, memory) | `R2-Intro`, `DF-R05`, `DF-R04`, `DF-R06`, `DF-R08` | `Quantity * Price per Unit == Total Amount` (0 mismatches); `Doanh_thu` Row 1=`150.00`, Row 2=`1000.00`; `Product Category` sums (`143515`, `155580`, `156905`); `tax` + `Age >= 30` -> `749` rows. |
| 2 | `K-02` (`NL-03`) | `Titanic-Dataset.csv` (`891` rows, memory) | `DF-R05`, `DF-R03`, `DF-R07`, `DF-R08` | `Quy_mo_gia_dinh = SibSp + Parch + 1` Row 1=`2.00`, Row 2=`2.00`; `fill_missing(Age, median)` fills `177` cells with `28`; `Fare` `116` Tukey outliers (`KEEP`). |
| 3 | `K-03` | `amazon.csv` (`1,465` rows, memory) | `DF-R02`, `DF-R05`, `R2-Grid`, `DF-R08` | Currency `₹399`/`₹1,099` -> `savings = 700.00`; pipe `category` split `"Computers&Accessories"`; Row 1280 `rating="|"` flagged; preview `1,000` vs full `1,465` export. |
| 4 | `K-04` (`NL-09`) | `train.csv` (`9,800` rows, memory) | `DF-R02`, `DF-R04`, `DF-R05`, `DF-R08` | `Order ID` split `"-"` -> `"CA"`; `Order Date` DMY `"08/11/2017"` -> `"2017-11-08"`; `11` missing `Postal Code`; `1,145` `Sales` outliers; full `9,800` export. |
| 5 | `K-05` | `healthcare-dataset-stroke-data.csv` (`5,110` rows, memory) | `DF-R02`, `DF-R03`, `DF-R05`, `DF-R08` | `bmi` inferred `decimal` despite `201` `"N/A"` (`SCH04`); `fill_missing(bmi, median)` -> `28.1`; full `5,110` export. |
| 6 | `K-06` (`NL-04`) | `olist_order_items_dataset.csv` (`112,650` rows, DuckDB) | `DF-R05`, `DF-R06`, `DF-R08`, `DF-R11` | `total_cost` Row 1=`72.19`, Row 2=`259.83`; `freight_pct` Row 1=`0.23`, Row 2=`0.08`; Independent Columnar Verifier; full `112,650` export (>50k). |
| 7 | `K-07` (`NL-08`) | `olist_order_payments_dataset.csv` (`103,886` rows, DuckDB) | `DF-R05`, `DF-R06`, `DF-R08` | `99.33 / 8` -> `12.42`; `2` zero-installment rows emit `#CALC!` (`FX06`/`NUM08`) in both DuckDB and memory subset; full `103,886` export. |
| 8 | `K-08` | `olist_customers_dataset.csv` (`99,441` rows, DuckDB) | `DF-R03`, `R2-Grid`, `DF-R08` | `23,995` leading-zero ZIPs (`09790`, `01151`) keep `TXT05` Lock and export as XLSX string (`t="s"`) across `99,441` rows. |
| 9 | `K-09` (`NL-05`) | `hotel_bookings.csv` (`119,390` rows, 32 cols, DuckDB) | `DF-R02`, `DF-R05`, `DF-R08`, `R2-Grid` | `deduplicate` removes `31,994` (`-> 87,396`) with SQL anti-join Rejected Rows; `Tong_dem` Row 1=`0.00`; `adr >= 0` drops 1 (`-6.38`) -> `87,395` rows; virtualized 32-col grid. |
| 10 | `K-10` (`NL-06`) | `healthcare_dataset.csv` (`55,500` rows, DuckDB) | `DF-R05`, `DF-R06`, `DF-R08` | `"Bobby JacksOn"` -> `"Bobby Jackson"`; dedup removes `534` (`-> 54,966`); `Billing Amount >= 0` drops `106` -> `54,860` verified rows. |
| 11 | `K-11` (`NL-07`) | `dataset.csv` (`114,000` rows, DuckDB) | `DF-R02`, `DF-R03`, `DF-R05` | Empty `[0]` header (`SCH01`); `22,169` scientific notation (`1.01e-06`) inferred `decimal`; `"cho tất cả dòng"` does NOT hijack; `Thoi_luong_giay` Row 1=`230.67`, Row 2=`149.61`. |
| 12 | `K-12` (`NL-10`) | `hotel_bookings.csv` / canary schemas | `DF-R10`, `DF-R04`, `DF-R05` | `p1..p40` only (`0` PII/raw labels/values), cache-before-rate-limit, primary->fallback `<12s`, `429`/`503`/`504`/offline -> `local_fallback`. |
| 13 | `K-13` | `credits.csv.zip`, `movies_metadata.csv.zip`, `game_lineups.csv`, `appearances.csv`, `product_category_name_translation.csv` | `DF-R02`, `DF-R03` | 22 B empty zips & `>200 MiB` / `>20M` cells rejected at Gate 1 (`IMP01`/`IMP03`/`IMP04`); UTF-8 BOM stripped (`71` rows). |
| 14 | `K-14` (`UX-Intro`) | Welcome Studio (`1440x900` & `390x844`) | `R2-Intro`, `DF-R12` | 2-path hero, 4 sample cards, interactive Blueprint mini-DAG, Stage-1 NL Goal Bar, locked Stage 2–4 hints, `0` overflow. |
| 15 | `K-15` (`UX-Motion`) | Stage switches, Flow Canvas, `CANCEL` | `R2-Motion`, `DF-R11` | GPU tokens, `@keyframes`, preserved tab state, smooth `fitView`, epoch-fenced animations clear on cancel, `prefers-reduced-motion`. |
| 16 | `K-16` (`UX-Grid`) | `F04` + `hotel_bookings.csv` + NDV/Drawer | `R2-Grid`, `DF-R12` | `@tanstack/react-virtual` (`<80` DOM rows), sticky `#rid`, `tabular-nums`, portal `⋮` unclipped on 4-row `F04`, `Escape` dismiss, `Columns` picker, `Shift+V`, ARIA grid nav, `--bg-row-hover`. |

## Coverage Thresholds
- **Tier 1:** `>= 5` isolated tests per feature (`80` total across 16 features)
- **Tier 2:** `>= 5` boundary & corner cases per feature (`87` total across 16 features)
- **Tier 3:** `16` pairwise cross-feature integration journeys
- **Tier 4:** `16` real-world Kaggle & Playwright UX scenarios (covering `T-K01`..`T-K08`, `NL-01`..`NL-10`, and `R2-Intro` / `R2-Motion` / `R2-Grid`)
- **Total:** `199` mapped test cases (exceeds minimum `11 × 16 + max(5, 16 ÷ 2) = 184`).