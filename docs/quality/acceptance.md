# Hướng dẫn nghiệm thu và ca kiểm thử DataFlow Assistant

Baseline Git `93c9ed4` ngày 29/11/2026 có brief và giấy phép; bộ Markdown là thiết kế triển khai tại checkout. **Trạng thái các ca ứng dụng hiện tại: `NOT_RUN_REAL`**. Repo chưa có mã ứng dụng, lệnh build/test hay Live URL được cấu hình trong checkout. Hiện có thể kiểm tài liệu, liên kết, ký hiệu, fixture tự tính và khả năng truy vết. Khi có bản chạy, ghi URL/revision, lệnh hoặc bước UI thực và kết quả từng ca. [Đặc tả](../product/requirements.md), [kế hoạch](../delivery/implementation-plan.md) và [danh mục lỗi](../product/diagnostic-catalog.md) là nguồn expected.

## Chuẩn bị và chạy

1. Ghim build/ref, feature flags, dependency, browser/OS và mode chạy. Chuẩn bị thư mục thử với synthetic fixtures, expected độc lập, hash và quyền tải file. Xác minh UI, worker và gateway (khi bật) thuộc đúng build.
2. Chạy smoke local. Nạp nguồn, xác nhận cấu hình, xem profile, chỉnh draft, preview, approve, RUN, mở audit và tải file. Chạy lại sau khi ngắt mạng sau bootstrap. Với link thật, giữ HAR có lọc, ảnh UI, worker phase logs, manifest và file đã reopen bằng reader độc lập. Ghi 0 request gateway trong luồng cục bộ.
3. Chạy bảng T ở bản tích hợp thực. Ca fault injection dùng test build hoặc hook của nhóm QA với dữ liệu thử, ghi `INJECTED`. Sau khi thử lỗi khôi phục, lặp đường chạy thật nếu có thể. Unit/property test hỗ trợ xác minh semantics; browser và endpoint chạy thực mới chốt hành vi hoàn chỉnh.
4. Mỗi case đạt khi đáp ứng toàn bộ expected và lưu bằng chứng. Ghi `PASS`, `FAIL`, `BLOCKED`, `NOT_RUN_REAL` hoặc `N/A` kèm scope/lý do. Khi lỗi ghi target, input hash, bước tái hiện, expected, actual, code/locator, request/job/run ID và ảnh hoặc log. Giữ bí mật ngoài chứng cứ.
5. Phát hành theo mốc P0–P5. Phạm vi mô tả theo định dạng, feature và browser đã xác minh. Đánh dấu rõ cấu hình chưa chạy và mọi ca bắt buộc còn thiếu.

Mẫu record ghi nhận **case ID | build/browser/endpoint | fixture hash/seed | bước chạy | expected từ đặc tả | actual | evidence | trạng thái**.

## 1. Các ca nghiệm thu bắt buộc

