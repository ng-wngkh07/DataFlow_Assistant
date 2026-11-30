# Tài liệu Bàn giao Tiến độ — KNdataflow Production Overhaul & 10-Tool Benchmark

**Ngày lưu checkpoint:** 2026-11-30  
**Workspace:** `c:\Chuyên ngành\Python\DataFlow_Assistant\DataFlow_Assistant` (branch `main`)  
**Trạng thái kiểm tra tại thời điểm bàn giao (`npm run validate`):**
- `tsc --noEmit` (TypeScript strict): **PASS** (`0` lỗi)
- `biome check src tests`: **PASS** (`78` file, `0` error, `0` warning)
- `depcruise src --config dependency-cruiser.cjs`: **PASS** (`70` module, `184` phụ thuộc, `0` vi phạm)
- `vitest run`: **PASS** (**17/17 file, 59/59 tests**)

---

## 1. Tài liệu Kiến trúc & Kế hoạch Tổng thể Đã Lưu trong Repo

Các tài liệu nghiên cứu và quy hoạch từ Phase 0 của đội ngũ đã được sao chép vào thư mục `docs/delivery/handover/` để người nhận bàn giao (hoặc phiên AI mới) sử dụng trực tiếp mà không phụ thuộc bộ nhớ phiên cũ:

1. [PROJECT.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover/PROJECT.md) — Kiến trúc tổng thể, bảng ánh xạ 16 tính năng (`DF-R01`–`DF-R12`, `R2-Intro`, `R2-Motion`, `R2-Grid`, `R4-Bench`), lộ trình 6 cột mốc (`M1`–`M5` + `E2E`) và hợp đồng giao tiếp giữa các module.
2. [10_TOOLS_SYNTHESIS.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover/10_TOOLS_SYNTHESIS.md) — Báo cáo tổng hợp & tự phản biện chéo 10 công cụ tham chiếu (`n8n`, `Mage.ai`, `Dify.ai`, `Windmill`, `Dagster`, `Dataiku DSS`, `Kestra`, `Prefect`, `dbt Cloud`, `Pipedream`) kèm thang điểm 100 điểm (mục tiêu `>= 92.0/100`).
3. [TEST_INFRA.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover/TEST_INFRA.md) — Thiết kế bộ kiểm thử Playwright 4 tầng (`199` ca ánh xạ `DF-R01`–`DF-R12` và `data_test_kaggle/`).

---

## 2. Những gì ĐÃ HOÀN THÀNH

### Phase 0 — Khảo sát & Nghiên cứu 10 Công cụ
- Hoàn tất khảo sát codebase, đặc tả và dữ liệu `data_test_kaggle/`.
- Hoàn tất báo cáo 10 công cụ + 3 vòng tự phản biện chéo (`UI/Table`, `NL/Backend`, `Compliance/Rubric`), chốt `PROJECT.md` và `10_TOOLS_SYNTHESIS.md`.

### Milestone M1 — Đồng bộ Đặc tả & Chuẩn bị Fixture Kaggle (**PASS**)
- Cập nhật đồng bộ 15 tài liệu đặc tả/hợp đồng (`README.md`, `docs/product/requirements.md`, `docs/contracts/interfaces.md`, `docs/contracts/worker-protocol.md`, `docs/algorithms/*.md`, `docs/quality/acceptance.md`, `.agents/skills/kndataflow-core-guardrails/SKILL.md`).
- Giải nén kiểm chứng 32 file CSV từ `data_test_kaggle/*.zip` (giữ nguyên các file `.zip` / `22 B` / `> 200 MiB` làm fixture test chặn Gate 1).
- **Chú ý cho người nhận bàn giao:** Thư mục `data_test_kaggle/` được đưa vào `.gitignore` (do chứa file > 100 MB vượt giới hạn GitHub). Tải toàn bộ bộ dữ liệu `data_test_kaggle/` từ Google Drive tại: https://drive.google.com/drive/folders/1dzO9BtIKai9k0nvXq1eHTAAediTIcA_G?usp=sharing và đặt vào thư mục gốc repo (`data_test_kaggle/`) trước khi chạy E2E và các vòng M4.

### Nhánh E2E (Viết xong bộ Playwright 4 tầng — chờ chạy chốt sau M3)
- Đã viết 4 bộ E2E mới trong `tests/e2e/`:
  - `tests/e2e/intro-motion-grid.spec.ts`
  - `tests/e2e/kaggle-nl-calc.spec.ts`
  - `tests/e2e/ingestion-fidelity-verifier.spec.ts`
  - `tests/e2e/edge-ai-invariants.spec.ts`
- Kèm helpers: `tests/e2e/helpers/ui-locators.ts`, `tests/e2e/helpers/kaggle-fixtures.ts`.

### Milestone M2-A — Lõi NL, Tạo biến mới & Suy luận CSV (**PASS**)
- `src/domain/column-matcher.ts` — Khớp tên cột song ngữ VI/EN (bỏ dấu + từ đồng nghĩa).
- `src/domain/formula-parser.ts` — Bộ phân tích biểu thức công thức đệ quy (`FormulaExprAst`, hỗ trợ toán tử, ngoặc, `%` viết tắt, câu lệnh VI/EN tạo biến mới `create_calculated_column`).
- `src/domain/local-advisor.ts` — Nâng cấp bộ phân tích ý định tự nhiên, tránh auto-clean cướp quyền khi có công thức/phép toán tường minh, bổ sung `DisambiguationItem[]`.
- `src/adapters/csv.ts` — Hỗ trợ nhận diện số ký hiệu khoa học (`1.01e-06`) và token thiếu.
- Bộ test mới đã PASS: `tests/unit/m2a-formula-parser.test.ts` (7 tests), `tests/unit/m2a-nl-advisor.test.ts` (9 tests), `tests/unit/m2a-csv-inference.test.ts` (4 tests), `tests/property/m2a-invariants.test.ts` (5 tests).

