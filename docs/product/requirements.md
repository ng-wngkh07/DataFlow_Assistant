# Đặc tả kỹ thuật DataFlow Assistant

Đặc tả chuẩn để triển khai KNdataflow v1, dựa trên [báo cáo định hướng ngày 29/11/2026](../../KNdataflow_Bao_Cao_San_Pham_Chi_Tiet.md). [README](../../README.md) giới thiệu ứng dụng và trạng thái dự án. [Workflow tổng thể](data-quality-workflow.md) dẫn đến thuật toán, hợp đồng và ca nghiệm thu theo từng công đoạn.

## 1. Phạm vi, đầu vào và đầu ra

DF-DOC01 mở thêm [nhánh tài liệu và ảnh](../algorithms/document-review.md). Cam kết ngoại tuyến áp dụng cho bảng tại máy. OCR máy chủ, đánh giá đoạn trích, gợi ý AI và đồng bộ riêng cần lựa chọn rõ ràng theo từng phạm vi chia sẻ. Không nhận tệp ZIP độc lập.

Ứng dụng web Live URL dành cho người làm việc với bảng bán hàng, CRM, marketing, tài chính, kho và bảng tổng quát. Một lần nhập xử lý một bảng từ CSV UTF-8, một sheet hiển thị trong XLSX hoặc một mảng đối tượng JSON. Hệ thống hướng dẫn xác định cách đọc, chẩn đoán, tạo workflow làm sạch, xem tác động, duyệt, thực thi, kiểm chứng, phân tích và tải kết quả. Nguồn luôn truy được đến tọa độ ban đầu trong phiên.

| ID | Yêu cầu bắt buộc |
|---|---|
| DF-R01 | App mở qua HTTPS. Mặc định chỉ dùng tài nguyên cùng nguồn. Ngoại lệ khi máy chủ bật DATAFLOW_WASM_CDN=1 chỉ cho phép một GET ẩn danh tới jsDelivr để tải bản DuckDB-WASM đã ghim lúc khởi tạo, kiểm SHA-256 trước khi dùng và dự phòng cùng nguồn. Sau khởi tạo, toàn bộ đường import tới export hoạt động trong trình duyệt khi ngắt mạng. File và bản ghi nguồn giữ tại máy. |
| DF-R02 | Bốn cổng nhập kiểm định dạng/ngân sách, bảng có dữ liệu, schema và kiểu/vai trò. Với lựa chọn mơ hồ, trả ngữ cảnh và điều kiện tiếp tục. |
| DF-R03 | Giữ snapshot bất biến, định danh dòng/cột, biểu diễn nguồn, chẩn đoán có locator và mẫu số. Hồ sơ ghi phần đã kiểm, chưa kiểm, loại theo chính sách. Người dùng xác nhận cột bắt buộc và kiểu đích theo cột. Xem trước và nhật ký hiển thị mã chẩn đoán theo bước cùng dòng nguồn liên quan, kể cả dòng đã lọc khỏi kết quả. |
| DF-R04 | Cho tạo và chỉnh draft, xem tác động, chọn cách xử lý mơ hồ và duyệt một plan cụ thể. Thu hồi grant khi dữ liệu, plan hoặc policy liên quan đổi. |
| DF-R05 | Chạy đúng chín thao tác nghiệp vụ được đăng ký, trong đó `load_data` là IMPORT. Quyền đọc/ghi, tập dòng, kiểu, thứ tự và schema của mỗi variant phải rõ. |
| DF-R06 | Kiểm chứng độc lập theo bước và lần đọc lại cuối. Chỉ run đã kiểm chứng có quyền xuất. Trạng thái kiểm chứng thực thi và chẩn đoán chất lượng hiển thị riêng. |
| DF-R07 | Dashboard hỗ trợ sáu họ biểu đồ, bộ lọc theo view, điều kiện dữ liệu, đơn vị, tổng số quan sát và giới hạn hiển thị. |
| DF-R08 | Preview hiển thị tối đa 1.000 dòng. CSV và XLSX chứa toàn bộ dòng đã xác minh theo schema và thứ tự của run. HTML là báo cáo độc lập dùng offline. |
| DF-R09 | Recipe có phiên bản, lưu tại máy, liên kết lại cột trên bảng mới, preview và duyệt lại. Storage lỗi có chế độ phiên. |
| DF-R10 | Local planner hoạt động với 0 lượt AI. PLAN/SUGGEST tùy chọn theo yêu cầu chủ động, xem đúng payload và đồng ý theo lượt. Mẫu danh mục chỉ theo phạm vi chia sẻ đã cho phép. |
| DF-R11 | Có giới hạn tài nguyên theo từng pha, tiến độ, hủy, phục hồi worker và rào chặn phản hồi cũ. Xác minh hỗ trợ trình duyệt, mức tải và thời gian bằng đo thực. |
| DF-R12 | Giao diện VI/EN, hai chủ đề, truy cập bằng bàn phím, trạng thái và lý do theo mã, phân trang cùng phạm vi chính xác. Reset thu hồi trạng thái gắn dữ liệu. |

