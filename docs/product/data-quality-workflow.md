# Workflow tổng thể DataFlow Assistant

[Nhánh tài liệu và ảnh](../algorithms/document-review.md) giữ bản trích tách khỏi dữ liệu bảng cho tới khi được chọn.

[Đặc tả](requirements.md) và [giao thức worker](../contracts/worker-protocol.md) dùng chung cho mọi công đoạn. Mỗi công đoạn bàn giao DTO có version và trạng thái tiếp tục.

```mermaid
flowchart TD
    I["Chọn chế độ"] --> D["Tài liệu và ảnh"]
    D --> E["Đối chiếu bản trích"]
    E -->|Chọn chuyển sang bảng| G
    I -->|Bảng| G{"Qua cổng nhập"}
    G -->|Cần lựa chọn| N["Xác nhận cách đọc"]
    N --> G
    G -->|Đạt| F["Hồ sơ và chẩn đoán"]
    F --> P["Draft, preview và duyệt"]
    A["AI hoặc recipe tùy chọn"] --> P
    P -->|Đã duyệt| R["Thực thi"]
    R --> V{"Kiểm chứng độc lập"}
    V -->|Đạt| O["Đối chiếu, biểu đồ và xuất"]
    V -->|Sai hoặc thiếu bằng chứng| E["Thu hồi stage và báo lỗi"]
    E --> P
```

| Pha | Đầu vào → bàn giao | Workflow triển khai | Ca kiểm chính |
|---|---|---|---|
| Empty → Importing → Ready hoặc NeedsInput | File, lựa chọn parser và mục tiêu Stage-1 NL (tùy chọn) → snapshot, tọa độ nguồn hoặc lỗi/từ chối vượt trần Gate-1 | [Nhập file](../algorithms/input-and-profiling.md) | T02, T03, T-K03, T-K04, T-K08, DQ01–DQ04 |
| Ready → Profiling → Profiled | Snapshot và policy → hồ sơ, chẩn đoán, mẫu số, độ bao phủ và chuyển tiếp ngữ cảnh NL Stage-1 | [Hồ sơ và điểm](../algorithms/profiling-and-scoring.md) · [Danh mục lỗi](diagnostic-catalog.md) | T04, T23, T-K01, T-K02, DQ05–DQ15 |
| Profiled → Draft | Mục tiêu từ Stage-1 NL, Safe Formula Studio, chip `DisambiguationItem`, recipe hoặc AI (`/api/plan` `formulaSpec`, `/api/suggest` `OUTLIER`/`PLAN_CHANGE`, fallback 0-token) → plan đủ binding | [Planner](../algorithms/planning-and-preview.md) · [Kiểm tra công thức](../algorithms/formula-checking.md) · [Workspace](ui-recipes.md) · [Recipe](recipes.md) · [AI](../algorithms/ai-assistance.md) · [Gateway](../contracts/interfaces.md) | T05, T10, T11, T15, T17, T20, T21, NL-01–NL-10 |
| Draft → Previewing → PreviewReady → Approved | Plan và policy → tác động từng bước, preview tối đa 1.000 dòng, `CompoundCachePolicy` prefix checkpoint, phê duyệt một lần | [Preview và duyệt](../algorithms/preview-and-approval.md) · [Ngưỡng ngoại lệ](../algorithms/outlier-advice.md) | T05, T14, T16, T18 |
| Approved → Running → Verifying | Phê duyệt → stage tạm trên `canonical_memory` hoặc `duckdb_columnar` dưới `WorkerScheduler` thống nhất + nhật ký tác động | [Thực thi](../algorithms/execution-and-verification.md) · [Chuẩn hóa và biến đổi](../algorithms/normalization-and-transforms.md) | T06, T07, T17, T-K05–T-K07, DQ05–DQ11 |
| Verifying → Verified hoặc Draft | Independent Verifier (`blocking=true`) đọc lại và đối chiếu trước `on_commit` (hoán đổi bảng tạm) hoặc `on_rollback` → manifest hoặc lỗi | [Kiểm chứng](../algorithms/verification.md) · [Kiểm tra công thức](../algorithms/formula-checking.md) | T07, T19, T-K06, T-K07, DQ12–DQ14, DQ16 |
| Verified → View/Export | Run ID → `DataGrid` ảo hóa, biểu đồ, Split-Quarantine (`Rejected Rows` SQL anti-join), CSV/XLSX đủ 100% dòng hoặc HTML độc lập | [Dashboard](dashboard.md) · [Xuất](../algorithms/export.md) | T08, T09, T13, T14, T22, T-K01, T-K05 |
| Pha có lỗi, hủy hoặc reset | Lỗi có mã hoặc lệnh điều khiển → `on_rollback`, khóa công bố, dọn prefix cache/dữ liệu tạm và xử lý lại nếu phù hợp | [Xử lý lỗi](../algorithms/error-handling.md) · [Danh mục lỗi](diagnostic-catalog.md) | T12, T18–T22 |

Worker kiểm `generation`, `epoch`, `revision`, `requestId` và `draftSeq` trước khi viết state ở cả hai chế độ `canonical_memory` và `duckdb_columnar`. Dataset mới thu hồi mọi grant, prefix checkpoint và run của dataset cũ. Sửa draft tại cùng workspace thu hồi preview/grant và prefix cache liên quan; run đã kiểm chứng trước đó chỉ được hiển thị với ID và dấu phiên bản rõ. Đổi policy ảnh hưởng ngữ nghĩa đánh giá thu hồi grant và đưa kết quả cũ về chế độ lịch sử có nhãn rõ, nếu còn giữ. Xóa hoặc reset dataset dọn snapshot, stage, run, prefix table, URL tải và cache gắn dữ liệu. Recipe được giữ theo vòng đời riêng.

Đường cục bộ đi qua cùng quy trình dù gateway tắt. Giới hạn chỉ dùng cho khâu tương ứng, ví dụ số dòng preview không giới hạn export. [Hướng dẫn nghiệm thu](../quality/acceptance.md) kiểm từng điểm bàn giao và toàn luồng.
