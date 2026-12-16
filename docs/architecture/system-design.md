# Kiến trúc triển khai DataFlow Assistant

[Đặc tả chính](../product/requirements.md) quy định hành vi và phạm vi. Tài liệu này quy định ranh giới module, quyền sở hữu và cổng tích hợp.

```mermaid
flowchart TD
    UI["Workspace"] -->|Lệnh typed| W["Web Worker"]
    UI -->|Recipe và cache| L["IndexedDB"]
    W -->|Parse và quan hệ tạm| D["Parser và DuckDB-WASM"]
    W -->|Readback theo bước| V["Verifier độc lập"]
    W -->|Run đã kiểm chứng| O["View và writer"]
    UI -->|Payload đã consent| E["AI Gateway"]
    E -->|DTO giới hạn| P["AI Provider"]
    E -->|Ứng viên typed| UI
```

| Module | Sở hữu và ghi | Điểm nối để nhóm khác tích hợp |
|---|---|---|
| Workspace | Màn hình nhập (bốn bộ mẫu, hướng dẫn chạy mẫu, mục tiêu xử lý Stage-1 NL), 2+1 Docked Workbench, 3-Col NDV, bảng `DataGrid` ảo hóa (`@tanstack/react-table` + `@tanstack/react-virtual`), Safe Formula Studio, hệ chuyển động GPU rào chặn theo epoch, lịch sử draft và URL tải | File/lệnh sang worker, DTO phân trang trở về; gọi `/api/plan` và `/api/suggest` kèm `origin` badge và fallback cục bộ. [UI](../product/ui-recipes.md) |
| Domain | Kiểu canonical, policy, diagnostic IDs, variant, parser đệ quy `FormulaExprAst`, bộ cố vấn cục bộ + `DisambiguationItem[]`, schema AI privacy DTO và canonical digest | Module schema và hàm thuần dùng cho UI/worker (0 import tầng ngoài theo `dependency-cruiser`). Edge chỉ import schema DTO chia sẻ. [Worker protocol](../contracts/worker-protocol.md) |
| Import adapter | Kiểm file, parse theo lô, tạo snapshot/locator (kể cả ký hiệu khoa học và suy luận số dung nạp missing token) | Cùng trả SnapshotDescriptor và nguồn canonical bất biến cho CSV, XLSX và JSON. [Input](../algorithms/input-and-profiling.md) |
| Worker scheduler và repository | Job/token, vòng đời dataset, raw snapshot, staging, prefix checkpoint `CompoundCachePolicy`, và verified relation cho **cả hai** chế độ `canonical_memory` (`< 5 MiB` và `< 25.000` dòng) và `duckdb_columnar` (`>= 5 MiB` hoặc `>= 25.000` dòng; M2-B bật định tuyến theo số dòng trên `dataflow.worker.ts`). Là writer duy nhất của state | Adapter thao tác, verifier, view/writer dùng giao diện hẹp; `on_commit` hoán đổi bảng tạm nguyên tử sau xác minh `blocking=true`, `on_rollback` khi lỗi/hủy. [Workflow tổng thể](../product/data-quality-workflow.md) |
| Profiler và rule engine | Rule instances, metric, nhóm lỗi, tập locator và phiên bản bằng chứng | Đầu ra cho UI và planner, không ghi ô. [Hồ sơ](../algorithms/profiling-and-scoring.md) |
| Planner và preview | Binding, đồ thị, digest, `DisambiguationItem` và bằng chứng tác động theo bước | Chuyển Plan đã chuẩn hóa và PreviewReport (gồm `removedSampleRids`) cho UI, grant chỉ do worker cấp. [Plan](../algorithms/planning-and-preview.md) · [Preview](../algorithms/preview-and-approval.md) |
| Compiler | Stage mỗi bước trên bảng tạm (`stage_table`), subview, effect ledger quan sát | Bản mẫu JS/DuckDB đồng nhất ngữ nghĩa (`derive_formula_check` `#CALC!`/`FX06`, làm tròn, dedup giữ NULL) với literal bind. [Thực thi](../algorithms/execution-and-verification.md) |
| Verifier | Chuỗi hiệu ứng kỳ vọng từ raw và Independent Columnar Verifier (`blocking=true`) đọc lại chính xác ở cả hai chế độ | Dùng chung kiểu canonical, diễn giải độc lập với SQL compiler, cổng trước `on_commit`. [Kiểm chứng](../algorithms/verification.md) |
| View và exporters | DTO phân trang/tổng hợp, Split-Quarantine (`Rejected Rows` bằng SQL anti-join), xuất đủ 100% dòng CSV/XLSX/HTML (không cắt 50k dòng hay fallback HTML ngầm) | Chỉ có quyền đọc published run đã kiểm chứng. [Dashboard](../product/dashboard.md) · [Xuất](../algorithms/export.md) |
| Storage | Recipe và cache đủ điều kiện có version/TTL | IndexedDB theo origin, fallback phiên, không sở hữu row data. [Recipe](../product/recipes.md) |
| AI edge | Admission DTO (`formulaSpec` qua alias `p1..p40`, `PLAN_CHANGE` & `OUTLIER`), cache 24h trước rate limit, `EdgeProviderAdapter` (`GeminiProviderAdapter` → `GroqLlamaProviderAdapter` trong `12s`), tách rào markdown trước `.strict()` Zod | Browser giữ bảng và ánh xạ alias; fallback 0-token cục bộ khi lỗi/mất mạng. Không có quyền nhập, chạy hoặc xuất. [Gateway](../contracts/interfaces.md) |

