# Danh mục lỗi và chẩn đoán DataFlow

[Đặc tả](requirements.md) quy định hành vi, [workflow lỗi](../algorithms/error-handling.md) quy định detector routing, phục hồi và trạng thái, [workflow hồ sơ](../algorithms/profiling-and-scoring.md) quy định dispatch, coverage và điểm. IMP/SCH/TXT/DAT/NUM/FX/DOM là họ chẩn đoán, có thể đi với fault giao thức tương ứng. Mã family không thay vai trò của fault code.

## 1. Danh mục mã chẩn đoán

Có **60 họ lõi và 12 họ ngữ cảnh**. Một họ sinh nhiều record cho các binding hoặc vị trí. Mỗi giai đoạn ghi họ đã kích hoạt. Cảnh báo và thiếu tiền đề có trạng thái riêng. Kiểm giá trị sai ngoài thực tế với biểu diễn hợp lệ cần quy tắc nghiệp vụ hoặc nguồn đối soát.

### 1.1. Nạp và cấu trúc file — 12 họ, DF-R02/DF-R11

| Mã | Điều kiện phát hiện | Hành vi và ca đối chiếu |
|---|---|---|
| IMP01 | Phần mở rộng hoặc cấu trúc thực tế nằm ngoài CSV, XLSX, JSON | Chặn và hướng dẫn định dạng tương thích. File XLS cũ hoặc file ảnh đổi đuôi XLSX bị từ chối. Chữ ký PNG, JPEG, ZIP hoặc OLE trong tệp mang đuôi CSV/JSON trả IMP01 trước khi giải mã UTF-8. |
| IMP02 | Dữ liệu văn bản không giải mã được bằng UTF-8 theo hợp đồng | Chặn và hướng dẫn chuyển mã. BOM UTF-8 đầu file hợp lệ, UTF-16 bị báo riêng. |
| IMP03 | File 0 byte, bảng chỉ có tiêu đề hoặc tất cả ô trống sau khi xác định cấu trúc | Chặn với mã chi tiết đúng nguyên nhân. Bảng một ô có giá trị hợp lệ vẫn được tiếp nhận nếu đã xác nhận cấu trúc. |
| IMP04 | Dung lượng, lượng giải nén, số entry, tọa độ ô, số hàng/cột/ô, độ sâu hoặc độ dài ô vượt giới hạn đang cấu hình | Chặn tại bước sớm nhất có đủ bằng chứng. Một XLSX nhỏ khi nén nhưng vượt trần giải nén phải bị chặn trước khi chuyển vào parser workbook. |
| IMP05 | Nhiều dấu phân cách CSV đều phù hợp hoặc bảng một cột chưa phân biệt được với văn bản tự do | Hỏi dấu phân cách và cấu trúc. Dấu phẩy nằm trong trường có nháy không được tính là dấu phân cách. |
| IMP06 | CSV sai quy tắc dấu nháy hoặc dòng có số trường lệch so với schema đã chọn | Chặn, trả số bản ghi logic và vị trí đầu dòng. Dòng có xuống hàng trong trường được quote đúng vẫn hợp lệ. |
| IMP07 | Chưa xác định có header, sai vị trí header hoặc phần đầu giống tiêu đề mô tả nhiều dòng | Cho chọn cục bộ dòng header hoặc chế độ không header. Hai dòng tên báo cáo phía trên bảng được bỏ qua khi người dùng đã chọn đúng dòng header. |
| IMP08 | Container OOXML hỏng, thiếu thành phần cần thiết, đã mã hóa hoặc là loại workbook chủ động ngoài phạm vi | Chặn và chỉ rõ lý do. Một tệp ZIP thông thường đổi đuôi XLSX không được mở thành workbook. |
| IMP09 | Nhiều sheet hiển thị có dữ liệu hoặc sheet được chọn rỗng; sheet ẩn bị loại khỏi lựa chọn | Hiện lựa chọn các sheet hiển thị có dữ liệu. Nếu sheet đầu rỗng và sheet sau hợp lệ, cho tiếp tục với sheet sau; nếu không còn bảng hợp lệ, dừng. |
| IMP10 | Sheet có ô gộp giao với vùng dữ liệu | Cảnh báo kèm dải ô; giữ giá trị ô góc neo theo đặc tả. Vùng A2:A3 gộp chỉ có giá trị ở A2. |
| IMP11 | JSON sai cú pháp hoặc trùng khóa trong cùng object | Chặn trước khi parser ghi đè giá trị. Object có hai khóa id phải báo lỗi tại bản ghi, kể cả khi hai giá trị giống nhau. |
| IMP12 | JSON có nhiều bảng ứng viên, mảng lồng chưa có cách biểu diễn, hình dạng ngoài phạm vi hoặc đường dẫn cột va chạm khi trải phẳng | Hỏi chọn bảng/cấu hình nếu xử lý được; nếu vượt khả năng thì dừng. Thuộc tính tên có dấu chấm và đường dẫn lồng phải giữ riêng khi mã hóa được, hoặc báo va chạm rõ ràng. |

