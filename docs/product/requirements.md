# Đặc tả kỹ thuật DataFlow Assistant

Đặc tả chuẩn để triển khai KNdataflow v1, dựa trên [báo cáo định hướng ngày 29/11/2026](../../KNdataflow_Bao_Cao_San_Pham_Chi_Tiet.md). [README](../../README.md) giới thiệu ứng dụng và trạng thái dự án. [Workflow tổng thể](data-quality-workflow.md) dẫn đến thuật toán, hợp đồng và ca nghiệm thu theo từng công đoạn.

## 1. Phạm vi, đầu vào và đầu ra

Ứng dụng web Live URL dành cho người làm việc với bảng bán hàng, CRM, marketing, tài chính, kho và bảng tổng quát. Một lần nhập xử lý một bảng từ CSV UTF-8, một sheet hiển thị trong XLSX hoặc một mảng đối tượng JSON. Hệ thống hướng dẫn xác định cách đọc, chẩn đoán, tạo workflow làm sạch, xem tác động, duyệt, thực thi, kiểm chứng, phân tích và tải kết quả. Nguồn luôn truy được đến tọa độ ban đầu trong phiên.

| ID | Yêu cầu bắt buộc |
|---|---|
| DF-R01 | App mở qua HTTPS. Sau khởi tạo, toàn bộ đường import tới export hoạt động trong trình duyệt khi ngắt mạng. File và bản ghi nguồn giữ tại máy. |
| DF-R02 | Bốn cổng nhập kiểm định dạng/ngân sách, bảng có dữ liệu, schema và kiểu/vai trò. Với lựa chọn mơ hồ, trả ngữ cảnh và điều kiện tiếp tục. |
| DF-R03 | Giữ snapshot bất biến, định danh dòng/cột, biểu diễn nguồn, chẩn đoán có locator và mẫu số. Hồ sơ ghi phần đã kiểm, chưa kiểm, loại theo chính sách. |
| DF-R04 | Cho tạo và chỉnh draft, xem tác động, chọn cách xử lý mơ hồ và duyệt một plan cụ thể. Thu hồi grant khi dữ liệu, plan hoặc policy liên quan đổi. |
| DF-R05 | Chạy đúng chín thao tác nghiệp vụ được đăng ký, trong đó `load_data` là IMPORT. Quyền đọc/ghi, tập dòng, kiểu, thứ tự và schema của mỗi variant phải rõ. |
| DF-R06 | Kiểm chứng độc lập theo bước và lần đọc lại cuối. Chỉ run đã kiểm chứng có quyền xuất. Trạng thái kiểm chứng thực thi và chẩn đoán chất lượng hiển thị riêng. |
| DF-R07 | Dashboard hỗ trợ sáu họ biểu đồ, bộ lọc theo view, điều kiện dữ liệu, đơn vị, tổng số quan sát và giới hạn hiển thị. |
| DF-R08 | Preview hiển thị tối đa 1.000 dòng. CSV và XLSX chứa toàn bộ dòng đã xác minh theo schema và thứ tự của run. HTML là báo cáo độc lập dùng offline. |
| DF-R09 | Recipe có phiên bản, lưu tại máy, liên kết lại cột trên bảng mới, preview và duyệt lại. Storage lỗi có chế độ phiên. |
| DF-R10 | Local planner hoạt động với 0 lượt AI. PLAN/SUGGEST tùy chọn theo yêu cầu chủ động, xem đúng payload và đồng ý theo lượt. Mẫu danh mục chỉ theo phạm vi chia sẻ đã cho phép. |
| DF-R11 | Có giới hạn tài nguyên theo từng pha, tiến độ, hủy, phục hồi worker và rào chặn phản hồi cũ. Xác minh hỗ trợ trình duyệt, mức tải và thời gian bằng đo thực. |
| DF-R12 | Giao diện VI/EN, hai chủ đề, truy cập bằng bàn phím, trạng thái và lý do theo mã, phân trang cùng phạm vi chính xác. Reset thu hồi trạng thái gắn dữ liệu. |

## 2. Kiến trúc và vòng đời

React 19, TypeScript, Tailwind CSS và React Flow phục vụ workspace. Một Web Worker điều phối DuckDB-WASM cấu hình in-memory và parser cục bộ. Lựa chọn parser XLSX khởi điểm là SheetJS sau cổng OOXML có ngân sách, với điều kiện giữ được kiểu, lexeme cần thiết, công thức/cache và chặn giải nén ngoài phạm vi. V1 chạy một job dữ liệu nặng mỗi tab. Cấu hình WASM một luồng, tài nguyên engine/parser cùng nguồn, không tự tải extension. Các quyết định tương thích phiên bản được xác minh tại P0.