## Ngân sách và tính riêng tư theo tầng

- Main thread chỉ giữ các trang cần render và Blob đang tải. Truyền buffer theo ownership có kiểm soát. Worker giữ projection theo bước, giải phóng buffer/bảng trung gian và ưu tiên vòng đời ngắn. Engine một luồng và tài nguyên cùng origin là cấu hình P0; khóa phiên bản sau kiểm trên trình duyệt đích.
- Chuẩn bị đầy đủ asset cục bộ sau lúc bootstrap. Không tự tải extension, font, chart asset hoặc endpoint trong đường dữ liệu. Cấu hình chính sách tải cho document và worker, tập điểm mạng tối thiểu. Kiểm offline bằng network capture sau khởi tạo.
- Ghim canonical schema và variant ở điểm nối. Parser giữ lexeme nguồn; compiler (JS và DuckDB SQL) và verifier dùng cùng đặc tả equality nhưng đi hai đường tính riêng. Ở cả `canonical_memory` và `duckdb_columnar`, stage tạm phải qua đọc kiểm độc lập (`blocking=true`) trước khi `on_commit` hoán đổi thành `working_table` hoặc `on_rollback` giải phóng stage.
- Worker chọn quét đúng projection, nhóm exact, dùng `CompoundCachePolicy` prefix checkpoint gắn `(generation, epoch, revision, policyDigest, prefixPlanDigest)` bị hủy ngay khi `INVALIDATE_DRAFT` hoặc `RESET`, và tính Split-Quarantine (`Rejected Rows`) bằng SQL anti-join (`LEFT JOIN ... WHERE a._rid IS NULL`) thay vì lấy hiệu mẫu UI 1.000 dòng. Nếu vượt ngân sách sau khi đã loại phần tái sử dụng, đưa về lỗi có thể thao tác được.
- Gateway chạy kiểm tra cache 24h theo canonical digest tối giản **trước** bộ đếm rate limit, chỉ nhận DTO đã xác nhận (hỗ trợ `formulaSpec` trên `p1..p40` và `PLAN_CHANGE`), định tuyến `GeminiProviderAdapter` → `GroqLlamaProviderAdapter` trong `12s` (`0` retry khi `429`), giữ key ở edge và không lưu prompt thô/canary. Log lỗi cục bộ có tọa độ cần thiết, telemetry mạng chỉ có metadata kỹ thuật đã allowlist. Quy tắc xử lý lỗi và phục hồi nằm trong [workflow lỗi](../algorithms/error-handling.md).

Trình duyệt có thể lưu binary DuckDB-WASM theo URL chứa hash trong Cache Storage. Cache chỉ chứa engine tĩnh. Khi hết quota hoặc storage bị chặn, worker vẫn khởi tạo trực tiếp từ tài nguyên cùng origin. Bản build tạo Brotli trước khi triển khai cho JS, CSS và WASM. Gateway gửi thời gian xử lý request qua header Server-Timing.

Worker tái sử dụng bộ đệm CSV đã đọc khi phân luồng tệp nhỏ. Tệp lớn vẫn được đọc qua File. DuckDB đọc lược đồ trước, sau đó tạo trực tiếp bảng nguồn với tên cột nội bộ và mã dòng. Worker đếm toàn bộ dòng trước khi công bố bảng, hủy bảng rỗng hoặc vượt ngân sách. Chỉ mục dòng nguồn tìm ký tự LF trực tiếp trong khối văn bản đơn giản và giữ bộ phân tích theo phương ngữ cho các trường hợp có dấu nháy, chú thích hoặc CR.

Khi một cột có số giá trị phân biệt không thiếu bằng đúng số dòng, hai dòng bất kỳ phải khác nhau ở cột đó. Bộ phân tích dùng kết quả đếm chính xác này để bỏ phép nhóm toàn bảng và lấy mẫu trực tiếp trên cột duy nhất. Nếu không có cột thỏa điều kiện, DuckDB vẫn đếm các bộ giá trị phân biệt trên toàn bộ cột.

CSV lớn có header và các trường được bao nháy đồng nhất có thể được đếm theo luồng trước khi tải DuckDB. Worker chỉ từ chối khi số dòng và cột đã đếm vượt giới hạn. Ước lượng từ mẫu chỉ quyết định có chạy phép đếm. Với trường nhiều dòng, dialect khác hoặc không xác nhận được cấu trúc, worker chuyển sang parser chính.

### Khởi động worker và tải tài nguyên