### 1.2. Schema và giá trị thiếu — 8 họ, DF-R02/DF-R03/DF-R05

| Mã | Điều kiện phát hiện | Hành vi và ca đối chiếu |
|---|---|---|
| SCH01 | Header rỗng hoặc trùng nhãn hiển thị | Cấp ID ổn định từng cột, cảnh báo và đề xuất đổi nhãn. Hai cột có nhãn Mã vẫn mang hai ID riêng. |
| SCH02 | Nhãn quá chung, nhiều ứng viên cùng vai trò hoặc nhãn mâu thuẫn với dữ liệu | Giữ bảng hợp lệ. Mời xác nhận khi cần liên kết thao tác vào cột. Cột tên Ngày toàn mã chuỗi có thể tiếp tục ở chế độ tổng quát. |
| SCH03 | Thuộc tính JSON vắng mặt, null tường minh hoặc ô rỗng tường minh | Giữ dấu hiệu nguồn riêng và đếm theo chính sách. Hai bản ghi có và không có trường x phải phân biệt được kể cả khi hiển thị giống nhau. |
| SCH04 | Ô chỉ gồm khoảng trắng hoặc chứa ký hiệu ứng viên như N/A, null, dấu gạch | Báo số lượng theo loại. Chỉ coi chuỗi ký hiệu là thiếu khi chính sách cột xác nhận. Mã sản phẩm N/A vẫn có thể hợp lệ. |
| SCH05 | Cột đã khai báo bắt buộc có giá trị thiếu | Báo tọa độ; chỉ gợi ý điền theo chính sách đã duyệt. Cột tùy chọn có ô rỗng không thất bại quy tắc bắt buộc. |
| SCH06 | Cột có kiểu đích được xác nhận nhưng gặp cell sai kiểu | Báo riêng sai kiểu và thiếu; giữ giá trị gốc mặc định. true trong cột số tiền bị đánh dấu; boolean trong cột trạng thái phù hợp thì đạt. |
| SCH07 | Muốn điền bằng thống kê nhưng không có giá trị hợp lệ hoặc phạm vi tính không tương thích | Chặn bước điền bằng thống kê; cho chọn bỏ qua hoặc giá trị nhập tay có kiểu. Cột toàn null không có trung vị. |
| SCH08 | Không có phần tử đủ điều kiện cho tiêu chí điểm hoặc tỷ lệ bao phủ quá thấp để diễn giải | Hiển thị mẫu số và trạng thái không có điểm khi mẫu số bằng 0. Kết quả giữ lại 0 dòng không có điểm sức khỏe. |

### 1.3. Văn bản, mã định danh và trùng lặp — 10 họ, DF-R03/DF-R05