Worker sở hữu snapshot, hồ sơ, preview, stage và verified run. Zod strict kiểm các điểm nối. Compiler thực thi bằng template hữu hạn với literal đã bind. Verifier dùng ngữ nghĩa tham chiếu độc lập và đọc lại quan hệ thực tế. UI giữ quyền truy cập File trong vòng đời phiên, xử lý thao tác người dùng, render DTO có giới hạn và thu hồi URL khi reset. IndexedDB giữ recipe và cache ứng viên đủ điều kiện. Static host và edge cùng origin, sử dụng cấu hình tải tài nguyên xác định và khóa provider phía edge.

Luồng chính là IMPORT → PROFILE → DRAFT → PREVIEW → APPROVE → RUN → VERIFY → VIEW/EXPORT. Nguồn ứng viên từ thao tác nhanh, editor, recipe hoặc AI đều đi qua đúng một validator, preview và phê duyệt. Các bộ lọc view, trang và chart không sửa run. [Kiến trúc](../architecture/system-design.md) và [workflow tổng thể](data-quality-workflow.md) chỉ rõ chủ sở hữu và đường phục hồi.

## 3. Dữ liệu, định danh và quyền công bố

- **Snapshot.** Revision gắn với hash byte nguồn và cấu hình parser chuẩn hóa. Generation của worker và dataset epoch phân biệt vòng đời, kể cả khi nhập lại đúng file. `rid` tăng theo thứ tự bản ghi nguồn, `cN` ổn định theo schema, cột dẫn xuất có ID được cấp khi tạo draft. Locator gồm số record và dòng bắt đầu của CSV, sheet/tọa độ XLSX hoặc JSON Pointer.
- **Ô canonical.** Giữ các tag missing, null, blank, text, boolean, integer, decimal, date, timestamp và error cùng lexeme/format có bằng chứng. Excel formula/cache là metadata riêng. Decimal ở wire dùng chuỗi chính xác, mã có số 0 đầu giữ kiểu text khi có bằng chứng nguồn. Chuỗi như `N/A` chỉ thành missing khi policy của cột xác nhận.
- **Policy.** Ghim version registry, alias, parser, locale, kiểu, khóa, đơn vị, ngày tham chiếu, làm tròn và quy tắc nghiệp vụ. Suy luận từ mẫu gợi ý binding và vai trò. Các phép đổi dữ liệu dùng policy đã xác nhận và quét phạm vi liên quan.
- **Plan và approval.** Plan v1 gồm tối đa 32 bước active, có thứ tự và variant strict. Empty plan xác minh identity. Digest bao gồm định dạng canonical có tag, giữ thứ tự mảng có ngữ nghĩa. Worker cấp approval một lần với TTL thử nghiệm 15 phút, gắn generation, epoch, revision, draftSeq, plan digest, policy digest và preview ID. Kết quả 0 dòng yêu cầu xác nhận riêng.
- **Run.** Manifest ghim generation, epoch, revision, plan/policy digest, schema có thứ tự, row count, audit và quyền xuất. Sử dụng `rid` làm danh tính và thứ tự nguồn. Từng grant/run bị ràng buộc với workspace hiện tại. Chỉ publish sau kiểm chứng đủ và kiểm token hủy tại biên công bố. [Giao thức worker](../contracts/worker-protocol.md) quy định envelope và trạng thái.
- **Ngân sách thử nghiệm.** XLSX tối đa 10 MiB nén, 64 MiB giải nén thực, 1.000 entry. CSV/JSON tối đa 20 MiB. Bảng tối đa 100.000 bản ghi, 100 cột, một triệu ô logic, 16 KiB mỗi ô và 8 tầng JSON tính cả root. Áp đồng thời. Đo bytes resident, giới hạn preview/aggregate/writer, deadline và thời gian hủy riêng theo môi trường. Đây là cấu hình để triển khai và đo. Ngưỡng hỗ trợ chính thức do cổng P5 xác nhận.

## 4. Allowlist và thuật toán

| Thao tác nghiệp vụ | Đường thực thi | Phạm vi được phép |
|---|---|---|
| `load_data` | IMPORT | Tạo snapshot sau bốn cổng. |
| `remove_duplicates` | `deduplicate` | Nhóm exact toàn dòng hoặc khóa đầy đủ, giữ rid nguồn nhỏ nhất. Khóa thiếu giữ mặc định. |
| `handle_missing` | `fill_missing`, hoặc `filter_rows` với predicate riêng | Điền literal hoặc thống kê xác định từ tập dòng tại bước. Việc bỏ dòng cần preview và duyệt rõ. |
| `fix_data_type` | `normalize_date`, `parse_currency` | Biến đổi theo locale, kiểu, miền, đơn vị và làm tròn đã xác nhận. Gắn cờ và giữ giá trị sai trong v1. |
| `trim_and_case` | `trim_and_case` | Chọn NFC, trim, collapse, casing theo locale. Kiểm va chạm khóa. |
| `filter_rows` | `filter_rows` | Predicate typed theo ba trạng thái. Báo true/false/unknown và tác động xóa dòng. |
| `create_calculated_column` | `derive_formula_check` chế độ create | Chỉ ghi cột đích mới. Chế độ check tạo chẩn đoán. |
| `extract_code_pattern` | `extract_code_pattern` | Mẫu hữu hạn, tạo cột mới và giữ cột nguồn. |
| `group_and_aggregate` | `aggregate_group` | Tạo view phân tích với khóa, độ đo, tập dòng và đơn vị xác định. |

