# Workflow xuất CSV, XLSX và HTML

Nhận verified run ID, định dạng và tùy chọn. Trả artifact đã hoàn tất hoặc lỗi writer. [Đặc tả](../product/requirements.md) quy định full export.

## 1. Xuất CSV và XLSX

```text
export(verified_run_id, format, options):
    run = resolve_verified_run(verified_run_id, current_workspace)
    writer = open_bounded_writer(format, run.schema, options)
    for batch in query_all_in_run_order(run):
        check_cancel_and_budget()
        writer.append(batch)
    artifact = writer.finish_staging()
    require(artifact.written_data_rows == run.verified_row_count)
    check_cancel_budget_and_workspace()
    return commit_or_publish(artifact)
```

- Đọc toàn bộ 100% `verified_row_count` dòng của verified relation theo thứ tự `ORDER BY rid` (**tuyệt đối không** cắt ngưỡng `50.000` dòng khi đọc lại XLSX/HTML và **không** fallback ngầm từ XLSX sang HTML khi writer lỗi — nếu lỗi phải trả `EXPORT_FAILED` và giữ nguyên `verifiedRun`). Giữ các filter đã duyệt trong plan; các filter xem, chart, page hoặc preview (`<= 1.000`) không giới hạn export. Đồng thời hỗ trợ xuất CSV Split-Quarantine (`Rejected Rows` từ SQL anti-join) cho run đã kiểm chứng kèm chống chèn công thức. Cất số dòng trong manifest để đối chiếu với writer. Trường hợp 0 dòng đã duyệt thì xuất header và báo cáo rỗng.
- CSV dùng UTF-8 BOM, quote/delimiter/line ending nhất quán, giữ Unicode. Áp CSV spreadsheet-safe lên ô text trước bước quote. Nếu ký tự có ý nghĩa đầu tiên sau khoảng trắng/ký tự điều khiển thuộc nhóm tiền tố công thức của policy export, thêm dấu nháy đơn để biểu thị text. Chỉ áp lên tag text, giữ số âm typed và ghi số ô đã áp. Hiển thị lưu ý định dạng trước khi tải. XLSX ghi trực tiếp cell type string. CSV có thể bị coercion khi mở bằng spreadsheet, UI ghi rõ và cung cấp XLSX cho nhu cầu giữ kiểu.
- XLSX ghi values-only với ô ID kiểu string và thứ tự schema được kiểm. Công thức, macro, liên kết workbook, định dạng nâng cao và round-trip nhiều sheet nằm ngoài output v1.
- Ghi tăng dần khi API lưu file và định dạng đáp ứng điều kiện đo. Nếu sink có thể xuất trạng thái dở dang, dùng abortable/transactional nếu có và báo phần còn bỏ dở. Khi chỉ tạo Blob theo buffer, kiểm ngân sách trước. Hủy hoặc lỗi writer không phát Blob thành công. Báo EXPORT_FAILED hoặc RESOURCE_LIMIT và giữ run hợp lệ để người dùng chọn định dạng khác nếu có.
- Kiểm chấp nhận bằng reader độc lập. So số dòng, đủ hàng ngoài preview, vị trí, ID text, dấu, kiểu đại diện và manifest. HTML dùng quy trình bên dưới.
- Với XLSX, ghi số khi đủ độ chính xác theo biểu diễn target, ghi text cho ID hoặc decimal cần giữ đủ chữ số. CSV giữ lexeme theo chính sách writer. V1 quy định ô missing/null/blank xuất dạng trống và formula cache lỗi xuất literal text có đánh dấu trong báo cáo. Vị trí của từng trạng thái vẫn truy được trong audit.

## 2. Báo cáo HTML

Từ run đã kiểm chứng, tạo báo cáo độc lập bằng template cố định và serializer dữ liệu có escape. Gồm schema, điểm và phạm vi, ca lỗi, thống kê từng bước, trạng thái công thức, nhóm chart và manifest. Mặc định dùng tổng hợp và phạm vi giới hạn. Nếu có tuỳ chọn thêm ví dụ hoặc điểm scatter, UI nêu rõ trước khi xuất. Renderer dùng text an toàn và không tải script/tài nguyên từ nguồn ngoài. Kiểm mở offline, ký tự tiếng Việt và chuỗi có hình thức markup. Báo cáo ghi phạm vi số liệu ngay trên giao diện và điều khiển bản tải độc lập với page CSV/XLSX.

- Gắn manifest, scope, thời điểm tạo, policy và số đo audit. Dùng JSON serializer với ký tự đặc biệt được escape đúng ngữ cảnh nhúng. Khởi tạo widget từ payload bằng text node và tài nguyên gói sẵn. Ghi cảnh báo khi dữ liệu chi tiết đã giới hạn; báo cáo không thay thế CSV/XLSX toàn dữ liệu.
- Chốt atomic theo khả năng sink. Tạo Blob/URL sau finish và kiểm artifact theo manifest; writer hỗ trợ stream chỉ báo tải xong khi commit/close thành công. Nếu không hủy được sink dở, báo đường dẫn hiển thị được và trạng thái partial. Test T09/T14/T22 kiểm bằng reader độc lập.

## Dashboard khi xuất

Sau khi có verified run, người dùng có thể chọn đề xuất API hoặc tạo biểu đồ ngoại tuyến. HTML nhúng biểu đồ và số liệu tổng hợp. Với equal_split, mỗi dòng đóng góp một lượt vào từng thể loại riêng biệt và chia đều giá trị cộng giữa các thể loại trong dòng. Dòng thiếu thể loại bị loại khỏi phép nhóm đó. Tổng lượt theo thể loại có thể lớn hơn số dòng phim.

Bảng CSV thể loại tùy chọn chứa source_rid, element_index (đếm từ 0) và genre lấy từ cột nguồn của lần chạy verified. Mỗi phần tử có giá trị chuỗi hợp lệ giữ vị trí riêng, kể cả phần tử trùng tên. Bảng này dùng để truy vết và không lặp lại doanh thu.

Khi đếm phim theo thể loại, mỗi movie_id hoặc film_id có giá trị chỉ được tính một lần trong từng nhóm. Dòng thiếu mã phim được đếm theo dòng.
