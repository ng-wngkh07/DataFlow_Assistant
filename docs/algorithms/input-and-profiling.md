# Workflow nhập file và dựng snapshot

Tham chiếu [đặc tả](../product/requirements.md), DF-R01–DF-R03 và DF-R11. Input gồm File, thông số lựa chọn và requestId. Output là dataset revision với bảng gốc, lựa chọn cần xác nhận hoặc mã lỗi và locator.

## 1. Bốn cổng nhập

| Cổng | Xử lý | Điều kiện chuyển pha |
|---|---|---|
| 1 · Định dạng và ngân sách | Dùng extension làm gợi ý, kiểm cấu trúc file thực. Kiểm bytes trước cấp phát. Kiểm đúng UTF-8 và chỉ gỡ BOM đầu file. Với XLSX xác nhận cấu trúc OOXML và giới hạn nén/giải nén. | Xác định parser hợp lệ. Tệp đã mã hóa, định dạng cũ ngoài phạm vi, dữ liệu malformed và vượt trần có hướng xử lý cụ thể. |
| 2 · Bảng có dữ liệu | Chọn bảng/sheet có dữ liệu, loại vùng chỉ có style. Tách file rỗng, chỉ header, tất cả ô trắng, sheet đã chọn rỗng và không có sheet hiện phù hợp. | Có bảng ứng viên. Nhiều sheet/bảng hợp lệ yêu cầu chọn khi cấu hình chưa xác định. |
| 3 · Schema | Kiểm CSV độ rộng bản ghi, tiêu đề, delimiter. Với XLSX xử lý vùng dùng và ô gộp. Với JSON chọn mảng record, trải phẳng object theo cấu hình. | Có schema hình chữ nhật theo định dạng, vị trí nguồn và cấu hình rõ. Khi có hơn một cách đọc hợp lệ trả lựa chọn. |
| 4 · Kiểu và vai trò sơ bộ | Gắn ID cột theo thứ tự, giữ nhãn gốc, sinh nhãn hiển thị cho cột trống/trùng. Dùng mẫu có giới hạn và alias VI/EN để gợi ý cột khóa, ngày, số và danh mục. | Công bố snapshot. Bảng tổng quát dùng fallback. Vai trò chưa xác nhận được chuyển sang hồ sơ hoặc bước hỏi. |

Phân biệt các mã họ IMP01–IMP12. Đầu ra chỉ chứa lựa chọn ở máy và lượng thông tin đủ cho bước tiếp, ví dụ tên sheet, bản ghi lỗi hoặc đoạn header đã giới hạn.

## 2. Thuật toán parser

### CSV

1. Đọc Blob theo lô phù hợp ngân sách, dùng decoder strict để giữ byte sequence nối giữa các batch. Máy trạng thái xử lý trường chưa quote, trường đang quote, dấu quote có thể là kết thúc/escape, và phân cách bản ghi. Giữ CRLF, quote kép lặp và xuống dòng trong trường quote.
2. Thử dấu phẩy, chấm phẩy và tab trên bản ghi logic hoàn chỉnh. Xếp ứng viên theo độ nhất quán bề rộng và evidence dùng delimiter. Trường hợp hòa hoặc một cột khó phân biệt với text tự do yêu cầu xác nhận. Header thiếu hoặc lệch dòng hỗ trợ cấu hình người dùng.
3. Dùng parser đã chọn kiểm phần còn lại. Mỗi logical record có số record và vị trí dòng bắt đầu. Dòng thiếu/dư trường, quote chưa đóng và encoding sai trả lỗi cụ thể. Giá trị trường giữ chuỗi đã decode và vị trí gốc.

### XLSX

1. Kiểm ZIP directory và mục OOXML cần thiết. Tính bytes nén, lượng giải nén thực và entry count trong lúc đọc. Chặn entry vượt phạm vi thư mục ảo, cấu trúc bất hợp lệ, dữ liệu đã mã hóa hoặc loại workbook chưa hỗ trợ. Chỉ chuyển phần đã qua giới hạn cho workbook parser.
2. Tạo danh sách sheet hiển thị có dữ liệu, cho người dùng chọn. Tính vùng dùng từ ô có dữ liệu, có trần tọa độ và ô logic. Với merged cell, giữ giá trị ở ô neo và ghi cảnh báo vùng.
3. Lưu raw cell type, số, chuỗi, lỗi ô, số ngày serial và hệ ngày workbook. Lưu công thức và cache ở metadata riêng. Giữ representation chữ số có thể chứng minh từ file. Khi nguồn đã lưu dạng số làm mất chữ số, báo giới hạn. Khôi phục phần hiển thị số 0 đầu khi có mẫu zero-mask đơn giản đủ bằng chứng.