Máy chủ Node yêu cầu xác thực lại HTML. Nếu bật CDN, máy chủ chọn trang dựng sẵn từ dist-bootstrap/ ngoài thư mục tĩnh mặc định. Trang này khởi động worker có tên tệp gắn hash song song với UI. Client tiếp nhận worker này một lần. Worker chọn đúng một biến thể DuckDB. Khi trình duyệt cho phép, worker chuẩn bị module ngay lúc khởi động. Lượt mở bảng đồng thời dùng chung Promise theo URL có hash. Mỗi runtime tạo và thu hồi URL blob riêng. Cache Storage chỉ chứa module, tách khỏi tệp nhập và dữ liệu OPFS. Nếu trình duyệt báo tiết kiệm dữ liệu, worker đợi đến khi cần DuckDB. Lỗi cache không được làm mất nội dung đã tải thành công.

Giao diện tải sơ đồ và biểu đồ theo bước sử dụng. Thư viện tạo tệp Excel mẫu được tải khi chọn mẫu đó. Máy chủ đóng gói sẵn Brotli cho cả EH và MVP. Việc phân tuyến dữ liệu, kiểm chứng toàn bộ dòng và duyệt kế hoạch vẫn theo hợp đồng worker hiện tại.


### Khởi tạo có CDN tùy chọn

Chỉ máy chủ bật `DATAFLOW_WASM_CDN=1` mới đặt tên worker đầu tiên là `dataflow-wasm-bootstrap`. Khi chưa có cache hợp lệ và không ở chế độ tiết kiệm dữ liệu, worker có thể lấy WASM từ đường dẫn phiên bản cố định của jsDelivr. Yêu cầu loại bỏ thông tin đăng nhập và referrer, cấm chuyển hướng, giới hạn kích thước giải nén theo từng biến thể và hết hạn sau 8 giây. CDN có thể thấy IP và origin. Kiểm MIME, kích thước và SHA-256 trước khi lưu hoặc thực thi. Lỗi chuyển về cùng nguồn. Cache dùng khóa URL cục bộ có hash và kiểm lại nội dung khi đọc. Các worker thay thế, mã JS, extension và thao tác sau khởi tạo không dùng CDN.

Trang khởi tạo đặt script trước stylesheet để CSS không chặn worker. Nếu có WebAssembly.Exception, ngoài WebKit của Apple và không bật tiết kiệm dữ liệu, trang tải trước JavaScript EH vào cache HTTP cùng nguồn. Safari tải trực tiếp khi tạo worker con vì tải trước có thể gây truyền hai lần. Trang đánh dấu worker khi bật tiết kiệm dữ liệu để chặn tải trước cả khi worker không đọc được trạng thái này. Worker con vẫn dùng URL có hash khi cache trống hoặc trình duyệt chọn MVP. CSV và các định dạng văn bản dùng trực tiếp bộ đọc trong worker. Khi nhập Excel, kể cả bảng tham chiếu, hoặc xuất XLSX, worker tải động mô-đun tương ứng. CLI giữ điểm vào đồng bộ. Cả hai đường nhập đều áp dụng cùng bước rà soát bảo mật.

Khi cập nhật DuckDB, so sánh bản khóa npm với cả hai tệp WASM và cập nhật phiên bản, số byte, SHA-256 trong `src/worker/duckdb-pins.ts`. Bước đóng gói từ chối phiên bản hoặc digest không khớp. Cấu hình mặc định và máy chủ tĩnh vẫn hoạt động khi không có jsDelivr.

### Trang khởi động cho Funnel

Khi bật cả hai cờ `DATAFLOW_FUNNEL` và `DATAFLOW_WASM_CDN`, máy chủ ưu tiên `dist-bootstrap/funnel.html.br` cho GET và HEAD trang đầu có hỗ trợ Brotli. Yêu cầu Range, Save-Data bật hoặc thiếu tệp nén dùng trang tiêu chuẩn. HTML dùng ETag và xác thực lại theo Accept-Encoding và Save-Data. Tệp nén chứa mã sinh từ chính đầu ra Vite và biểu tượng SVG nhúng để tránh yêu cầu phụ khi khởi động. Import map giữ cùng một mô-đun ứng dụng khi các bước sau nhập ngược từ URL có hash. Worker được tạo từ Blob, các import động vẫn trỏ về cùng nguồn. Worker MVP, mô-đun Excel, các bước sau và extension tiếp tục dùng tệp riêng. Tải WASM vẫn qua kiểm tra pin khi dùng CDN hoặc đọc cache. Ghi cache chạy song song với khởi tạo và có thể chưa hoàn tất khi đóng trang sớm.


### Hiển thị trang dữ liệu đầu tiên

Sau khi nhận descriptor, giao diện gửi RAW_PAGE trước PROFILE. Bảng hiển thị trang đầu tối đa 200 dòng trong lúc tiếp tục đọc đến giới hạn xem trước và tính hồ sơ. Các trang chỉ thuộc về snapshot hiện tại. Khi đổi snapshot, giao diện bỏ kết quả cũ. Bảng chỉ cho phép thao tác sau khi tải và chỉ báo thành công khi nhận đủ dữ liệu xem trước cùng hồ sơ. DataGrid dùng trực tiếp các cột đang hiển thị và các dòng đã lọc, sắp xếp. TanStack Virtual quyết định những dòng cần dựng trong vùng cuộn.
