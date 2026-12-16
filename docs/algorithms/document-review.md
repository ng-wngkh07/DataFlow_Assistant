# Kiểm tra tài liệu và ảnh

Chọn bảng để xử lý cột hoặc chọn tài liệu để giữ đoạn và số dòng. TXT, Markdown và LOG có thể dùng cả hai chế độ. Chặn ZIP độc lập. Với Office, chỉ đọc các phần cần thiết cho loại tệp tương ứng, không chạy macro hoặc tải tài nguyên liên kết.

| Đầu vào | Bản trích và nguồn đối chiếu | Phạm vi |
|---|---|---|
| PDF, PNG, JPEG, WebP | Xác nhận gửi toàn bộ tệp đến máy chủ. Router Study-Agent dùng lớp văn bản hoặc OCR rồi trả CSV. | 25 MiB, 30 trang mặc định. Có thể gửi cùng tệp và chọn riêng một trang qua X-DataFlow-Page, đánh số từ 1. Gateway tách trang bằng PyMuPDF trong môi trường Agent rồi chuyển cho router. Cột page trong bản trích lúc này tính từ 1 trong phần đã tách, tên tệp chứa số trang gốc. Bộ suy bảng chỉ xét 2.000 dòng đầu, có thể bỏ dòng lệch cấu trúc và tọa độ. |
| DOCX, PPTX | Đọc đoạn trong word/document.xml và từng phần slide tại trình duyệt, giữ đường dẫn phần và số đoạn. | Không cam kết thứ tự trực quan, ghi chú, đầu trang, ảnh và bảng phức tạp. Tệp 25 MiB, 2.048 mục, 8 MiB mỗi phần được chọn và tổng 24 MiB sau giải nén. |
| TXT, Markdown, LOG, SRT, VTT | UTF-8, giữ số dòng gốc, bỏ dòng trắng. Mốc phụ đề vẫn là văn bản. | Đọc từng phần tối đa 2 MiB, cắt ở LF. Số dòng tính trong phần, tên nguồn ghi byte bắt đầu. 100.000 dòng nội dung mỗi phần, 16 KiB mỗi dòng. |
| XLSX | Tìm PNG, JPEG, WebP trong xl/media. Chọn OCR từng ảnh hoặc mở bảng gốc. | Lần theo quan hệ workbook → worksheet → drawing → media để hiển thị ô neo đầu tiên của từng lần dùng ảnh. Dấu ? chỉ ảnh chưa rõ vị trí. Ảnh có thể thuộc sheet ẩn. Không tự tải lên hay ghi OCR vào ô. Trình nhập bảng vẫn hoạt động nếu không đọc được danh sách ảnh. |

## Xác nhận và kiểm chứng

1. Khi có cảnh báo chỉ dẫn đáng ngờ, chặn đánh giá và chuyển bản trích sang bảng. Luôn coi văn bản OCR là dữ liệu không tin cậy.
2. Hiển thị tối đa 3.000 ký tự. Khi người dùng chọn đánh giá, gửi đúng phần này qua POST /api/bridge/study-agent/review-excerpt với version 1 và excerpt cho Study-Agent MLX trên máy chủ. Tối đa 300 dòng có nội dung, 16 KiB trên đường truyền.
3. Chỉ chấp nhận số dòng trong phần hiển thị và một mã none, ocr, duplicate, inconsistent hoặc truncated. Đối chiếu lặp chính xác sau NFC và trim. Các cảnh báo khác là giả thuyết. Model không có quyền gọi công cụ, sửa tệp hoặc đồng bộ.
4. Chọn chuyển bản trích sang bảng rồi mới dùng quy trình bảng. Hỏi AI gửi DTO đã duyệt. Đồng bộ riêng sau kiểm chứng gửi tên, schema, tóm tắt và tối đa 150 dòng mẫu. Kiểm tra số dòng tổng, record_id, chunk_count dương, visibility private_enrichment và citable false. Không dùng làm tập huấn luyện.

## Điều kiện triển khai

Gateway Node đọc DATAFLOW_GEMINI_API_KEY từ môi trường máy chủ. DATAFLOW_STUDY_AGENT_URL trỏ tới router Study-Agent. DATAFLOW_STUDY_AGENT_ROOT là đường dẫn tuyệt đối đến mã Study-Agent tin cậy trên macOS. Gateway dùng .venv/bin/python, TrainedModelClient mặc định và bộ điều phối GPU của Agent. Không chuyển khóa cloud cho tiến trình con. Cờ studyLocalConfigured chỉ xác nhận cấu hình đường dẫn. Kiểm tra suy luận bằng yêu cầu có dữ liệu tổng hợp.

Giới hạn theo tiến trình trước khi đọc thân yêu cầu. Nhóm AI tối đa 60 lượt/phút và 6 đồng thời, bridge 24 và 2, đánh giá đoạn trích 6 và 1. Quota gateway riêng vẫn có hiệu lực. Thời hạn đọc thân 30 giây. Trước khi mở công khai cần xác thực chủ kho, giới hạn phân tán và bảo vệ lưu lượng tại reverse proxy. Origin không xác thực danh tính. Không cho người dùng khác nhau ghi chung kho.

## Đối chiếu tại trình duyệt

Worker nhập bản trích và bảng tham chiếu CSV hoặc XLSX bằng adapter bảng, tối đa 8 MiB, 20.000 dòng và 200.000 ô mỗi bên. Bảng phải xác định được tiêu đề và trang tính. Người dùng chọn cột khóa và giá trị cho từng bên. Khóa được trim và chuẩn hóa NFC, giá trị hiển thị so chính xác. Khóa rỗng hoặc trùng cần xác nhận, tiếp đó kiểm thiếu bản ghi, thiếu giá trị và khác giá trị. Giao diện hiển thị 20 ngoại lệ đầu, JSON lưu mọi nhóm với locator, cột được chọn, tên nguồn và neo nếu có. Locator của bản trích chỉ đến dòng CSV, không suy ra tọa độ PDF. Chọn riêng một trang nếu cần định danh trang. Tệp đối chiếu chứa dữ liệu gốc và chỉ tải về máy.

Để dùng chung hạn mức theo nhóm giữa các máy chủ, cấu hình DATAFLOW_QUOTA_REST_URL HTTPS và DATAFLOW_QUOTA_REST_TOKEN cho Redis REST có quyền EVAL, INCR và EXPIRE. Bộ đếm có TTL 60 giây từ lượt đầu. Khi cấu hình thiếu hoặc dịch vụ lỗi, trả 503. Không cấu hình cả hai thì chỉ giới hạn trong tiến trình. Không gửi nội dung hoặc địa chỉ người dùng tới Redis. Vẫn cần giới hạn kết nối và lưu lượng mạng ở tầng biên.

Đồng bộ kho riêng chỉ chấp nhận trình duyệt dùng origin loopback và kết nối trực tiếp trên máy chủ. Truy cập qua proxy hoặc tên miền công khai trả 403 PRIVATE_SYNC_LOCAL_ONLY. Không ánh xạ kho của chủ máy thành kho chung. Phải có cơ chế phân quyền và tách kho theo tài khoản trước khi mở ghi qua mạng.
