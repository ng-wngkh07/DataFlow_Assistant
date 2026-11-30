# DataFlow Assistant

**KNdataflow** là ứng dụng web được thiết kế để kiểm tra, làm sạch và phân tích bảng tính ngay trong trình duyệt. Ứng dụng dành cho người thường xuyên xử lý dữ liệu bán hàng, CRM, marketing, tài chính, kho hoặc các bảng nghiệp vụ khác.

Ví dụ, với một bảng đơn hàng có dòng trùng, ngày ghi theo nhiều định dạng và mã như `0012`, bạn có thể xác định dòng nào cần sửa, xem tác động của từng bước, rồi duyệt quy trình. Kết quả xuất giữ mã dạng văn bản và kèm báo cáo về những gì đã thay đổi.

## Quy trình sử dụng

1. **Nhập dữ liệu.** Chọn file CSV, một sheet trong XLSX hoặc một bảng JSON.
2. **Khám phá dữ liệu.** Xem điểm chất lượng tham khảo và vị trí của các ô thiếu, giá trị sai định dạng, dòng trùng hoặc công thức cần đối chiếu.
3. **Chọn cách xử lý.** Tạo quy trình bằng các thao tác có sẵn, dùng lại một quy trình đã lưu hoặc yêu cầu AI gợi ý. Xem trước dòng, cột và giá trị bị ảnh hưởng rồi quyết định có chạy hay không.
4. **Kiểm chứng và xuất.** Xem nhật ký và biểu đồ sau khi hệ thống đối chiếu kết quả với dữ liệu gốc. CSV và XLSX chứa toàn bộ dòng đã kiểm chứng. Báo cáo HTML có thể mở ngoại tuyến.

Theo thiết kế, file gốc và dữ liệu từng dòng được xử lý trên thiết bị của người dùng. Khi chủ động yêu cầu AI, người dùng được xem thông tin dự kiến chia sẻ và xác nhận trước mỗi lượt gửi.

## Trạng thái dự án

Repository (tại checkout hiện hành `fdb287c`) đã có đầy đủ mã nguồn ứng dụng (`src/` gồm `domain`, `adapters`, `profiler`, `planner`, `compiler`, `verifier`, `worker`, `edge`, `views`, `storage`, `workspace` trên nền React 19 + TypeScript + Vite + DuckDB-WASM Web Worker + TanStack Table/Virtual + React Flow) cùng các bộ kiểm thử (`tests/unit`, `tests/property`, `tests/e2e/kndataflow.spec.ts`) và dữ liệu benchmark `data_test_kaggle/`.

- Lệnh kiểm tra và đóng gói chuẩn: `npm run format`, `npm run validate` (`typecheck`, `lint`, `arch:check`, `test`), `npm run build`, `npm run test:e2e`.
- Đánh giá sản phẩm sử dụng bộ ca chuẩn `T01`–`T23`, bộ benchmark Kaggle `T-K01`–`T-K08`, bộ kiểm ngữ nghĩa tự nhiên VI/EN & tạo cột tính toán `NL-01`–`NL-10`, và quy trình đối chiếu 10 vòng với 10 công cụ tham chiếu (`Gate 0` + thang điểm 100, mục tiêu `>= 92,0/100`). Ca trình duyệt/live endpoint chỉ chuyển khỏi `NOT_RUN_REAL` sau khi có bằng chứng chạy thực.

- [Đặc tả kỹ thuật](docs/product/requirements.md) và [kiến trúc hệ thống](docs/architecture/system-design.md)
- [Workflow tổng thể và đường dẫn theo từng công đoạn](docs/product/data-quality-workflow.md)
- [Kế hoạch triển khai](docs/delivery/implementation-plan.md) và [hướng dẫn nghiệm thu](docs/quality/acceptance.md)
- [Quy tắc làm việc với repository](AGENTS.md)

## Giấy phép

[MIT](LICENSE)
