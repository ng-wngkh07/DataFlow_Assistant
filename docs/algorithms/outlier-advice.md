# Workflow thống kê và tư vấn ngoại lệ

Nhận numeric column, scope tại tiền tố plan, policy đơn vị, danh sách phương pháp và lựa chọn người dùng. Trả thống kê, count từng lựa chọn và filter draft khi được chọn.

1. Chiếu projection một cột và rid. Tách missing, sai kiểu, không hữu hạn và khác đơn vị. Tính n, min, max, median, P95, P99, Q1, Q3 và IQR trên miền đủ điều kiện. Dùng thứ tự chính xác và nội suy với h = (n − 1)p; đơn vị và precision gắn vào kết quả.
2. Hiển thị KEEP (mặc định), Tukey IQR, P99 và CUSTOM. Tukey đòi n ≥ 20 và IQR > 0, giữ trong hai biên kể cả bằng. P99 dùng ngưỡng trên với n ≥ 20 trong v1, giữ cả điểm bằng ngưỡng. Với n quá nhỏ hoặc tập suy biến, tắt phương án không đủ bằng chứng và mô tả NUM10. CUSTOM yêu cầu ngưỡng typed và biên rõ.
3. Tính true/false/unknown đúng trên toàn phạm vi. Có thể dùng dãy được sắp ở bước 1 và tìm biên bằng binary search để cập nhật count khi kéo slider. Giữ sorted scratch trong giới hạn phiên và đúng scope. Khi bấm xác nhận preview, truy vấn rid và đối chiếu count lại theo [preview](preview-and-approval.md). Count loại theo policy unknown hiện riêng.
4. Nếu người dùng muốn hỏi AI, tạo summary theo bucket xác định, gồm bối cảnh nghiệp vụ đã chọn và tỷ lệ bị ảnh hưởng theo các phương pháp đang khả dụng. Giữ các ngưỡng/chỉ số chính xác tại máy. Nhận đề xuất method và reason code; việc chọn preview vẫn ở người dùng. Xem [workflow AI](ai-assistance.md).
5. Chuyển lựa chọn lọc tới typed predicate với ngưỡng tại máy, policy unknown và constraint đơn vị. KEEP không thêm step. Nếu chọn median cho thống kê phân tích, sửa measure đã chọn và qua cùng preview.

T16 dùng 1–19, 100 và null. Q1 = 5,75, Q3 = 15,25, biên trên Tukey = 29,5, P99 = 84,61. Mỗi phương án loại đúng 100; null theo policy unknown. DQ15 kiểm n nhỏ và IQR = 0.