## 2. Kiến trúc và vòng đời

React 19, TypeScript, Tailwind CSS và React Flow phục vụ workspace. Một Web Worker điều phối DuckDB-WASM cấu hình in-memory và parser cục bộ. Lựa chọn parser XLSX khởi điểm là SheetJS sau cổng OOXML có ngân sách, với điều kiện giữ được kiểu, lexeme cần thiết, công thức/cache và chặn giải nén ngoài phạm vi. V1 chạy một job dữ liệu nặng mỗi tab. Cấu hình WASM một luồng, tài nguyên engine/parser cùng nguồn, không tự tải extension. Các quyết định tương thích phiên bản được xác minh tại P0.

Worker sở hữu snapshot, hồ sơ, preview, stage và verified run cho **cả hai chế độ** `canonical_memory` và `duckdb_columnar` thông qua `WorkerScheduler` thống nhất (rào chặn `generation`, `epoch`, `revision`, `requestId`, `draftSeq`). Zod strict kiểm các điểm nối. Compiler thực thi bằng template hữu hạn với literal đã bind. Verifier dùng ngữ nghĩa tham chiếu độc lập (`blocking=true`) và đọc lại quan hệ thực tế trước khi commit staging nguyên tử (`on_commit` / `on_rollback`). UI giữ quyền truy cập File trong vòng đời phiên, xử lý thao tác người dùng, render DTO có giới hạn và thu hồi URL khi reset. IndexedDB giữ recipe và cache ứng viên đủ điều kiện. Static host và edge cùng origin, sử dụng cấu hình tải tài nguyên xác định và khóa provider phía edge.

Luồng chính là IMPORT → PROFILE → DRAFT → PREVIEW → APPROVE → RUN → VERIFY → VIEW/EXPORT. Ở chặng `IMPORT`, thanh mục tiêu ngôn ngữ tự nhiên Stage-1 (tùy chọn) lưu ngữ cảnh mục tiêu qua `PROFILE` vào `DRAFT`; mọi ứng viên từ Stage-1 NL, thao tác nhanh, editor, recipe hoặc AI đều đi qua đúng một validator, giải quyết mơ hồ tường minh (`DisambiguationItem[]`, không đoán ngầm cột đầu), preview và phê duyệt. Các bộ lọc view, trang và chart không sửa run. [Kiến trúc](../architecture/system-design.md) và [workflow tổng thể](data-quality-workflow.md) chỉ rõ chủ sở hữu và đường phục hồi.

## 3. Dữ liệu, định danh và quyền công bố