| ID | Yêu cầu | Hành vi và oracle |
|---|---|---|
| T01 | DF-R01 | Sau khi khởi tạo, ngắt mạng và chạy import đến export. Run đúng, 0 gateway và không yêu cầu tài nguyên mới trong đường dữ liệu. |
| T02 | DF-R02 | CSV multiline/quote/BOM, một cột, header-only, UTF-8 sai. Đúng record/locator hoặc lỗi/needs-input tương ứng. |
| T03 | DF-R02, DF-R11 | XLSX sheet đầu rỗng rồi sheet hợp lệ, ZIP vượt trần, JSON duplicate key/depth, số lớn và missing/null. Chọn đúng bảng và giữ chính xác source. |
| T04 | DF-R03 | Hồ sơ và điểm dùng mẫu số đúng. Ví dụ tỷ lệ 7/8, 3/4, 3/4 và nhất quán unavailable cho điểm xấp xỉ 79,4117647. |
| T05 | DF-R04 | Sửa thứ tự, thao tác hoặc policy thu hồi preview/approval. Forward dependency có vị trí lỗi. Keyboard và focus thao tác được. |
| T06 | DF-R05 | DMY/MDY mơ hồ, giữ 0 đầu, phép cộng khác đơn vị, unknown filter và trim tạo khóa trùng. Danh sách ID và kiểu đúng theo oracle. |
| T07 | DF-R06 | Công thức có cache thiếu/lỗi/stale, cùng các ca tiêm sai ô bảo vệ, mất/thêm dòng. Phân loại đúng và chặn xuất run sai. |
| T08 | DF-R07 | Sáu họ chart có scope và đơn vị rõ. Chart filter độc lập với clean run. Top-N, bins và sampling ghi count đúng. |
| T09 | DF-R08 | Reopen CSV/XLSX/HTML. ID text, Unicode, schema, CSV escape và HTML offline khớp manifest. |
| T10 | DF-R09 | Recipe cũ/mới, cột trùng role, reset và storage bị chặn. Rebind, preview và approval mới đúng trạng thái. |
| T11 | DF-R10 | Capture request khi đồng ý/từ chối. Canaries gắn tên/ngữ liệu gốc và giá trị cấm không xuất hiện. Trường thừa bị loại trước model. Timeout/fallback có log đếm trong budget. |
| T12 | DF-R11 | Hủy, thay dataset và vượt budget. Stage dừng, job cũ không công bố, có mã lỗi cụ thể, worker phục hồi được theo vòng đời. |
| T13 | DF-R12 | Tổng số independently khớp, phân trang/coverage không nhầm count và scope. Reset thu hồi kết quả, recipe đã lưu vẫn hoạt động. |
| T14 | DF-R06, DF-R08 | Nhập 1.250 dòng, duyệt loại 50. Preview tối đa 1.000. CSV/XLSX đều có đủ 1.200 dòng đã kiểm chứng, thứ tự và text IDs đúng dù dashboard lọc. |
| T15 | DF-R04, DF-R05, DF-R10 | Alias hiếm ngoài preview vẫn được xét tại máy. Số 0 và text 0 có trạng thái riêng. Payload chỉ có token công khai được chọn. Khi chạm trần chọn đúng 25 token và hiển thị coverage đạt được. Khi đủ 95% sớm, dừng ở số token cần thiết. |
| T16 | DF-R03–DF-R06, DF-R10 | Dữ liệu 1–19, 100 và null. Q1 5,75, Q3 15,25, ngưỡng trên IQR 29,5 và P99 84,61. Hai ngưỡng đều giữ 19 dòng đủ điều kiện và đánh dấu 100. Null theo lựa chọn unknown. Cloud chỉ tư vấn phương pháp. |
| T17 | DF-R02, DF-R04–DF-R06 | Chín ID nghiệp vụ ánh xạ đúng. IMPORT tách run, check công thức không ghi, create chỉ ghi đích đã duyệt, aggregate tạo view. |

| T18 | DF-R04, DF-R06, DF-R11 | Với fixture đã preview, thử grant đồng thời, hết hạn và sau sửa policy. Chỉ RUN đầu hợp lệ nhận grant; các lượt còn lại trả STALE_APPROVAL. Một preview thiếu exact trả PREVIEW_INCOMPLETE. INVALIDATE_DRAFT thu hồi grant ngay cả khi digest plan về sau trùng lại. Import lại cùng file có thể cùng revision, generation/epoch cũ vẫn không công bố. |
| T19 | DF-R06, DF-R11 | Tiêm thay đổi một ô protected, rồi mô phỏng readback thiếu trong hai lượt riêng. Mong đợi VERIFY_FAILED và UNVERIFIABLE tương ứng, không publish run mới. Kill worker trong RUN, generation mới yêu cầu nhập/duyệt lại. |
| T20 | DF-R04, DF-R10 | Consent DTO rút gọn rồi đổi scope trước gửi, kiểm 0 request. DTO thừa/oversize trả 400/413, 0 provider. 429 không retry. Provider đầu timeout và fallback kết thúc trong budget với đúng attempt. Phản hồi trễ không ghi vào draft khác. |
| T21 | DF-R09, DF-R12 | Tắt IndexedDB và thử recipe migration lỗi. Có thông báo, bản gốc được giữ nếu có, phiên đang dùng tiếp tục. VI/EN, keyboard/focus và tình trạng run đúng khi đổi màn hình, chủ đề và reset. |
| T22 | DF-R08, DF-R11 | Tiêm writer lỗi giữa batch, hủy và sai số dòng ở ba lượt riêng. Chặn file thành công, giữ verified run và phản ánh sink đã abort hoặc còn partial. Export lại tạo đúng số dòng. |
| T23 | DF-R02, DF-R03, DF-R05, DF-R12 | Chạy mỗi family IMP01–IMP12, SCH01–SCH08, TXT01–TXT10, DAT01–DAT11, NUM01–NUM10, FX01–FX09, DOM01–DOM12 trên fixture có locator. Kiểm có/không áp dụng, family/reason, scope/count, dữ liệu giữ hoặc hành động cần duyệt theo catalog. |

