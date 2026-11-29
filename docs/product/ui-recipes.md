# Workflow giao diện và điều hướng workspace

Nhận DTO trạng thái, page, lỗi typed và manifest. Gửi thao tác qua [worker protocol](../contracts/worker-protocol.md). Bố cục trong tài liệu là prototype; nhóm sản phẩm chốt UX trước khi phát hành.

## 1. Workspace và quyền thao tác

| Chặng | Nội dung | Chốt trạng thái |
|---|---|---|
| Nạp và khám | File picker, tùy chọn parse, chọn sheet/header, hồ sơ, điểm, nhóm lỗi và tọa độ vùng nguồn. | Ready/Profiled sau admission. Cho hủy và chọn lại. |
| Lập kế hoạch | Gợi ý theo lỗi và intent, editor React Flow, tham số, biểu diễn nổi bật thay đổi và preview. | PreviewReady chỉ khi đủ thông tin về tác động. Chỉnh tham số, reorder hoặc tắt bước thu hồi approval. |
| Đối chiếu và biểu đồ | Sổ tác động theo bước, các ô và dòng thay đổi, điểm gốc và điểm cùng tập dòng giữ, kết quả công thức, dashboard. | View run gắn ID đã kiểm chứng. Run lỗi hiện đúng revision và lý do, tránh lẫn với run trước. |
| Tải kết quả | Tùy chọn CSV/XLSX/HTML, chọn báo cáo có nội dung gì, tiến độ ghi và thông tin định dạng. | Export dùng verified run ID, kết quả theo quy tắc writer. |

Màn rộng hiển thị ba pane ở chặng lập kế hoạch. Màn hẹp dùng tab hoặc panel theo luồng đọc và giữ focus ổn định. Dùng nhãn VI/EN, gửi code giao thức vào i18n, giữ hai chủ đề có tương phản và dấu hiệu ngoài màu. Editor có điều khiển bàn phím cho chọn node, thứ tự, mở tham số, undo draft và duyệt. Preview dùng mẫu xác định và ghi bộ đếm chính xác. Tập kết quả dài hiển thị page/virtualization. Khi dữ liệu hoặc quyền chạy hết hiệu lực, UI đổi trạng thái ngay trên chặng đang mở.

Mỗi thay đổi có phạm vi rõ: chọn trang giữ run, thay bộ lọc chỉ tạo view mới, sửa draft thu hồi preview/grant, thay dataset thu hồi toàn bộ trạng thái gắn nguồn. Giữ focus ở control cần người dùng thao tác sau lỗi và công bố tiến độ cho công nghệ hỗ trợ. Lỗi UI lấy code và safe args từ [danh mục](diagnostic-catalog.md). Chart, recipe và báo cáo theo [dashboard](dashboard.md), [recipe](recipes.md) và [xuất](../algorithms/export.md). Kiểm T05, T10, T13 và T21.
