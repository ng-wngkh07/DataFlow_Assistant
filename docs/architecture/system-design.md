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
| Workspace | Bản chọn của người dùng, File capability phiên, draft hiển thị, lịch sử chỉnh sửa và URL tải | File/lệnh sang worker, DTO phân trang trở về. [UI](../product/ui-recipes.md) |
| Domain | Kiểu canonical, policy, diagnostic IDs, variant, schema và canonical digest | Module schema và hàm thuần dùng cho UI/worker. Edge chỉ import schema DTO chia sẻ. [Worker protocol](../contracts/worker-protocol.md) |
| Import adapter | Kiểm file, parse theo lô, tạo snapshot/locator | Cùng trả SnapshotDescriptor và nguồn canonical bất biến cho CSV, XLSX và JSON. [Input](../algorithms/input-and-profiling.md) |
| Worker scheduler và repository | Job/token, vòng đời dataset, raw snapshot, staging và verified relation. Là writer duy nhất của state | Adapter thao tác, verifier, view/writer dùng giao diện hẹp. Giới hạn số relation sống theo budget. [Workflow tổng thể](../product/data-quality-workflow.md) |
| Profiler và rule engine | Rule instances, metric, nhóm lỗi, tập locator và phiên bản bằng chứng | Đầu ra cho UI và planner, không ghi ô. [Hồ sơ](../algorithms/profiling-and-scoring.md) |
| Planner và preview | Binding, đồ thị, digest và bằng chứng tác động theo bước | Chuyển Plan đã chuẩn hóa và PreviewReport cho UI, grant chỉ do worker cấp. [Plan](../algorithms/planning-and-preview.md) · [Preview](../algorithms/preview-and-approval.md) |
| Compiler | Stage mỗi bước, subview, effect ledger quan sát | Bản mẫu SQL cố định và literal bind. [Thực thi](../algorithms/execution-and-verification.md) |
| Verifier | Chuỗi hiệu ứng kỳ vọng từ raw và adapter readback chính xác | Dùng chung kiểu canonical, diễn giải độc lập với SQL compiler. [Kiểm chứng](../algorithms/verification.md) |
| View và exporters | DTO phân trang/tổng hợp, artifact và giới hạn writer | Chỉ có quyền đọc published run. [Dashboard](../product/dashboard.md) · [Xuất](../algorithms/export.md) |
| Storage | Recipe và cache đủ điều kiện có version/TTL | IndexedDB theo origin, fallback phiên, không sở hữu row data. [Recipe](../product/recipes.md) |
| AI edge | Admission DTO, hạn mức, adapter provider và đề xuất | Browser giữ bảng và ánh xạ alias. Không có quyền nhập, chạy hoặc xuất. [Gateway](../contracts/interfaces.md) |

## Ngân sách và tính riêng tư theo tầng

- Main thread chỉ giữ các trang cần render và Blob đang tải. Truyền buffer theo ownership có kiểm soát. Worker giữ projection theo bước, giải phóng buffer/bảng trung gian và ưu tiên vòng đời ngắn. Engine một luồng và tài nguyên cùng origin là cấu hình P0; khóa phiên bản sau kiểm trên trình duyệt đích.
- Chuẩn bị đầy đủ asset cục bộ sau lúc bootstrap. Không tự tải extension, font, chart asset hoặc endpoint trong đường dữ liệu. Cấu hình chính sách tải cho document và worker, tập điểm mạng tối thiểu. Kiểm offline bằng network capture sau khởi tạo.
- Ghim canonical schema và variant ở điểm nối. Parser giữ lexeme nguồn; compiler và verifier dùng cùng đặc tả equality nhưng đi hai đường tính riêng. Bản chạy mỗi bước phải đọc kiểm được trước khi giải phóng bằng chứng, giữ stage vừa đủ thay vì giữ mọi phiên bản.
- Worker chọn quét đúng projection, nhóm exact, dùng cache preview có TTL/budget theo vòng đời. Tối ưu theo phép đo từng pha và cùng fixture. Nếu vượt ngân sách sau khi đã loại phần tái sử dụng, đưa về lỗi có thể thao tác được.
- Gateway chỉ nhận DTO đã xác nhận, khóa provider phía edge, có cổng rate limit dùng chung và đếm lượt. Log lỗi cục bộ có tọa độ cần thiết, telemetry mạng chỉ có metadata kỹ thuật đã allowlist. Quy tắc xử lý lỗi và phục hồi nằm trong [workflow lỗi](../algorithms/error-handling.md).