### JSON

1. Parse UTF-8 strict. Lexer giữ lexeme số, kiểm khóa trùng trong một object trước khi ghi vào cấu trúc dữ liệu. Giới hạn độ sâu, số record, ô logic, bytes và trường trong từng batch.
2. Nhận mảng record hoặc thuộc tính cấp trên được chọn rõ. Dùng thứ tự gặp khóa lần đầu, mã hóa đường dẫn có escape và giữ thông tin bảng/cột nguồn. Nếu đường dẫn không ánh xạ duy nhất, báo vị trí. Mảng lồng yêu cầu cấu hình biểu diễn đã hỗ trợ.
3. Ghi trạng thái khóa vắng khác null. Giá trị số chính xác giữ lexeme; parser typed sau này chọn kiểu theo vai trò và chính sách. Sau khi schema cố định, hoàn tất các marker missing còn lại theo record.

## 3. Nạp vào worker và công bố

- Ghi canonical theo batch. Chiếu cột raw và metadata công thức theo cấu trúc cần thiết. Tính row count, cột, ô logic, kích thước và hash byte nguồn theo luồng ingest. Cập nhật hash đúng thứ tự chunk để revision độc lập với kích cỡ chunk. Duy trì nguồn bất biến.
- Revision nhận diện nguồn và parser settings đã chuẩn hóa. Gắn rid theo thứ tự nguồn và locator ngay khi tạo record. Tái nhập với cấu hình khác tạo revision và preview mới.
- Khi chưa qua mọi cổng, quan hệ còn ở stage import. Hủy hoặc vượt ngân sách giải phóng stage. Công bố bảng, revision và capability sau khi xác minh shape, số dòng/cột và trạng thái lỗi cuối.
- Group/viết chẩn đoán chỉ sau khi đã khóa snapshot. Giới hạn hàng preview, tối ưu số bản sao dữ liệu và tránh đẩy bảng đầy đủ lên main thread.

Các ca bắt buộc gồm multiline CSV, BOM, UTF-8 sai, cột đơn, tệp header-only, kiểu dữ liệu tổng quát, XLSX đầu sheet rỗng, ô gộp, giải nén vượt trần, JSON key trùng, số lớn và missing/null. Xem T02, T03 và T12 trong [ma trận nghiệm thu](../quality/acceptance.md).

## 4. Chính sách admission chi tiết

- Gate 1 lấy `file.size` trước khi đọc. Chỉ cho danh sách phần mở rộng dự án. Khi chữ ký sai với định dạng đã chọn, trả `INPUT_UNSUPPORTED` hoặc `INPUT_MALFORMED` theo cấu trúc quan sát được. ZIP có khai báo bytes chưa đủ chứng minh trần: đếm số byte thực qua bộ đọc giới hạn và dừng khi vừa vượt, rồi mới cấp phần hợp lệ cho parser. Trong P0, xác nhận parser không tự giải nén lại đầu vào chưa kiểm.
- Gate 2 dùng dữ liệu thực, bỏ hàng trống hoàn toàn ở rìa bảng, giữ hàng trống nằm trong phạm vi và đánh giá chính sách thiếu riêng. CSV/JSON giữ thứ tự record. XLSX giữ sheet ID và tọa độ vật lý. Không tự bỏ record lệch width.
- Gate 3 CSV có thể nhập một cột khi người dùng đã xác nhận cấu trúc. JSON v1 chấp nhận root array records hoặc một trường cấp trên có dạng đó. Object lồng dùng đường dẫn JSON Pointer escape; array lồng chỉ cho chế độ scalar JSON text đã chọn và trong trần ô, các cấu hình khác trả lý do. Giới hạn độ sâu tính cả root.
- Gate 4 dùng tính nhất quán tên và dữ liệu để gợi role; cột tên “Ngày” chứa toàn mã vẫn có thể được giữ như text. Bảng không khớp các gói ngành được đưa sang hồ sơ tổng quát. Đánh giá toàn cột trước bất kỳ phép chuyển kiểu có ghi.
- CSV record/startLine và địa chỉ XLSX dùng chỉ số một-based. JSON Pointer dùng chỉ số array zero-based. rid là ordinal one-based trong bảng đã chọn. Kết quả `NEEDS_INPUT` giữ lựa chọn nhỏ đủ để nhập lại, stage chưa công bố được giải phóng. Lỗi thực thi thuộc [workflow lỗi](error-handling.md); các phép kiểm hồ sơ nằm trong [workflow hồ sơ](profiling-and-scoring.md).