---

## 3. Những gì CÒN LẠI CẦN LÀM TIẾP

1. **Hoàn tất Milestone M2 (M2-B & M2-C):**
   - **M2-B (Planner, Worker & DuckDB Columnar Parity):**
     - Đồng bộ `create_calculated_column` / `derive_formula_check` (`#CALC!`, làm tròn `scale`, `inferredRole: "metric"`), `aggregate_group` (`${agg}_${measureColumnId}`), xuất đủ 100% dòng CSV/XLSX (bỏ giới hạn 50k ở columnar XLSX), SQL anti-join Split-Quarantine (`Rejected Rows`).
     - Bảo đảm `Independent Verifier` chạy bắt buộc và chặn xuất ở cả `canonical_memory` lẫn `duckdb_columnar`.
     - Sửa đồng bộ hợp đồng chính xác nhỏ ở `docs/contracts/interfaces.md` và `worker-protocol.md` (ghi chú từ Challenger M1).
   - **M2-C (Edge AI & Providers):**
     - Tạo `src/edge/providers.ts` (`GeminiProviderAdapter` dùng `responseSchema` → `GroqLlamaProviderAdapter` dùng `json_schema` trong tổng deadline `12s`, strip markdown fences trước Zod `.strict()`).
     - Cập nhật `src/edge/gateway.ts`: chạy `readCache` **trước** `checkRateLimit`; hỗ trợ `formulaSpec` trong `PLAN_STRUCTURED_JSON_SCHEMA` và nhánh `PLAN_CHANGE` trong `dispatchSuggest`.
     - Bổ sung middleware `/api/plan` & `/api/suggest` trong `vite.config.ts` để test thật ở dev/preview.

2. **Milestone M3 — Tái thiết kế Toàn diện Giao diện UI/UX (`src/workspace/`):**
   - **Intro (`ImportStage.tsx`):** Welcome Studio 2 nhánh kiểu Dify, 4 thẻ dữ liệu mẫu offline theo miền nghiệp vụ, mini-DAG Blueprint tương tác kiểu Kestra, thanh nhập mục tiêu NL ngay từ Chặng 1, hiển thị rõ trạng thái khóa Chặng 2–4.
   - **Hiệu ứng & Chuyển cảnh (`styles.css`, `App.tsx`, `PlanStage.tsx`):** Motion tokens (`120/180/260ms`), `@keyframes`, giữ state tab, thanh stepper có animation, Dagre smooth `fitView`, skeleton chống giật layout (CLS), hỗ trợ `prefers-reduced-motion`.
   - **Bảng dữ liệu thương mại (`DataGrid.tsx`):** Nâng cấp lên `@tanstack/react-table` + `@tanstack/react-virtual` (cả 2 thư viện đã cài sẵn trong `package.json`), cột `#rid` sticky, resize/sort cột, `tabular-nums`, thanh sức khỏe 3 màu Dataiku + menu `⋮` render qua Portal (đóng bằng `Escape`/click ngoài), chọn cột hiển thị (`Columns`), `Shift+V` soi ô chi tiết, điều hướng bàn phím `role="grid"`.
   - **Formula Studio & NDV (`StepInspector.tsx`, `NodeDetailsModal.tsx`):** Safe Formula Studio trực quan cho `create_calculated_column` + đấu nối live `/api/plan` và `/api/suggest` với fallback cục bộ 0-token.

3. **Milestone M4 — 10 Vòng Kiểm thử, Đối chiếu & Tối ưu trên `data_test_kaggle/`:**
   - Chạy lần lượt 10 vòng kiểm thử thực tế trên `data_test_kaggle/` (`T-K01`..`T-K08`, `NL-01`..`NL-10`), chấm điểm theo rubric 100 điểm đối chiếu với 10 công cụ tham chiếu, ghi nhận ưu/nhược/tiến bộ từng vòng (lặp lại bước thu thập nếu vòng sau không tốt hơn vòng trước) cho tới khi đạt `>= 92.0 / 100`.

4. **Milestone M5 — Nghiệm thu Cuối & Cổng Repo:**
   - Chạy đạt 100% 4 tầng E2E trong `tests/e2e/` + kiểm tra đối kháng (Tier 5) + rà soát toàn dự án.
   - Chốt toàn bộ cổng: `npm run format && npm run validate && npm run build && npm run test:e2e`.

---

## 4. Prompt Bàn giao Sẵn dùng (Copy gửi cho người tiếp nhận / phiên AI mới)

> Hãy đọc [handover-teamwork-overhaul.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover-teamwork-overhaul.md), [PROJECT.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover/PROJECT.md), [10_TOOLS_SYNTHESIS.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover/10_TOOLS_SYNTHESIS.md) và [TEST_INFRA.md](file:///c:/Chuy%C3%AAn%20ng%C3%A0nh/Python/DataFlow_Assistant/DataFlow_Assistant/docs/delivery/handover/TEST_INFRA.md).  
> M1 và M2-A đã hoàn tất (`npm run validate` đang PASS 59/59 tests). Hãy tiếp tục triển khai nối tiếp từ **M2-B/C → M3 (UI Intro, Motion, TanStack DataGrid, Safe Formula Studio) → M4 (10 vòng kiểm thử & đối chiếu 10 công cụ trên `data_test_kaggle/`) → M5 (Pass toàn bộ `tests/e2e/` và `npm run format && npm run validate && npm run build && npm run test:e2e`)**, tuyệt đối giữ vững các bất biến `DF-R01`–`DF-R12` và `depcruise` = 0 vi phạm.
