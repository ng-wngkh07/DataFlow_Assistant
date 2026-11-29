# Workflow lưu và dùng lại recipe

Nhận plan chuẩn hóa sau khi bỏ giá trị gắn nguồn hoặc cấu hình slot rõ. Trả recipe cục bộ, hoặc draft mới sau rebind.

## Lưu, đọc và liên kết lại

- Tạo recipe từ plan chuẩn hóa. Lưu version, tên, thứ tự, op, cấu hình không nhạy cảm, role/type binding, slot cho locale hoặc tham số phải nhập lại. Không lưu file, nhãn gốc, giá trị ô, địa chỉ, tên, câu hỏi hoặc khóa API trong recipe.
- Khi tải recipe, kiểm version, trường, kích thước, shape. Migration phải tạo payload hợp lệ ở version hiện hành. Với bảng mới, tái liên kết cột với role/type và lựa chọn của người dùng. Hỏi khi có nhiều cột phù hợp. Tạo draft và thực hiện trọn preview, approval mới.
- IndexedDB lỗi hoặc bị chặn thì biểu thị rõ mất khả năng lưu. Cho dùng recipe và chỉnh theo phiên nếu có thể. Reset dataset giữ recipe đã lưu. Xóa recipe theo thao tác riêng. Cache ứng viên AI nằm trong chính sách dữ liệu của gateway, có TTL và không được cấp quyền chạy.

1. Ghi trong transaction IndexedDB versioned. Dữ liệu lỗi schema khi đọc trả `RECIPE_INVALID`, không tự đổi nội dung. Migration lỗi không mất record gốc.
2. Chọn ứng viên theo role/type và grain nghiệp vụ đã xác nhận. Chuẩn hóa ID ở cột dẫn xuất, không mang ID cột `cN` của dataset cũ sang binding mới. Nếu nhiều ứng viên, đưa danh sách cho người dùng chọn. Giải tham số placeholder trước preview.
3. Khi storage bị chặn hoặc đầy, trả `STORAGE_UNAVAILABLE` và giữ bản trong RAM nếu còn ngân sách. Xóa record hoặc reset theo vòng đời tương ứng. Kiểm T10 và T21.