PBT sinh đầu vào có kiểu và kế hoạch hợp lệ có seed. Kiểm chính xác rid, write confinement, bảo toàn số dòng, giá trị không đổi, thứ tự schema và sự tương đương giữa hậu kiểm theo phạm vi với oracle toàn phần.

## 2. Ca tổ hợp theo công đoạn

| Ca | Tổ hợp | Kết quả mục tiêu |
|---|---|---|
| DQ01 | UTF-8/BOM, delimiter, multiline CSV | Dấu nháy và line start đúng. Record thiếu/dư trường có mã. |
| DQ02 | Sheet rỗng, ẩn và ô gộp | Chỉ chọn sheet hợp lệ, giá trị ở anchor. |
| DQ03 | JSON thưa và integer lớn | Giữ 9007199254740993, phân biệt missing với null. |
| DQ04 | Header trùng và binding mơ hồ | ID riêng, thao tác liên quan cần chọn cột. |
| DQ05 | Trim làm khóa trống | Khóa thiếu được báo và giữ theo mặc định. |
| DQ06 | NFC/trim đổi nhóm trùng | Kiểm cả khóa cũ và mới đúng thành viên. |
| DQ07 | Số 0 đầu và khóa mã đơn + dòng hàng | Giữ ID text và các dòng hàng hợp lệ. |
| DQ08 | Ngày sai, format mơ hồ và lẫn quy ước | Phân loại riêng, không chuyển ngầm giá trị mơ hồ. |
| DQ09 | Chuẩn hóa ngày và lọc timestamp | Xác nhận locale/giờ rồi tính true/false/unknown. |
| DQ10 | Locale số, tiền tệ và đơn vị | Aggregate theo phạm vi tương thích. |
| DQ11 | Thay thứ tự dedup và fill | Trung vị 2 hoặc 6 trên đúng phạm vi đã duyệt. |
| DQ12 | Đổi toán hạng của công thức nguồn | Cache stale và có kết quả mới riêng nếu đánh giá được. |
| DQ13 | Cache thiếu, ngoài tập hỗ trợ và công thức vòng | Các trạng thái được phân biệt và truy nguồn. |
| DQ14 | Tỷ lệ khác thang và mẫu số 0 | Báo công thức không xác định, xác nhận scale. |
| DQ15 | Ngoại lệ, IQR bằng 0 hoặc hết mẫu | Thiếu bằng chứng cho Tukey, giữ nguyên theo mặc định. |
| DQ16 | Preview có count, run sai ngoài phạm vi | Bắt sai lệch độc lập, không phát hành run mới. |

## 3. Fixture và cách lấy expected độc lập