- **Snapshot.** Revision gắn với hash byte nguồn và cấu hình parser chuẩn hóa. Generation của worker và dataset epoch phân biệt vòng đời, kể cả khi nhập lại đúng file. `rid` tăng theo thứ tự bản ghi nguồn, `cN` ổn định theo schema, cột dẫn xuất có ID được cấp khi tạo draft. Locator gồm số record và dòng bắt đầu của CSV, sheet/tọa độ XLSX hoặc JSON Pointer.
- **Ô canonical.** Giữ các tag missing, null, blank, text, boolean, integer, decimal, date, timestamp và error cùng lexeme/format có bằng chứng. Excel formula/cache là metadata riêng. Decimal ở wire dùng chuỗi chính xác, mã có số 0 đầu giữ kiểu text khi có bằng chứng nguồn. Chuỗi như `N/A` chỉ thành missing khi policy của cột xác nhận.
- **Policy.** Ghim version registry, alias, parser, locale, kiểu, khóa, đơn vị, ngày tham chiếu, làm tròn và quy tắc nghiệp vụ. Suy luận từ mẫu gợi ý binding và vai trò. Các phép đổi dữ liệu dùng policy đã xác nhận và quét phạm vi liên quan.
- **Plan và approval.** Plan v1 gồm tối đa 32 bước active, có thứ tự và variant strict. Empty plan xác minh identity. Digest bao gồm định dạng canonical có tag, giữ thứ tự mảng có ngữ nghĩa. Worker cấp approval một lần với TTL thử nghiệm 15 phút, gắn generation, epoch, revision, draftSeq, plan digest, policy digest và preview ID. Kết quả 0 dòng yêu cầu xác nhận riêng.
- **Run.** Manifest ghim generation, epoch, revision, plan/policy digest, schema có thứ tự, row count, audit và quyền xuất. Sử dụng `rid` làm danh tính và thứ tự nguồn. Từng grant/run bị ràng buộc với workspace hiện tại. Ở cả `canonical_memory` và `duckdb_columnar`, chỉ thực hiện `on_commit` (hoán đổi bảng tạm `stage_table` sang `working_table`) và publish sau khi Independent Verifier (`blocking=true`) xác nhận đủ và kiểm token hủy tại biên công bố; khi lỗi hoặc hủy thực thi `on_rollback`. [Giao thức worker](../contracts/worker-protocol.md) quy định envelope và trạng thái.
- **Ngân sách thử nghiệm.** Định tuyến hai tầng dưới `WorkerScheduler` thống nhất theo `BUDGET_LIMITS`: `canonical_memory` (`< 5 MiB` và `< 25.000` dòng) so với `duckdb_columnar` (`>= 5 MiB`, `>= 25.000` dòng hoặc định dạng Parquet / TSV / JSON lớn). Khi hỗ trợ OPFS (`navigator.storage.getDirectory`), `createLocalDuckDbRuntime` dùng file OPFS kèm fallback im lặng về `:memory:`. Trần cứng trước parse (`BUDGET_LIMITS`): CSV/Parquet tối đa 200 MiB, JSON tối đa 100 MiB, XLSX tối đa 25 MiB nén / 150 MiB giải nén thực / 2.000 entry, bảng tối đa 2.000.000 bản ghi, 200 cột, 20.000.000 ô logic, 16 KiB mỗi ô và 8 tầng JSON tính cả root. Áp đồng thời. Ngưỡng hỗ trợ chính thức do cổng P5 xác nhận.

## 4. Allowlist và thuật toán

| Thao tác nghiệp vụ | Đường thực thi | Phạm vi được phép |
|---|---|---|
| `load_data` | IMPORT | Tạo snapshot sau bốn cổng. |
| `remove_duplicates` | `deduplicate` | Nhóm exact toàn dòng hoặc khóa đầy đủ, giữ rid nguồn nhỏ nhất. Khóa thiếu giữ mặc định. |
| `handle_missing` | `fill_missing`, hoặc `filter_rows` với predicate riêng | Điền literal hoặc thống kê xác định từ tập dòng tại bước. Việc bỏ dòng cần preview và duyệt rõ. |
| `fix_data_type` | `normalize_date`, `parse_currency` | Biến đổi theo locale, kiểu, miền, đơn vị và làm tròn đã xác nhận. Gắn cờ và giữ giá trị sai trong v1. |
| `trim_and_case` | `trim_and_case` | Chọn NFC, trim, collapse, casing theo locale. Kiểm va chạm khóa. |
| `filter_rows` | `filter_rows` | Predicate typed theo ba trạng thái. Báo true/false/unknown và tác động xóa dòng. |
| `create_calculated_column` | `derive_formula_check` chế độ create | Phân tích ngôn ngữ tự nhiên VI/EN bằng parser đệ quy `FormulaExprAst` (hỗ trợ `%` shorthand, tách LHS/RHS, ID đích không va chạm `targetColumnId`, chip `DisambiguationItem` khi mơ hồ, không đoán ngầm cột đầu); chỉ ghi cột đích mới (`metric`), đồng nhất `#CALC!` / `FX06` khi chia 0. Chế độ `check` chỉ tạo chẩn đoán đọc, không sửa ô hay sinh cột mới. |
| `extract_code_pattern` | `extract_code_pattern` | Mẫu hữu hạn, tạo cột mới và giữ cột nguồn. |
| `group_and_aggregate` | `aggregate_group` | Tạo view phân tích với khóa, độ đo, tập dòng và đơn vị xác định. |
| `standardize_categories` | `standardize_categories` | Gom cụm / chuẩn hóa giá trị phân loại theo khóa hoặc bảng ánh xạ tường minh. |
| `winsorize_outliers` | `winsorize_outliers` | Cắt biên ngoại lệ số theo ngưỡng trên/dưới xác định (`scale`, `half_up`). |
| `split_column` | `split_column` | Tách cột văn bản theo dấu phân cách hữu hạn sang cột đích mới. |
| `lookup_join` | `lookup_join` | Nối trái xác định với bảng tham chiếu phụ và gắn cờ `ORPHAN`/`MATCHED`. |
| `mask_pii` | `mask_pii` | Ẩn danh / che một phần / băm SHA-256 PII (`redact`, `partial_mask`, `hash_sha256`). |

