# Quy tắc làm việc với DataFlow Assistant

## Bắt đầu phiên

1. Xác minh repo, branch và thay đổi hiện có bằng `git status --short --branch`, `git log -1 --oneline` và `git ls-files`. Giữ phần việc đang dang dở. Tài liệu đặt trong cây `docs/` hiện có.
2. Đọc [README](README.md) để nắm sản phẩm, rồi mở [đặc tả chính](docs/product/requirements.md) và [workflow tổng thể](docs/product/data-quality-workflow.md). Chọn công đoạn trong bảng workflow để tìm thuật toán và ca kiểm liên quan.
3. Khi làm điểm nối giữa nhiều module, đọc [kiến trúc](docs/architecture/system-design.md) và [giao thức worker](docs/contracts/worker-protocol.md) trước khi viết schema, adapter hoặc UI. Khi thay yêu cầu nghiệp vụ, đối chiếu [brief sản phẩm](KNdataflow_Bao_Cao_San_Pham_Chi_Tiet.md) và cập nhật đặc tả chuẩn.
4. Khi triển khai theo nhóm, chọn gói và cổng phụ thuộc trong [kế hoạch](docs/delivery/implementation-plan.md). Khi nhận lỗi, đi từ mã hoặc loại lỗi trong [danh mục](docs/product/diagnostic-catalog.md) và [luồng xử lý lỗi](docs/algorithms/error-handling.md) tới workflow phát sinh, sau đó dùng [hướng dẫn nghiệm thu](docs/quality/acceptance.md) để tái hiện và kiểm tra hồi quy.

## Cập nhật và bàn giao

- Sửa yêu cầu, phạm vi và bất biến trong `docs/product/requirements.md`. Chi tiết thuật toán đặt trong file của công đoạn. Hình dạng DTO và quyền gọi thuộc hợp đồng. Điều kiện phát hiện, mã và hành động phục hồi phải giữ cùng nghĩa giữa workflow, catalog và test.
- Thay đổi điểm nối cập nhật producer, consumer, version và test tương ứng. Thay đổi phép đọc/ghi dữ liệu cập nhật preview, compiler, verifier, manifest, lỗi và ca kiểm chịu ảnh hưởng.
- Khi thêm workflow, đặt trong nhóm thư mục hiện có, liên kết từ workflow tổng thể. Giữ một đường dẫn chuẩn cho mỗi công đoạn.
- Kiểm liên kết, ID yêu cầu/lỗi/ca test và quy tắc qua nhiều giai đoạn. Khi có mã chạy, kiểm trong target thực theo ma trận và ghi bản build, fixture, expected, kết quả và bằng chứng. Ca chưa chạy trên ứng dụng ghi `NOT_RUN_REAL`.

## Quy tắc đưa tệp lên Git

- Chỉ đưa mã nguồn sản phẩm, cấu hình kỹ thuật có thể chia sẻ, manifest/lockfile, tài liệu kỹ thuật và công cụ phục vụ kiểm tra bản phát hành lên Git. Giữ secrets, token, API key, chứng chỉ/khóa riêng, cấu hình API/host thực, dữ liệu yêu cầu/phản hồi, và hồ sơ vận hành bảo mật ở máy hoặc nơi lưu trữ nội bộ. Mã tích hợp API dùng chung được đưa lên Git khi lấy khóa và cấu hình thật từ môi trường chạy.
- Giữ bộ kiểm thử, cấu hình test, mock, fixture, benchmark, mô phỏng, nhật ký, ảnh và báo cáo từng lượt ở máy. Dùng `.qa/` cho bằng chứng và bản thử. Xem quy trình tại [hướng dẫn nghiệm thu](docs/quality/acceptance.md).
- Trong mỗi clone, bật hook bằng `git config core.hooksPath .githooks` và cài `gitleaks`. Hook kiểm index trước commit và kiểm snapshot cùng các commit mới đối với đích nhận trước push. CI kiểm snapshot và lịch sử secrets. Chạy kiểm thử cục bộ trên đúng bản cần giao trước khi push.