| Mã | Điều kiện phát hiện | Hành vi và ca đối chiếu |
|---|---|---|
| TXT01 | Khoảng trắng đầu/cuối hoặc khoảng trắng lặp theo chính sách cột | Đề xuất trim hoặc gộp khoảng trắng. Tên có hai khoảng trắng giữa từ chỉ đổi khi lựa chọn gộp đã duyệt. |
| TXT02 | Chuỗi khác biểu diễn Unicode NFC dù hiển thị tương đương | Đề xuất NFC cho cột phù hợp, quét lại trùng. Chữ ế dựng từ dấu kết hợp và ký tự ghép sẵn phải có cùng kết quả NFC. |
| TXT03 | Biến thể hoa/thường hoặc cách viết tên khác chuẩn đã khai báo | Cho chọn đổi chữ theo locale; preview các giá trị bị đổi và cặp có nguy cơ nhập chung. Từ viết tắt như HCM cần được nhìn thấy trước khi duyệt Title Case. |
| TXT04 | Ký tự điều khiển hoặc vô hình gây khác biệt theo chính sách cột | Cảnh báo vị trí, hiển thị có thể đọc được và giữ mặc định. Ký tự zero-width trong mã dùng để đối chiếu phải được hiện trong chẩn đoán; chuỗi có chủ đích cần giữ được. |
| TXT05 | Mã định danh có số 0 đầu, có biểu diễn số hoặc có dấu hiệu mất biểu diễn chữ số nguồn | Giữ kiểu text khi đọc được dữ liệu nguồn; cảnh báo khi nguồn đã mất chữ số. 0012 từ CSV vẫn là 0012; XLSX chỉ lưu số 12 và không có mẫu hiển thị đủ bằng chứng thì cần người dùng xác nhận nếu muốn đệm số 0. |
| TXT06 | Khóa đơn/ghép đã chọn không đầy đủ | Báo tỷ lệ khóa có thể so sánh; mặc định giữ dòng khóa thiếu. Hai dòng thiếu cùng một thành phần khóa không được gộp với nhau. |
| TXT07 | Hai hay nhiều dòng có bộ giá trị gốc giống chính xác theo chính sách so sánh | Liệt kê nhóm và dòng có thể loại. Có thể đề xuất giữ dòng có thứ tự nguồn nhỏ nhất khi người dùng chọn dedup toàn dòng. |
| TXT08 | Khóa đầy đủ trùng, có thể kèm nội dung khác | Tách trùng khóa khỏi trùng toàn dòng; hiện các cột mâu thuẫn, đề xuất chính sách giữ dòng. Hai dòng cùng mã đơn nhưng khác mã dòng hàng cần xem lại khóa trước khi xóa. |
| TXT09 | Chuẩn hóa hoặc điền dữ liệu khiến các giá trị khác nhau ban đầu thành cùng khóa | Quét lại trên trạng thái preview; hiện nhóm mới tạo và tính số dòng chính xác. KH01 và KH01 có khoảng trắng cuối tạo nhóm trùng sau trim. |
| TXT10 | Mã không khớp mẫu trích xuất đã khai báo hoặc mẫu tạo va chạm với khóa đầu ra | Báo giá trị lỗi, giữ cột nguồn, tạo cột mới khi đã duyệt. Mã thiếu dấu phân cách không được sinh giá trị giả. |

### 1.4. Ngày, giờ và lịch — 11 họ, DF-R03/DF-R05