`rename_column` là quyền đổi metadata của editor, giữ ID và vị trí cột. Tổng cộng 15 `PlanOp` được allowlist chặt trên Zod `.strict()`. Hồ sơ gộp các phép đọc tương thích, dùng grouping exact, phân vị và đồ thị công thức khi cần. Planner xây DAG từ phụ thuộc cột và tập dòng. Preview áp chuỗi trên nguồn bất biến, tính tác động chính xác trên phạm vi đầy đủ, dùng mẫu giới hạn (`<= 1.000` dòng) để hiển thị. Compiler chạy stage mới theo thứ tự duyệt và dùng `CompoundCachePolicy` prefix checkpoints gắn `(generation, epoch, revision, policyDigest, prefixPlanDigest)`. Verifier ở `duckdb_columnar` chạy 2-pass bounded-page streaming lên tới `BUDGET_LIMITS.maxLogicalCells` (`20.000.000` ô, không cắt ở ngưỡng 500k ô) và vẫn giữ kiểm chứng chính xác 100% (`blocking=true`). Export hỗ trợ CSV UTF-8 BOM, XLSX values-only, JSON, HTML offline, Apache Parquet (`duckdb_columnar` & `canonical_memory`), SQL DuckDB (`.sql` qua `compilePlanToDuckDbSql`), và Split-Quarantine CSV.

## 5. Mở rộng thương mại (Hướng B: CLI, MCP, License & Edge BYOK)

- **DF-R01 và DF-R08.** Khi nhập hoặc xuất Parquet, DuckDB chỉ được lấy extension từ cùng origin của ứng dụng. Bản phát hành phải chứa đủ hai bản EH và MVP đã kiểm SHA-256. Nếu thiếu extension, báo lỗi tại thao tác tương ứng và giữ nguyên quyền xuất của các định dạng khác.
- **DF-R06.** Sau khi đối chiếu toàn bộ dữ liệu, đánh giá Quality Gate trên kết quả còn lại. Một run đúng theo kế hoạch vẫn có thể còn dữ liệu nguy hiểm. CLI phải trả mã 2 khi có lỗi chất lượng và người gọi bật `--fail-on-gate`. Mã 3 có nghĩa là không có kết quả đã kiểm chứng để xuất.