| Bộ fixture | Thiết lập, thao tác và dấu hiệu phải kiểm |
|---|---|
| F01 · CSV boundaries (T02, DQ01) | Tạo UTF-8 BOM, delimiter chấm phẩy và tab ở hai biến thể độc lập, header hai cột. Record hợp lệ có quote đôi và xuống dòng trong ô. Kiểm số record logic, dòng nguồn, text đúng. Chạy input chỉ header, field thiếu, UTF-8 sai và trường hợp xác nhận một cột. |
| F02 · OOXML/JSON (T03, DQ02–DQ04) | XLSX có sheet đầu rỗng, sheet ẩn có dữ liệu, sheet hiện hợp lệ có A2:A3 gộp; giữ đúng anchor. Tạo workbook thử vượt giới hạn theo cấu hình thấp ở test build và kiểm chặn bytes trước parser. JSON dùng `[{"id":9007199254740993,"x":null},{"id":2}]`, rồi biến thể có hai khóa x; giữ nguyên integer và missing/null, biến thể duplicate phải chặn. |
| F03 · Score (T04) | Dựng bốn dòng có hai cột mã và lượng: (A,2), (A,2), (B,x), (missing,3). Dùng uniqueness toàn dòng và chỉ cấu hình validity kiểu số ở cột lượng. Ba tỷ lệ 7/8, 3/4 và 3/4; tiêu chí nhất quán unavailable. Tính tay `100 × 0,675/0,85`. So mẫu số và scope trên UI. |
| F04 · Biến đổi (T05/T06/T17) | Dùng fixture bốn dòng trong [preview](../algorithms/preview-and-approval.md). Duyệt trim → dedup → fill → normalize, lấy exact retained rid [1,3,4], ô điền 2 và ngày sai giữ nguyên. Dời fill trước dedup, expected 6, grant cũ mất hiệu lực. Thử cột dẫn xuất chưa có producer và aggregate không sửa relation chính. |
| F05 · Công thức/kiểm chứng (T07/T19) | Dùng ví dụ B2/C2/D2 trong [formula](../algorithms/formula-checking.md). Thêm cache thiếu, cache lỗi, tự tham chiếu, tham chiếu xa và mẫu số 0. Ghi trạng thái từng ô. Thử thay một ô protected sau compiler, thử thiếu readback, kiểm lỗi riêng và run không xuất được. |
| F06 · Full export (T09/T14/T22) | Tạo 1.250 dòng có ID text padding từ 0001 tới 1250. Duyệt loại 50 dòng đầu, lọc dashboard độc lập. Reopen CSV/XLSX, kiểm chính xác 1.200 data rows, ID đầu 0051 và cuối 1250, thứ tự và schema. HTML mở offline, có count đã duyệt, dấu tiếng Việt, nội dung có ký tự markup được hiển thị như text. |
| F07 · Category (T11/T15/T20) | Trường hợp 1 có 95 token A và 5 token B: dừng sau A vì coverage 95%. Trường hợp 2 có 30 token công khai cùng tần suất, chọn 25 token tie ASCII và coverage 25/30. Sắp B/alias hiếm sau dòng 1.000 trong fixture mở rộng. Gài canaries giả vào tên/ID/prompt rồi chụp payload đã consent, kiểm absence, alias local và text `0`/number `0` vẫn riêng. |
| F08 · Outlier (T16, DQ15) | Một cột chứa 1–19, 100 và null. Dùng công thức rank ở [outlier](../algorithms/outlier-advice.md). Chạy KEEP, Tukey, P99, custom và thử n < 20/IQR = 0. Ghi số true/false/unknown, không phát cloud nếu chỉ sửa threshold. |
| F09 · Dashboard (T08/T13) | Tạo bảng thời gian, loại hàng và hai metric với ít nhất một null. Tính count/sum từng nhóm bằng kỳ vọng tĩnh, ghi các điểm của sáu họ đủ điều kiện. Lọc view và so writer vẫn có đầy đủ manifest. Thử histogram min=max và top-N mean dùng tổng/trọng số đúng. |
| F10 · Lifecycle (T10/T12/T18/T21) | Quản lý thời điểm thử bằng job progress và test clock cho TTL. Bấm CANCEL/RESET lúc RUN hoặc EXPORT có delay kiểm soát; tái nạp cùng file và kiểm epoch. Giả lập storage bị chặn và recipe version sai trong phiên test. Ghi trạng thái nút, generation, run ID và focus. |

Mỗi family của catalog dùng hàng “điều kiện phát hiện” và ví dụ tương ứng làm fixture dương, kèm một fixture đối chứng đổi đúng một điều kiện. Dùng T23 để đối chiếu catalog với registry đã triển khai, đánh dấu variant hoặc ngành ngoài phạm vi phát hành kèm lý do, và kiểm rằng diagnostics không tạo mutation. Ca hiệu năng theo [kế hoạch](../delivery/implementation-plan.md) ghi số đo từng pha, số lần lặp, p50/p95, điều kiện thiết bị và mục tiêu đã chốt.