| Mã | Điều kiện phát hiện | Hành vi và ca đối chiếu |
|---|---|---|
| DAT01 | Giá trị ngày không khớp định dạng được kiểm tra hoặc chứa giá trị sai kiểu | Giữ và gắn cờ từng ô. Chuỗi abc trong cột ngày đã xác nhận bị loại khỏi tập giá trị đủ điều kiện cho phép lọc theo ngày. |
| DAT02 | Giá trị khớp mẫu nhưng ngày không tồn tại trong lịch | Kiểm tra năm nhuận, ngày và tháng. 29/02/2025 lỗi; 29/02/2024 hợp lệ theo DMY. |
| DAT03 | DMY/MDY đều có thể áp dụng và cho kết quả khác nhau | Yêu cầu định dạng trước khi ghi. Với toàn bộ cột chỉ có 03/04/2026, cần lựa chọn; 04/04/2026 cho cùng kết quả ở cả hai cách. |
| DAT04 | Cột có bằng chứng loại trừ theo cả hai hướng DMY và MDY hoặc trộn biểu diễn ngày mà một chính sách không bao phủ | Báo các nhóm định dạng và các dòng mâu thuẫn. 13/02/2026 và 02/13/2026 khiến chọn riêng DMY không xử lý được cả cột; giữ ô chưa xử lý hoặc hỏi chính sách tách nhóm. |
| DAT05 | Giá trị số có thể là serial ngày XLSX nhưng metadata hoặc hệ ngày chưa xác định | Dùng metadata workbook và kiểm tra vai trò cột. Hai workbook dùng hệ 1900/1904 cần có kết quả riêng; mã số trong cột ID không bị diễn giải là ngày. |
| DAT06 | Serial Excel 60 trong hệ 1900 | Báo ngày giả và giữ biểu diễn để xem lại. Ca cạnh biên 59 và 61 được đối chiếu độc lập. |
| DAT07 | Ngày và timestamp/time trộn nhau, hoặc cắt giờ/tự đổi múi giờ làm mất ý nghĩa | Hỏi chính sách nếu thao tác cần đổi độ chi tiết; giữ gốc nếu chưa duyệt. Timestamp 23:30 không tự làm tròn thành ngày khác. |
| DAT08 | Ngày sinh sau ngày tham chiếu hoặc tuổi ngoài khoảng đã chọn | Cảnh báo theo vai trò ngày sinh đã xác nhận; fixture cố định ngày tham chiếu. Ngày lên lịch tương lai ở cột giao hàng không bị áp quy tắc ngày sinh. |
| DAT09 | Quan hệ trước–sau giữa hai cột thời gian vi phạm chính sách | Chỉ bật khi hai vai trò/độ chi tiết đã xác nhận. Ngày giao trước ngày đặt bị gắn cờ; thời điểm bằng nhau được xử lý theo yêu cầu nghiệp vụ. |
| DAT10 | Khoảng lọc bất hợp lệ, có khả năng qua đêm hoặc giới hạn chưa rõ bao gồm biên | Yêu cầu chính sách khoảng và tính xem trước. Khoảng 22:00–02:00 cần lựa chọn qua đêm khi lọc theo giờ. |
| DAT11 | Năm hai chữ số hoặc độ chính xác ngày thiếu làm cho nhiều ngày/năm có thể phù hợp | Yêu cầu quy ước hoặc giữ nguyên. Chuỗi 05/06/26 không tự đoán thế kỷ; một trường chỉ tháng-năm không được điền ngày 01 ngầm. |

### 1.5. Số, tiền, đơn vị và ngoại lệ — 10 họ, DF-R03/DF-R05/DF-R07

| Mã | Điều kiện phát hiện | Hành vi và ca đối chiếu |
|---|---|---|
| NUM01 | Dấu phân cách thập phân/hàng nghìn có nhiều cách đọc hoặc cột trộn locale | Yêu cầu quy ước nếu cách đọc ảnh hưởng giá trị. 1,234 có thể là 1234 hoặc 1.234; không tự đổi tiền. |
| NUM02 | Nhóm hàng nghìn, dấu, ngoặc âm, ký hiệu tiền hoặc phần số sai cú pháp theo locale đã chọn | Giữ và báo nguyên nhân. Chuỗi 12,34,56 không đạt quy ước gom nhóm ba chữ số. |
| NUM03 | Giá trị không hữu hạn hoặc biểu diễn số nằm ngoài cú pháp hỗ trợ | Gắn cờ như giá trị số không hợp lệ. NaN dạng chuỗi trong mục ghi chú vẫn được giữ như text. |
| NUM04 | Vượt phạm vi số nguyên, độ chính xác hoặc scale đích | Giữ chữ số nguồn; chặn ép kiểu có mất thông tin khi chưa có chính sách làm tròn. JSON 9007199254740993 đọc chính xác trước khi quyết định kiểu đích. |
| NUM05 | Một phép cộng/so sánh tiền dùng nhiều đồng tiền hoặc thiếu thông tin đồng tiền | Tạm chặn phép cộng, cho chọn nhóm theo đồng tiền hoặc gắn đồng tiền đã xác nhận. 100 USD + 100 VND không tạo tổng 200 có ý nghĩa. |
| NUM06 | Trộn đơn vị đo hoặc thang tỷ lệ chưa rõ | Hỏi quy ước trước tổng hợp. Giá trị 0,2 và 20% chỉ coi tương đương sau khi xác nhận thang và locale. |
| NUM07 | Dấu âm, số 0, miền giá trị hoặc phần lẻ vi phạm giới hạn đã khai báo | Gắn cờ theo cấu hình; chỉ sửa nếu có quy tắc được duyệt. Số lượng âm có thể hợp lệ nếu là dòng hoàn trả. |
| NUM08 | Phép dẫn xuất cần mẫu số dương/khác 0 hoặc toán hạng đủ dữ liệu | Báo không tính được theo lý do; loại khỏi miền đánh giá phù hợp. 0/0 hiển thị không xác định theo quy tắc tỷ lệ. |
| NUM09 | Giá trị vượt hàng rào ngoại lệ thống kê trên tập đủ điều kiện | Cảnh báo kèm phương pháp, số mẫu và ngưỡng; không tự xóa. Fixture có IQR > 0 và đúng một điểm ngoại lệ phải gắn cờ đúng dòng. |
| NUM10 | Mẫu quá nhỏ, IQR bằng 0 hoặc số hữu hạn quá ít để áp dụng phương pháp đã chọn | Báo phương pháp chưa áp dụng và lý do. Cột gồm toàn giá trị 5 không sinh cảnh báo ngoại lệ theo Tukey. |