`rename_column` là quyền đổi metadata của editor, giữ ID và vị trí cột. Hồ sơ gộp các phép đọc tương thích, dùng grouping exact, phân vị và đồ thị công thức khi cần. Planner xây DAG từ phụ thuộc cột và tập dòng. Preview áp chuỗi trên nguồn bất biến, tính tác động chính xác trên phạm vi đầy đủ, dùng mẫu giới hạn để hiển thị. Compiler chạy stage mới theo thứ tự duyệt. Verifier tính lại row effects, quyền ghi, dữ liệu protected và các view. Export truy vấn toàn bộ verified relation theo thứ tự rồi kiểm row count trước phát hành. Các tối ưu checkpoint/index phải giữ tương đương đầu ra và chứng minh lợi ích theo số đo.

## 5. Chất lượng, kết quả và trải nghiệm

Điểm sức khỏe là chỉ số tham khảo về độ đầy đủ, duy nhất, hợp lệ và nhất quán, với trọng số khởi điểm 30/25/30/15. Mẫu số 0 cho trạng thái unavailable. Điểm gốc và điểm cùng tập dòng giữ lại đi cùng tỷ lệ loại. Người dùng truy được bộ đếm và hàng hoặc ô liên quan. Thống kê ngoại lệ hiển thị phân vị, ngưỡng và ảnh hưởng, mặc định giữ. Việc áp filter cần duyệt.

Giao diện chức năng gồm nạp/khám, lập kế hoạch, đối chiếu/biểu đồ và tải kết quả. Workspace bốn chặng và ba vùng ở màn rộng là bố cục thử nghiệm để làm prototype. Brief để quyết định UX mở, nhóm sản phẩm xác nhận bố cục trước khi chốt bản phát hành. Giao diện màn hẹp giữ vòng đời nghiệp vụ và hỗ trợ bàn phím. Hai chủ đề là Daylight Office và Data Exorcist.

Dashboard có line/area, bar, donut/pie, grouped/stacked, histogram và scatter. CSV UTF-8 BOM, XLSX values-only bảo toàn ID dạng text, HTML đóng gói tài nguyên và payload báo cáo an toàn trong một file. CSV/XLSX xuất dữ liệu sạch theo run, ghi thông tin định dạng và các trạng thái nguồn có giới hạn biểu diễn. Recipe có phiên bản, tham số chung hoặc slot, được bind lại và duyệt khi dùng trên bảng mới.

## 6. AI và quyền chia sẻ

POST `/api/plan` sinh ứng viên workflow và gợi ý lựa chọn kèm theo trong một request logic. POST `/api/suggest` chỉ gửi mục tiêu tư vấn đã chọn và metadata/delta tối thiểu sau consent. Điều hướng editor, micro-profiling, outlier preview và thực thi luôn ở máy. Prompt VI/EN được chuyển cục bộ sang intent hữu hạn. Tên file, nhãn gốc, prompt nguyên văn, giá trị ô tùy ý, PII và phân phối chính xác giữ tại máy.

Mẫu danh mục tùy chọn dùng token đại diện trong danh mục công khai do ứng dụng đăng ký. Xếp theo tần suất, dừng khi bao phủ ít nhất 95% số dòng không thiếu hoặc đủ 25 token/cột. Hiển thị coverage thực, xem chính xác payload và cho bỏ phần danh mục. Alias và giá trị hiếm vẫn được xét trên toàn phạm vi tại máy. Gateway chỉ trả đề xuất typed, qua validation ở cả edge và worker. Đặt ngân sách deadline, body, phiên, provider và toàn dịch vụ. Luồng cục bộ tiếp tục khi AI lỗi, bận hoặc mất mạng. [Hợp đồng gateway](../contracts/interfaces.md) và [workflow AI](../algorithms/ai-assistance.md) mô tả chi tiết.

## 7. Phát hành

[Kế hoạch](../delivery/implementation-plan.md) quy định ưu tiên, phụ thuộc và phạm vi từng đợt. [Hướng dẫn nghiệm thu](../quality/acceptance.md) là cổng phát hành theo môi trường thực. Đo theo trình duyệt, định dạng, kích thước và phần hỗ trợ đã công bố. Ghim version tài nguyên, registry, chính sách và gateway. Giữ danh sách lỗi tồn, bằng chứng và cách quay về bản asset/gateway tương thích.
