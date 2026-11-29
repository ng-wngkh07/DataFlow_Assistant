# Workflow tạo view và biểu đồ

Nhận manifest, vai trò cột đã xác nhận, filter và viewSpec. Trả chart series giới hạn, phân trang và đơn vị/mẫu số.

## Xây chart series

1. Xác thực run, vai trò cột và ý nghĩa độ đo. Chart filter tạo scope view tách riêng. Khi thiếu vai trò, đơn vị không tương thích hoặc phạm vi không đầy đủ, hiện lý do và lựa chọn bind lại.
2. Worker truy vấn các cột cần thiết, tính aggregate và thu gọn cardinality theo policy công bố. Trả đủ count và số liệu scope, ghi version bucket/axis. Tie theo khóa canonical hoặc rid nguồn.
3. Renderer nhận dữ liệu có kích thước giới hạn đồng thời bảo toàn thông tin về nhóm bị gộp hoặc bị giới hạn. Tooltips dùng local text. Chuyển chart không sinh request AI.

| Họ | Thuật toán và điều kiện |
|---|---|
| Line/area | Bucket thời gian theo độ phân giải được chọn, sắp thời gian tăng, nhóm bằng phép tổng hợp có ý nghĩa. Khoảng thiếu không biến thành 0 nếu thiếu policy. |
| Bar | Group category, aggregate theo độ đo và đơn vị, sắp theo độ đo rồi khóa, hiện top-N và phần còn lại khi có. |
| Donut/pie | Độ đo không âm, tổng dương, nhóm vừa giới hạn. Gộp phần còn lại theo schema và hiện phần trăm trên đúng mẫu số. |
| Grouped/stacked | Hai khóa danh mục hoặc một khóa thời gian và series. Stack khi độ đo có thể cộng theo cùng đơn vị. |
| Histogram | Dùng bins phù hợp theo IQR và kích thước mẫu, độ rộng Freedman–Diaconis khi có IQR dương. Tập suy biến dùng số bin hữu hạn và ghi chính sách. Kiểm tổng bin bằng số quan sát đủ điều kiện. |
| Scatter | Hai trường số cùng dòng, bỏ giá trị không đủ điều kiện, dùng mẫu xác định có seed khi vượt trần render. Báo tổng quan sát và số điểm hiển thị. |

## Quy tắc ổn định và giới hạn

- Time bucket đóng trái mở phải theo timezone của view, riêng tick hiển thị dùng locale. Giá trị thiếu hoặc sai kiểu ghi count theo lý do. Tách series khác đơn vị trước khi tổng hợp.
- Histogram bao gồm cực đại trong bin cuối. Clamp số bin theo policy; nếu IQR bằng 0, dùng một bin khi min bằng max, hoặc chia theo trần số bin đã cấu hình với nhãn phương pháp. Scatter dùng hash seed trên rid, giữ số điểm nhỏ nhất theo thứ tự hash rồi rid.
- Với donut, cổng thử nghiệm tối đa 8 nhóm gồm phần còn lại nếu bật. Top-N tổng hợp nhóm khác theo thống kê đúng phép đo; với mean dùng sum/count, không cộng các mean. Hiện count của các nhóm bị gộp.
- Khi hết budget query hoặc thiếu binding, trả lý do và đề xuất chọn phạm vi/độ đo. View không sửa plan, grant, row count và ORDER BY của export. Kiểm T08, T13 và T14.