### 1.6. Công thức và quan hệ dẫn xuất — 9 họ, DF-R05/DF-R06

| Mã | Điều kiện phát hiện | Hành vi và ca đối chiếu |
|---|---|---|
| FX01 | Công thức XLSX không có cached value | Báo thiếu cache và tọa độ. Kể cả tham chiếu cho phép tính ra 20, cache gốc vẫn được báo thiếu. |
| FX02 | Workbook lưu giá trị lỗi như #VALUE!, #REF!, #DIV/0! | Giữ mã lỗi gốc và tọa độ; phân biệt cache lỗi với kết quả tính lại. #REF! không biến thành ô 0. |
| FX03 | Cú pháp công thức không hợp lệ hoặc biểu thức dẫn xuất không tạo được AST hợp lệ | Báo cú pháp và vị trí nếu có. SUM(A1:A3 với dấu ngoặc chưa đóng bị từ chối. |
| FX04 | Công thức hợp lệ nhưng dùng hàm/range ngoài tập hỗ trợ, tham chiếu ngoài sheet hoặc file ngoài | Báo không hỗ trợ, nêu loại phạm vi. Chỉ đánh giá phần cho phép của đặc tả v1. |
| FX05 | Công thức có vòng tham chiếu, kể cả tự tham chiếu | Phát hiện trước khi tính; báo ô tham gia vòng. A1 tham chiếu B1 và B1 tham chiếu A1 phải dừng đánh giá. |
| FX06 | Công thức hợp lệ nhưng toán hạng hoặc phép tính không hợp lệ, như text trong biểu thức số, chia 0, tràn | Báo nguyên nhân đánh giá; tái dùng quy tắc số khi phù hợp. FX06 là trạng thái của công thức, NUM08 có thể là nguyên nhân chi tiết. |
| FX07 | Giá trị cache hoặc cột dẫn xuất lệch kết quả tính lại quá quy tắc so sánh đã định | Báo giá trị kỳ vọng, giá trị quan sát, sai lệch và tọa độ. 3 × 10 = 30 nhưng cache là 29 bị đánh dấu. |
| FX08 | Phụ thuộc thay đổi hoặc dòng tham chiếu bị loại sau khi làm sạch | Báo cache gốc đã cũ đối với bảng mới. Nếu còn đủ toán hạng, đánh giá kỳ vọng sau xử lý riêng và ghi nguồn. |
| FX09 | Chuỗi tính có khác biệt về làm tròn/độ chính xác hoặc chưa có policy so sánh phù hợp | Trong đối chiếu cache XLSX, bỏ chọn chính sách sai số sẽ hiện FX09 tại ô công thức. CSV/JSON giữ giá trị đầu vào, phép kiểm công thức dẫn xuất dùng ngưỡng đã chọn. Đối chiếu tiền theo decimal và scale đã duyệt; sai số float dùng ngưỡng được công bố nếu có. |

Các trạng thái công thức cần có thứ tự đánh giá rõ. Báo cache và khả năng đánh giá bằng hai trường để một ô có thể vừa thiếu cache vừa dùng công thức ngoài tập hỗ trợ. Chỉ tính kết quả phù hợp hoặc sai lệch khi đạt điều kiện so sánh. Khi các tầng cùng báo một nguyên nhân, liên kết chẩn đoán và dùng đúng mẫu số để tránh phạt hai lần cho cùng tiêu chí.

### 1.7. Quy tắc theo ngữ cảnh — 12 họ

Bộ nhận diện ngữ cảnh có thể gợi ý quy tắc. Người dùng xác nhận vai trò cột, khóa, đơn vị, miền giá trị hoặc công thức trước khi quy tắc trở thành điều kiện kiểm tra. Các họ dưới đây tái dùng detector lõi; phần mới là cách liên kết cột, tham số và diễn giải kết quả. Có thể báo thiếu tham số hoặc chưa hỗ trợ khi thao tác hoặc kiểu biểu thức tương ứng chưa được triển khai.

| Mã / ngữ cảnh | Điều kiện hoặc loại lỗi | Ca kiểm và phương án |
|---|---|---|
| DOM01 · Bán hàng | Khóa đơn hàng không đúng cấp dữ liệu; đơn có nhiều dòng hàng; bản ghi trùng ở cấp dòng | Đơn A, dòng 1–2 cùng mã đơn vẫn hợp lệ. Hỏi khóa ghép mã đơn + mã dòng hoặc khóa khác; chỉ dự thảo dedup khi khóa đã xác nhận. |
| DOM02 · Bán hàng | Số lượng, đơn giá hoặc mức giảm giá ngoài miền đã khai báo | Bán mới và hoàn trả có thể dùng miền khác nhau; gắn cờ âm ở luồng bán mới khi đã chọn quy tắc. Xác nhận thang % trước. |
| DOM03 · Bán hàng | Thành tiền không khớp công thức đã xác nhận | Đơn giản nhất là số lượng × đơn giá. Thuế, phí, chiết khấu và cấp làm tròn cần được khai báo; gắn cờ hoặc tạo cột kiểm chứng riêng. |
| DOM04 · CRM | Ô email/SĐT thiếu hoặc sai cấu trúc theo quy ước đã chọn | Báo cấu trúc, giữ kiểu text và số 0 đầu. Định dạng hợp lệ chỉ chứng minh cấu trúc; xác thực địa chỉ/thuê bao cần nguồn ngoài. |
| DOM05 · CRM | Hồ sơ có ngày sinh ngoài điều kiện hoặc tên có biến thể định dạng | Kết hợp DAT08 và TXT01–TXT04. Chuẩn hóa tên khi duyệt; giữ ngày sinh đáng ngờ để xác minh. |
| DOM06 · CRM | Cùng định danh đã chọn nhưng thuộc tính xung đột hoặc nhiều người dùng chung thông tin liên hệ | Hiện các cột khác nhau và nhóm ứng viên. Hai người chung SĐT không tự hợp nhất; cần xác nhận khóa và quy tắc giữ hồ sơ. |
| DOM07 · Marketing | Chỉ số đếm sai miền; quan hệ giữa hiển thị, click, chuyển đổi mâu thuẫn với phễu đã khai báo | Chỉ áp click ≤ hiển thị khi cùng phạm vi, kỳ và định nghĩa. Mô hình phân bổ khác hoặc nhiều chuyển đổi trên một click cần quy tắc khác. |
| DOM08 · Marketing | CTR/CPC/CPA hoặc tỷ lệ khác lệch công thức, sai thang % hoặc không xác định vì mẫu số 0 | Kiểm theo tử số, mẫu số, cấp tổng hợp và quy tắc làm tròn đã duyệt. CTR = 10/100 = 10%; nếu hiển thị bằng 0, báo tỷ lệ không xác định. |
| DOM09 · Tài chính/chi phí | Ngày hạch toán ngoài kỳ đã chọn hoặc chứng từ nghi trùng ở cấp dòng | So với kỳ được xác nhận. Nếu một chứng từ có nhiều bút toán, kiểm khóa ghép theo cấp dòng trước khi đề xuất dedup. |
| DOM10 · Tài chính/chi phí | Tiền tệ hoặc quy ước thu/chi mâu thuẫn; tổng không khớp công thức đã khai báo | Cùng số nhưng khác tiền tệ được tách nhóm; giá trị âm có thể là hoàn tiền. Đối chiếu tổng khi đủ trường và chính sách làm tròn. |
| DOM11 · Kho/vận hành | Mã hàng, vị trí kho, lô hoặc đơn vị không đủ để so sánh; tồn âm trái chính sách | Một SKU ở hai kho là hai dòng hợp lệ khi khóa là SKU + kho. Tồn âm chỉ gắn cờ lỗi nếu chính sách kho đó cấm. |
| DOM12 · Kho/vận hành | Phương trình tồn hoặc trình tự sự kiện vi phạm quy tắc đã xác nhận | Tồn đầu 10 + nhập 5 − xuất 3 kỳ vọng 12 nếu không có điều chỉnh. Kiểm riêng thời điểm giao trước đặt khi quy trình đã khai báo hai mốc. |

**Bảng tổng quát** dùng 60 cơ chế lõi theo kiểu dữ liệu và quy tắc được khai báo. Ví dụ, điểm thi dùng NUM07 với thang 0–10 nếu người dùng chọn, danh mục khảo sát theo tập giá trị có thể bổ sung thành quy tắc miền hữu hạn khi có nhu cầu. Các mẫu tái sử dụng này chưa được đếm thành gói ngành riêng. Lỗi như nhập nhầm 120 thành 102, bỏ sót một giao dịch hoàn toàn khỏi file hoặc ghi nhầm người với dữ liệu vẫn hợp lệ cần nguồn đối soát hoặc bằng chứng nghiệp vụ bổ sung.

Xem T04, T06, T07, T15, T16 và các ca DQ trong [ma trận nghiệm thu](../quality/acceptance.md).

## 2. Fault code theo vòng đời

Fault là kết quả của một lệnh hoặc thành phần dừng được. Diagnostic mô tả một vấn đề trong dữ liệu, có thể tồn tại trong run đã kiểm chứng. UI dùng fault code để chọn hành động và family/reason để giải thích vấn đề. Quy trình điều phối, precedence và cấu trúc record nằm trong [workflow xử lý lỗi](../algorithms/error-handling.md).

| Fault code | Điều kiện và cách nhận diện | Trạng thái và phục hồi | Ca |
|---|---|---|---|
| `INPUT_UNSUPPORTED` | Extension/kiểu workbook không hỗ trợ hoặc định dạng thực khác lựa chọn. IMP01/IMP08. | Chặn công bố. Chọn CSV UTF-8, XLSX hoặc JSON hợp lệ. | T02/T03 |
| `INPUT_MALFORMED` | Decoder strict, CSV state machine, cấu trúc OOXML, JSON lexer hoặc schema record lỗi. IMP02/IMP06/IMP08/IMP11/IMP12. | Hủy stage import. Hiện lý do và locator đầu tiên đáng tin. Chọn lại nguồn hợp lệ. | T02/T03 |
| `EMPTY_TABLE` | 0 bytes, chỉ header, toàn trắng hoặc không còn bảng dữ liệu có thể chọn. IMP03/IMP09. | Kết thúc import. Nhập file có dữ liệu hoặc chọn sheet ứng viên nếu còn. | T02/T03 |
| `AMBIGUOUS_LAYOUT` | Có nhiều cách chọn delimiter/header/sheet/table hợp lệ. IMP05/IMP07/IMP09/IMP12. | NEEDS_INPUT. Giữ File capability và options, nhập lại theo chọn. | T02/T03 |
| `RESOURCE_LIMIT` | Bộ đếm file/shape/expansion/time/resident/operation/output vượt giới hạn pha. IMP04 trong import. | Hủy phần tạm; báo ngưỡng, đơn vị, pha và hướng giảm phạm vi. Nếu verifier không đủ ngân sách, dùng UNVERIFIABLE. | T03/T12/T22 |
| `INVALID_REQUEST` / `STALE_REQUEST` | Envelope/phiên bản sai hoặc khóa generation/epoch/revision không còn hiệu lực. | Dừng trước đọc/ghi, UI nạp state đúng. Phản hồi stale bị bỏ. | T18 |
| `INVALID_PLAN` | Unknown/extra field, AST quá giới hạn, đích ghi sai, cycle hoặc thứ tự không thỏa. | Giữ draft, trả field/step path. Sửa rồi preview lại. | T05/T17 |
| `MISSING_BINDING` | Thiếu column, kiểu, grain, scope, locale hoặc policy làm kết quả chưa xác định. | NEEDS_INPUT khi giải được bằng chọn options. Giữ draft. | T05/T06/T10 |
| `PREVIEW_INCOMPLETE` | Xem mẫu được nhưng tác động cần duyệt chưa tính đủ hoặc còn điều kiện chưa đáp ứng. | Giữ kết quả phạm vi đúng, khóa grant. Thu hẹp hoặc chỉnh plan. | T18 |
| `STALE_APPROVAL` | Grant hết hạn, đã tiêu thụ hoặc không khớp digest/vòng đời/preview. | Stage không khởi động. Tạo preview/approval hợp lệ. | T05/T18 |
| `WORKER_BUSY` | Job nặng đến khi executor đang có job nặng. | UI chờ hoặc hủy rồi gửi draft mới. CANCEL/RESET vẫn có đường điều khiển. | T12/T18 |
| `CANCELLED` | Token job đã nhận cancel trước publish. | Thu hồi stage; reset giải phóng dữ liệu cũ. Không retry tự động. | T12 |
| `BROWSER_UNSUPPORTED` | Bootstrap không thỏa feature gate hoặc engine asset không thể khởi tạo trong môi trường hỗ trợ. | Hiện tính năng thiếu và lựa chọn browser/khởi chạy lại nếu lỗi tải tạm thời. | T01/T12 |
| `WORKER_LOST` / `ENGINE_FAILED` | Crash, message channel đóng, truy vấn/writer nội bộ không còn trạng thái an toàn. | Đóng generation khi mất worker; nhập lại từ File còn quyền hoặc mời chọn lại. Lỗi stage có thể giữ snapshot nếu kết nối còn tốt. | T12/T19 |
| `VERIFY_FAILED` | Readback khác kỳ vọng về rid, kiểu, ô, schema hoặc view. | Bỏ run mới, báo bước/locator và audit. Sửa nguyên nhân và tạo approval mới. | T07/T19 |
| `UNVERIFIABLE` | Readback thiếu bằng chứng, verifier vượt ngân sách hoặc không đủ đối chiếu. | Bỏ run mới, khóa xuất. Giảm scope hoặc ngân sách được xác nhận. | T07/T19 |
| `EXPORT_FAILED` | Writer/sink lỗi, sai số dòng, format vượt khả năng hoặc kết thúc thiếu xác nhận. | Giữ verified run, trả format, count và sink status. Có thể xuất lại. | T09/T14/T22 |
| `RECIPE_INVALID` / `STORAGE_UNAVAILABLE` | Schema/migration recipe sai hoặc IndexedDB lỗi/bị chặn. | Giữ record gốc khi có, cho dùng draft phiên hoặc tạo recipe tương thích. | T10/T21 |
| `AI_INVALID_REQUEST` / `AI_BODY_LIMIT` | Edge từ chối method/origin/content-type/DTO hoặc body vượt bytes. | 400/403/405/413/415, 0 provider attempt. Sửa phạm vi và yêu cầu mới qua consent. | T11/T20 |
| `AI_RATE_LIMIT` / `AI_UNAVAILABLE` / `AI_TIMEOUT` | Hạn mức, provider/response không sử dụng được hoặc deadline. | 429/503/504. Hiện fallback tại máy. Chỉ retry chủ động, theo retryAfter nếu có. | T11/T20 |

Lỗi dữ liệu chạy qua bốn họ xử lý: chọn cách đọc/binding, cảnh báo giữ giá trị, tạo draft chuẩn hóa có duyệt, hoặc chặn khi thiếu bằng chứng. Ví dụ DAT03 cần chọn format, TXT09 tạo cảnh báo collision khi kiểm preview, NUM05 chặn aggregate cùng nhóm, FX07 giữ giá trị cache đã có và hiện đối chiếu. [Chuẩn hóa](../algorithms/normalization-and-transforms.md), [công thức](../algorithms/formula-checking.md) và [ngoại lệ](../algorithms/outlier-advice.md) định nghĩa phép kiểm và phương án cụ thể.
