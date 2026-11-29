# Workflow tổng thể DataFlow Assistant

[Đặc tả](requirements.md) và [giao thức worker](../contracts/worker-protocol.md) dùng chung cho mọi công đoạn. Mỗi công đoạn bàn giao DTO có version và trạng thái tiếp tục.

```mermaid
flowchart TD
    I["Nhập file"] --> G{"Qua cổng nhập"}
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
| Empty → Importing → Ready hoặc NeedsInput | File và lựa chọn parser → snapshot, tọa độ nguồn hoặc lỗi kèm lựa chọn | [Nhập file](../algorithms/input-and-profiling.md) | T02, T03, DQ01–DQ04 |
| Ready → Profiling → Profiled | Snapshot và policy → hồ sơ, chẩn đoán, mẫu số và độ bao phủ | [Hồ sơ và điểm](../algorithms/profiling-and-scoring.md) · [Danh mục lỗi](diagnostic-catalog.md) | T04, T23, DQ05–DQ15 |
| Profiled → Draft | Mục tiêu từ editor, lỗi, recipe hoặc AI → plan có đủ binding hoặc quyết định cần xác nhận | [Planner](../algorithms/planning-and-preview.md) · [Workspace](ui-recipes.md) · [Recipe](recipes.md) · [AI](../algorithms/ai-assistance.md) · [Gateway](../contracts/interfaces.md) | T05, T10, T11, T15, T17, T20, T21 |
| Draft → Previewing → PreviewReady → Approved | Plan và policy → tác động từng bước, preview tối đa 1.000 dòng, phê duyệt một lần | [Preview và duyệt](../algorithms/preview-and-approval.md) · [Ngưỡng ngoại lệ](../algorithms/outlier-advice.md) | T05, T14, T16, T18 |
| Approved → Running → Verifying | Phê duyệt → bảng tạm và nhật ký tác động theo bước | [Thực thi](../algorithms/execution-and-verification.md) · [Chuẩn hóa và biến đổi](../algorithms/normalization-and-transforms.md) | T06, T07, T17, DQ05–DQ11 |
| Verifying → Verified hoặc Draft | Đối chiếu theo bước và đọc lại kết quả → manifest của lần chạy hoặc lỗi | [Kiểm chứng](../algorithms/verification.md) · [Kiểm tra công thức](../algorithms/formula-checking.md) | T07, T19, DQ12–DQ14, DQ16 |
| Verified → View/Export | Run ID → bảng, biểu đồ, CSV/XLSX đủ dòng hoặc HTML độc lập | [Dashboard](dashboard.md) · [Xuất](../algorithms/export.md) | T08, T09, T13, T14, T22 |
| Pha có lỗi, hủy hoặc reset | Lỗi có mã hoặc lệnh điều khiển → khóa công bố, dọn dữ liệu tạm và xử lý lại nếu phù hợp | [Xử lý lỗi](../algorithms/error-handling.md) · [Danh mục lỗi](diagnostic-catalog.md) | T12, T18–T22 |

Worker kiểm generation, epoch, revision và request/job trước khi viết state. Dataset mới thu hồi mọi grant và run của dataset cũ. Sửa draft tại cùng workspace thu hồi preview/grant; run đã kiểm chứng trước đó chỉ được hiển thị với ID và dấu phiên bản rõ. Đổi policy ảnh hưởng ngữ nghĩa đánh giá thu hồi grant và đưa kết quả cũ về chế độ lịch sử có nhãn rõ, nếu còn giữ. Xóa hoặc reset dataset dọn snapshot, stage, run, URL tải và cache gắn dữ liệu. Recipe được giữ theo vòng đời riêng.

Đường cục bộ đi qua cùng quy trình dù gateway tắt. Giới hạn chỉ dùng cho khâu tương ứng, ví dụ số dòng preview không giới hạn export. [Hướng dẫn nghiệm thu](../quality/acceptance.md) kiểm từng điểm bàn giao và toàn luồng.