- **Headless CLI (`kndf` tại `src/cli/index.ts`):** Chạy trọn vẹn `inspect`, `run`, `batch`, `sql`, `recipes list` ngoài trình duyệt qua `importUniversalBytes` → `rebindRecipeToColumns` → `validateAndNormalizePlan` → `executePlanStep` → `verifyStageReadback` (`blocking=true`) → `evaluateQualityGate`, xuất CSV/XLSX/JSON/HTML/SQL, HTML audit, quarantined CSV và manifest SHA-256 chống giả mạo (`kndf.audit.v1`), kèm exit code riêng cho lỗi gate (`2`) và lỗi verifier (`3`).
- **Deterministic MCP Server (`kndf-mcp` tại `src/mcp/server.ts`):** JSON-RPC 2.0 qua stdio bị giam chặt trong `--root <dir>` (`fs.realpathSync`), quét prompt-injection và không trả raw table rows qua 5 tool: `kndf_inspect_dataset`, `kndf_list_recipes`, `kndf_preview_recipe`, `kndf_run_verified_recipe`, `kndf_export_sql`.
- **Offline Ed25519 License & Vertical Packs:** `src/domain/license.ts` xác thực token Ed25519 hoàn toàn offline qua WebCrypto (`community | pro | team`); `CURATED_RECIPE_CATALOG` bổ sung vertical packs `ecommerce` và `compliance` (`mask_pii`).
- **Edge BYOK & OCR Sidecar:** `AiGatewayService` hỗ trợ `GatewayCacheStore`/`GatewayRateLimitStore` gắn ngoài (Cloudflare KV/Redis/D1), `byokProvider` không ghi log hay lưu cache chung, `createPortableEdgeFetchHandler` chuẩn Fetch API, và route loopback `/api/bridge/local-ocr/*` tách rời hoàn toàn.

## 5. Chất lượng, kết quả và trải nghiệm

Điểm sức khỏe là chỉ số tham khảo về độ đầy đủ, duy nhất, hợp lệ và nhất quán, với trọng số khởi điểm 30/25/30/15. Mẫu số 0 cho trạng thái unavailable. Điểm gốc và điểm cùng tập dòng giữ lại đi cùng tỷ lệ loại. Người dùng truy được bộ đếm và hàng hoặc ô liên quan. Thống kê ngoại lệ hiển thị phân vị, ngưỡng và ảnh hưởng, mặc định giữ. Việc áp filter cần duyệt.

Không gian làm việc đi qua bốn chặng Nhập và khám phá, Quy trình, Kết quả, Xuất. Màn hình đầu có vùng nạp CSV/XLSX/JSON, bốn lựa chọn dữ liệu mẫu offline, hướng dẫn chạy quy trình mẫu qua từng bước và ô mục tiêu tự nhiên tùy chọn. Workbench đặt công cụ tạo bước cạnh canvas, đặt bản xem trước và bộ kiểm tra bên dưới. Chi tiết bước giữ ba vùng Input, Config và Output, chuyển sang từng vùng trên màn hình hẹp. Bảng giữ RID, định dạng số, trạng thái chất lượng, chọn cột, lineage và điều hướng bàn phím. Hỗ trợ VI/EN, chủ đề sáng/tối và tùy chọn giảm chuyển động. [Đối chiếu UI/UX](../delivery/frontend-redesign.md) ghi nguồn tham khảo và quyết định triển khai.

Sau khi kiểm chứng, Kết quả mở nhật ký lần chạy và cho lọc theo bước. Bảng đã kiểm chứng, bảng tổng hợp và dashboard nằm ở các tab riêng. Dashboard có line/area, bar, donut/pie, grouped/stacked, histogram và scatter. CSV UTF-8 BOM, XLSX values-only bảo toàn ID dạng text (đủ 100% số dòng đã kiểm chứng), HTML đóng gói tài nguyên và payload báo cáo an toàn trong một file. CSV/XLSX xuất dữ liệu sạch theo run, ghi thông tin định dạng và các trạng thái nguồn có giới hạn biểu diễn. Recipe có phiên bản, tham số chung hoặc slot, được bind lại và duyệt khi dùng trên bảng mới.

## 6. AI và quyền chia sẻ

POST `/api/plan` hỗ trợ `AiGoalEnumSchema` đầy đủ (bao gồm `create_calculated_column` với `formulaSpec` tùy chọn dùng alias `p1..p40`, `extract_code_pattern`, `group_and_aggregate`, `filter_rows`, `rename_column`) trong một request logic. POST `/api/suggest` hỗ trợ hai nhánh `OUTLIER` và `PLAN_CHANGE` với schema phân biệt chặt chẽ sau consent. Điều hướng editor, micro-profiling, outlier preview và thực thi luôn ở máy. Prompt VI/EN được chuyển cục bộ sang intent hữu hạn và `FormulaExprAst`. Tên file, nhãn gốc, prompt nguyên văn, giá trị ô tùy ý, PII và phân phối chính xác giữ tại máy.

Mẫu danh mục tùy chọn dùng token đại diện trong danh mục công khai do ứng dụng đăng ký. Xếp theo tần suất, dừng khi bao phủ ít nhất 95% số dòng không thiếu hoặc đủ 25 token/cột. Hiển thị coverage thực, xem chính xác payload và cho bỏ phần danh mục. Alias và giá trị hiếm vẫn được xét trên toàn phạm vi tại máy. Lượt hỏi AI đã xác nhận yêu cầu kết quả mới. Ưu tiên Gemini, sau đó Study-Agent MLX nội bộ nếu khả dụng. Quy tắc ngoại tuyến không được tính là mô hình. Xem [hợp đồng gateway](../contracts/interfaces.md).

## 7. Phát hành

[Kế hoạch](../delivery/implementation-plan.md) quy định ưu tiên, phụ thuộc và phạm vi từng đợt. [Hướng dẫn nghiệm thu](../quality/acceptance.md) là cổng phát hành theo môi trường thực. Đo theo trình duyệt, định dạng, kích thước và phần hỗ trợ đã công bố. Ghim version tài nguyên, registry, chính sách và gateway. Giữ danh sách lỗi tồn, bằng chứng và cách quay về bản asset/gateway tương thích.

### Lịch sử tệp đã xuất trên thiết bị

Khi người dùng mở tài khoản cục bộ, mỗi lần xuất CSV hoặc XLSX đã kiểm chứng lưu một bản có thể tải lại trong cùng trình duyệt và origin. Tên nguồn, tên tệp kết quả, thời điểm và nội dung được mã hóa trước khi ghi IndexedDB. Tài khoản có salt riêng và khóa phiên dẫn xuất từ mật khẩu bằng PBKDF2-SHA-256, 600.000 vòng. AES-GCM dùng IV ngẫu nhiên và xác thực loại bản ghi cùng định danh. Khóa chỉ nằm trong bộ nhớ. Khóa phiên đóng không gian dữ liệu đang mở. Người dùng ở chế độ khách vẫn có thể xử lý và tải tệp. Xóa dữ liệu trang, đổi trình duyệt hoặc quên mật khẩu ảnh hưởng khả năng tìm lại tệp. Tệp đã được người dùng tải ra thư mục Downloads chịu quyền truy cập của hệ điều hành.

## Làm sạch thể loại và tạo dashboard khi xuất

Bước extract_code_pattern với chiến lược json_dict_array đọc trường name và sinh cột dẫn xuất. Mỗi dòng phim giữ nguyên cột nguồn và doanh thu. Người dùng duyệt yêu cầu AI trước khi gửi. Tại bước xuất, đề xuất biểu đồ gắn với lần chạy đã kiểm chứng. Worker tính các chuỗi số liệu trong máy và đưa biểu đồ vào báo cáo HTML mở được ngoại tuyến.

### Đối chiếu, ngoại lệ và điều kiện xuất

- Người dùng có thể [đối chiếu bản trích với CSV hoặc XLSX](../algorithms/document-review.md) bằng cặp khóa và giá trị, tải bằng chứng cục bộ và xem ô neo ảnh. Không tự ghi đè giá trị khi khóa lặp, mơ hồ hoặc cần OCR.
- Kết quả lọc và loại trùng hiển thị nguyên nhân theo ngôn ngữ giao diện. CSV ngoại lệ luôn giữ mã máy đọc được và lời giải thích Việt, Anh. Không biến dòng bị loại theo quy tắc thành lỗi dữ liệu mặc định.
- Chế độ yêu cầu AI khi xuất là tùy chọn theo phiên. Người dùng xác nhận gửi schema của lần chạy đã kiểm chứng. Chỉ phản hồi AI hợp lệ cho đúng lần chạy, kế hoạch và chính sách mới mở xuất. Tạo biểu đồ bằng quy tắc không đủ. Khi bật, xử lý từng bảng thay cho tải hàng loạt. Không cam kết AI xác minh từng giá trị.
