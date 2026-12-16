# Hướng dẫn nghiệm thu và ca kiểm thử DataFlow Assistant

Baseline kiểm tra tại checkout hiện hành `fdb287c` đã có đầy đủ mã nguồn ứng dụng (`src/`), bộ test đơn vị/property (`tests/unit`, `tests/property`), E2E Playwright (`tests/e2e/kndataflow.spec.ts`) và các lệnh xác minh cấu hình sẵn trong `package.json`: `npm run format`, `npm run validate` (`typecheck`, `lint`, `arch:check`, `test`), `npm run build`, `npm run test:e2e`. **Lưu ý theo `AGENTS.md`:** mọi ca trình duyệt hoặc live endpoint chưa chạy thực trên bản build hiện tại vẫn phải ghi `NOT_RUN_REAL` cho tới khi có kết quả và bằng chứng chạy thực. [Đặc tả](../product/requirements.md), [kế hoạch](../delivery/implementation-plan.md) và [danh mục lỗi](../product/diagnostic-catalog.md) là nguồn expected.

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

## 4. Bộ ca benchmark Kaggle (`T-K01`–`T-K08`)

Bộ fixture chuẩn hóa từ `data_test_kaggle/` gồm **15 file CSV bucket kích thước `< 5 MiB`** (trong đó các bảng `< 5 MiB` và `< 25.000` dòng thuộc `canonical_memory`; riêng `olist_products_dataset.csv` `2,27 MiB` / `32.951` dòng chuyển sang `duckdb_columnar` khi M2-B bật định tuyến theo ngưỡng `>= 25.000` dòng), **15 file CSV `duckdb_columnar`** (`>= 5 MiB` trong trần `200 MiB / 2.000.000 dòng / 200 cột / 20.000.000 ô logic`), **2 file `over_budget`** (`appearances.csv`, `game_lineups.csv`) và **2 file `.zip` rỗng 22 byte** (`credits.csv.zip`, `movies_metadata.csv.zip`) giữ nguyên để kiểm Gate-1.

| ID | Yêu cầu | Fixture chính (`data_test_kaggle`) | Oracle kỳ vọng (đã kiểm chứng trên dữ liệu gốc) |
|---|---|---|---|
| T-K01 | DF-R03, DF-R05, DF-R07 | `retail_sales_dataset.csv` (`1.000 × 9`, `canonical_memory`) | Tạo cột `Doanh_thu = Quantity * Price per Unit` (`R1=150.00`, `R2=1000.00`); `aggregate_group` `SUM` theo `Product Category` (`Beauty=143515`, `Clothing=155580`, `Electronics=156905`); `filter_rows (Age >= 30)` giữ đúng `749` dòng. |
| T-K02 | DF-R03, DF-R05 | `train.csv` (`9.800 × 18`, `canonical_memory`) | `extract_code_pattern` tách tiền tố `Order ID` (`CA-2017-152156` → `"CA"`); `normalize_date (DMY)` (`08/11/2017` → `"2017-11-08"`); phát hiện `1.145` ngoại lệ `Sales` và `11` ô thiếu `Postal Code`. |
| T-K03 | DF-R02, DF-R05 | `amazon.csv` (`1.465 × 16`, `canonical_memory`) | `parse_currency` nhận `₹399`, `₹1,099`, `64%`, `24,269`; cột dẫn xuất `actual_price - discounted_price` (`R1=700.00`, `R2=150.00`). |
| T-K04 | DF-R02, DF-R05 | `healthcare-dataset-stroke-data.csv` (`5.110 × 12`), `Titanic-Dataset.csv` (`891 × 12`) (`canonical_memory`) | Stroke `bmi` có `201` token `"N/A"` (`SCH04`), suy luận số dung nạp missing token để `fill_missing (median)` chạy đúng; Titanic `Age` thiếu `177` điền trung vị `28.0` và cột `family_size = SibSp + Parch + 1` (`R1=2.00`, `R2=2.00`). |
| T-K05 | DF-R05, DF-R06, DF-R08 | `healthcare_dataset.csv` (`55.500 × 15`, `duckdb_columnar`) | `trim_and_case (title)` chuẩn hóa `"Bobby JacksOn"` → `"Bobby Jackson"`; `deduplicate` loại `534` dòng trùng (`55.500 → 54.966`); `filter_rows (Billing Amount >= 0)` loại `106` dòng âm (`54.966 → 54.860`); xuất XLSX/CSV đủ `54.860` dòng (không cắt 50k). |
| T-K06 | DF-R05, DF-R06, DF-R11 | `hotel_bookings.csv` (`119.390 × 32`, `duckdb_columnar`) | `deduplicate` loại `31.994` dòng trùng (`119.390 → 87.396`); `Tong_dem = stays_in_weekend_nights + stays_in_week_nights` (`R1=0.00`); `filter_rows (adr >= 0)` loại `1` dòng `-6.38` (`87.396 → 87.395`); kiểm chứng bởi Independent Columnar Verifier (`blocking=true`). |
| T-K07 | DF-R03, DF-R05, DF-R06 | `olist_order_items_dataset.csv` (`112.650 × 7`), `olist_customers_dataset.csv` (`99.441 × 5`), `olist_order_payments_dataset.csv` (`103.886 × 5`) (`duckdb_columnar`) | `total_cost = price + freight_value` (`R1=72.19`, `R2=259.83`); `freight_pct = freight_value / price` (`R1=0.23`); `per_installment = payment_value / payment_installments` (`R1=12.42`, `2` dòng `payment_installments=0` phát `#CALC!` + `FX06` đồng nhất JS/DuckDB); `TXT05` bảo toàn `23.995` mã ZIP có số `0` đầu (`09790`). |
| T-K08 | DF-R02, DF-R05, DF-R10 | `dataset.csv` (`114.000 × 21`), `product_category_name_translation.csv` (BOM), `appearances.csv`, `game_lineups.csv`, file `.zip` thô (`credits.csv.zip`, `movies_metadata.csv.zip`, `archive*.zip`) | `Thoi_luong_giay = duration_ms / 1000` (`R1=230.67`, `R2=149.61`, không auto-clean hijack); `SCH01` tại cột 0 rỗng; `1.01e-06` suy luận `decimal`; BOM xử lý sạch; Gate-1 chặn `appearances.csv` (`24.626.550 > 20M` ô logic) và `game_lineups.csv` (`396,71 MiB > 200 MiB`, `3.179.016 > 2M` dòng) bằng `IMP04` / `RESOURCE_LIMIT`, chặn `.zip` thô / 22 B rỗng bằng `IMP01` / `IMP06` / `INPUT_UNSUPPORTED`. |

## 5. Bộ ca ngôn ngữ tự nhiên VI/EN & tạo biến mới (`NL-01`–`NL-10`)

| ID | Yêu cầu | Ngữ cảnh / Prompt đại diện (VI/EN) | Hành vi và oracle kiểm chứng |
|---|---|---|---|
| NL-01 | DF-R05, DF-R12 | Stage-1 NL Goal Bar + PlanStage: `"Tạo cột Doanh_thu = Quantity * Price per Unit và tính tổng theo Product Category"` | Không mất goal text qua `IMPORT → PROFILE`; parser đệ quy phân giải chính xác `derive_formula_check` (`create`, `Doanh_thu`) + `aggregate_group` (`Beauty=143515`, `Clothing=155580`, `Electronics=156905`). |
| NL-02 | DF-R05 | `"Thêm cột tax bằng 10% của Total Amount và giữ dòng Age >= 30"` | Hỗ trợ shorthand `%` (`* 0.1`), giữ `Total Amount` nguyên vẹn, `tax` (`R1=15.00`, `R2=100.00`), lọc còn `749` dòng trên `retail_sales_dataset.csv`. |
| NL-03 | DF-R05 | `"Điền giá trị thiếu cột tuổi bằng trung vị rồi tạo biến family_size = SibSp + Parch + 1"` | Khớp từ đồng nghĩa `tuổi ↔ Age` trên `Titanic-Dataset.csv`, điền `177` ô bằng `28.0`, tạo `family_size` (`R1=2.00`, `R2=2.00`). |
| NL-04 | DF-R05, DF-R06 | `"Create total_cost = price + freight_value and freight_pct = freight_value / price"` | Phân tách nhiều mệnh đề, tạo đủ 2 cột mới trong chế độ `duckdb_columnar` (`R1=72.19`, `0.23`), khớp JS và DuckDB 100%. |
| NL-05 | DF-R04, DF-R05 | `"Xóa dòng trùng, tạo cột Tong_dem = stays_in_weekend_nights + stays_in_week_nights, bỏ dòng adr < 0"` | Thứ tự `deduplicate` → `derive_formula_check` → `filter_rows` trên `hotel_bookings.csv` (`87.395` dòng cuối, `R1 Tong_dem=0.00`); Split-Quarantine ghi nhận `31.995` dòng bị loại. |
| NL-06 | DF-R05, DF-R08 | `"Chuẩn hóa chữ hoa đầu từ cột Name, xóa trùng và giữ Billing Amount >= 0"` | Thực thi trên `healthcare_dataset.csv` (`54.860` dòng sau lọc); không làm sai lệch `Billing Amount` hay cột bảo vệ. |
| NL-07 | DF-R04, DF-R05 | `"Làm sạch tất cả và tạo cột Thoi_luong_giay = duration_ms / 1000"` (`dataset.csv`) | Không kích hoạt auto-clean hijack khi prompt có phép tính tường minh; tách LHS/RHS trước khi gắn cột; `R1=230.67`, `R2=149.61`. |
| NL-08 | DF-R05, DF-R06 | Safe Formula Studio (`/`, `<5ms` AST, preview 5 dòng xanh/đỏ) với `payment_value / payment_installments` | Gợi ý cột qua `/`, báo lỗi AST `<5ms` khi cú pháp sai, đánh dấu đỏ `#CALC!` + `FX06` trên 2 dòng `payment_installments = 0` đồng nhất cả JS và DuckDB. |
| NL-09 | DF-R04, DF-R05 | Prompt mơ hồ (`"Tạo cột tỷ lệ theo giá"` khi có nhiều cột `price` hoặc `"Tách mã Order ID và chuẩn hóa ngày"`) | Trả `DisambiguationItem[]` (`unresolved` / `ambiguous_column`) thành chip chọn cột tường minh — **tuyệt đối không** âm thầm chọn `columns[0]`; sau chọn chip tạo đúng `"CA"` và `"2017-11-08"` trên `train.csv`. |
| NL-10 | DF-R10 | AI Gateway `/api/plan` (`formulaSpec` qua alias `p1..p40`) & `/api/suggest` (`OUTLIER` & `PLAN_CHANGE`) | Cache-before-rate-limit (`0` quota trên cache hit), `GeminiProviderAdapter` → `GroqLlamaProviderAdapter` trong `12s` (`0` retry khi `429`), ẩn toàn bộ canary/prompt thô, tự động về `local_fallback` khi offline/429/503/504 kèm badge `origin`. |

## 6. Cổng đối chiếu 10 vòng với 10 công cụ tham chiếu (`Gate 0` & Rubric 100 điểm)

Mọi vòng kiểm thử và cải tiến lặp (`Round 1`–`Round 10`) đối chiếu đa thành viên với 10 công cụ tham chiếu (`n8n`, `Mage.ai`, `Dify.ai`, `Windmill`, `Dagster`, `Dataiku DSS`, `Kestra`, `Prefect`, `dbt Cloud`, `Pipedream`) phải thỏa đồng thời:

1. **Cổng nhị phân `Gate 0` (`PASS` / `VETO_FAIL`):** Kiểm tra 6 cổng con tương ứng bất biến `DF-R01`–`DF-R12`:
   - `G0.1` (`DF-R01`): Hoạt động offline sau khởi tạo, 0 font/script/CDN ngoài.
   - `G0.2` (`DF-R02`/`DF-R03`): Đủ 4 cổng nhập, giữ `_rid`/tọa độ và `TXT05` số `0` đầu, `unavailable` khi mẫu số `0`.
   - `G0.3` (`DF-R04`/`DF-R05`): Đúng 9 thao tác allowlist, `create` không ghi đè cột nguồn, `INVALIDATE_DRAFT`/`RESET` thu hồi grant.
   - `G0.4` (`DF-R06`): Independent Verifier (`blocking=true`) chạy ở cả `canonical_memory` và `duckdb_columnar`, chặn xuất khi `VERIFY_FAILED`/`UNVERIFIABLE`.
   - `G0.5` (`DF-R10`): 0 rò rỉ canary/prompt thô ra `/api/plan`/`/api/suggest`, consent theo digest, 0 retry `429`, fallback cục bộ 0-token.
   - `G0.6` (`DF-R11`/`DF-R12`): Rào chặn `(generation, epoch, revision, requestId, draftSeq)`, `CANCEL`/`RESET`, VI/EN, 2 chủ đề và bàn phím.
   - Mọi `VETO_FAIL` làm điểm vòng đó **không hợp lệ**.
2. **Thang điểm 100 (`Total = C1×1,2 + C2×1,6 + C3×1,2 + C4×2,0 + C5×2,0 + C6×2,0`):**
   - `C1` (tối đa `12`): Intro & Onboarding (`<3s` TTFV, 2-path hero, 4 mẫu domain, Blueprint mini-DAG, Stage-1 NL).
   - `C2` (tối đa `16`): Bố cục 2+1 Docked Workbench, 4-tab Inspection Dock, 3-Col NDV và co gọn `<1280px` (`0` overflow).
   - `C3` (tối đa `12`): Hệ thống chuyển cảnh/animation GPU (`120/180/260ms`, rào chặn epoch, skeletons, `prefers-reduced-motion`).
   - `C4` (tối đa `20`): Bảng dữ liệu chuẩn thương mại (`@tanstack/react-table` + `@tanstack/react-virtual`, `#rid` sticky, health bar 3 màu, `Columns` picker, `Column View`, `Shift+V`, menu `⋮`, ARIA `grid`).
   - `C5` (tối đa `20`): Hiểu yêu cầu VI/EN & tạo biến mới (`FormulaExprAst`, `DisambiguationItem` chips, Safe Formula Studio).
   - `C6` (tối đa `20`): Backend/Worker/Verifier/API (`WorkerScheduler` thống nhất, Columnar Verifier, atomic `on_commit`/`on_rollback`, full export, Split-Quarantine, Edge `12s` + fallback).
3. **Quy tắc tiến bộ giữa các vòng (Rules A–D):** Vòng `k` phải giữ `Gate 0 = PASS`, không lùi bất kỳ `C_i` quá `0,2` hay làm hỏng test cũ, tăng tổng điểm (`+0,5` tối thiểu khi `< 92,0`); nếu không đạt phải quay lại nghiên cứu nguồn tham chiếu cho tiêu chí thấp nhất trước vòng `k+1`. Mục tiêu vòng 10: **`>= 92,0 / 100`** với **`Gate 0 = PASS`** trên `T01`–`T23`, `T-K01`–`T-K08` và `NL-01`–`NL-10`.

### Nghiệm thu lần nhập đầu tiên

- Ghi phiên bản trình duyệt, commit và origin. Dùng cùng CSV tổng hợp 100.000 dòng, bốn cột, có mã số 0 đầu và Unicode NFC/NFD. Chạy tuần tự trong hồ sơ mới. Đo riêng từ mở trang đến khi chọn được tệp, từ chọn tệp đến khi có số dòng, và đến khi kiểm chứng xong. Không tính thời gian người dùng chọn tệp vào tốc độ xử lý.
- Kiểm tra màn hình chờ trước khi có descriptor, chặn chọn hoặc thả tệp chồng nhau và phục hồi sau lỗi. Xác nhận một biến thể WASM và một lượt tải thành công trong worker cho mỗi phiên lạnh. Khi Cache Storage khả dụng, tải lại trong cùng hồ sơ và kiểm tra số lượt tải lại. Không quy đổi số request thành số byte nếu trình duyệt gộp lượt tải.
- Kiểm chứng đủ dòng, thử che email và đối chiếu từng dòng CSV xuất. Kiểm tra mẫu Excel trên trang đầu sau khi tách thư viện tạo mẫu. Tách số đo HTTPS khỏi loopback và mô phỏng mạng. Ghi riêng timeout, ca lỗi, số mẫu, trung vị và khoảng biến thiên. Phân biệt Safari thật với WebKit và ghi rõ bản Firefox dùng cho tự động hóa.

- Với máy chủ mặc định, kiểm tra không có kết nối CDN. Với DATAFLOW_WASM_CDN=1, kiểm tra một GET WASM lúc khởi tạo, không cookie, referrer, dữ liệu bảng hay chuyển hướng. Kiểm SHA-256 cả EH và MVP. Thử chặn CDN, tráo byte giữ nguyên kích thước, làm chậm quá 8 giây và làm hỏng cache. Khi dự phòng, cho phép thêm một yêu cầu WASM cùng nguồn. Ghi riêng ca tiêm lỗi và lượt HTTPS thật. Đo lại cả thời gian từ lúc mở trang tới lúc có bảng để tính phần tải trước.

- Với Funnel, ghi tổng thời gian mở trang đến khi hiện ô dữ liệu đầu tiên đúng giá trị trong bảng có đủ số dòng nguồn và độ dao động giữa các lượt. Ghi riêng thời điểm có số dòng, có ô đầu tiên và lúc ứng dụng báo nạp xong. Khi so sánh hai bản, chạy xen kẽ trên cùng hostname và cổng, giữ cả lượt chậm. Nếu phát sinh độ trễ lớn, đo cùng gói Brotli trên loopback và HTTPS, ghi thời gian bắt tay, nhận byte đầu và nhận hết nội dung. Chỉ quy kết cho một đường truyền cụ thể khi có bằng chứng của chính lượt đó.
- Kiểm tra trang đầu tối đa 200 dòng, các trang tiếp theo đến giới hạn xem trước, không lặp hoặc mất dòng. Khi còn tải, bảng chưa cho thao tác sửa và không hiện điểm chất lượng 100% cho cột chưa có thống kê. Sau khi nạp xong, kiểm tra cuộn, sắp xếp, tìm kiếm, hồ sơ cột và mã định danh có số 0 đầu.
- Kiểm tra thời điểm yêu cầu worker so với CSS và số lượt truyền JavaScript DuckDB thực tại máy chủ khi có cache. CSV nhỏ và lớn không được tải SheetJS để nhập. Thử tắt cache, chặn tải trước, bật tiết kiệm dữ liệu, mở lại tệp XLSX đã xuất và kiểm tra số dòng.

- Với trang nén, đối chiếu byte Brotli với gói build, ETag và phản hồi 304. Thử br;q=0, Save-Data, thiếu hỗ trợ import map và đường mặc định. Trên trình duyệt hỗ trợ với DuckDB EH, kiểm tra không yêu cầu thêm JS hay CSS trước khi có bảng. Sang bước làm sạch phải giữ đúng phiên, không tạo lại workspace khi tải mô-đun. Kiểm lại mẫu Excel, Parquet, CSV đầy đủ và các tình huống dự phòng WASM.

- Đo từ lúc chọn tệp đến khi có bảng và khi hoàn tất phân tích ở nhiều mức tải. Thử 2 triệu dòng × 10 cột trong ngân sách byte và tệp vượt giới hạn một dòng. Đối chiếu số dòng, mã có số 0 ở đầu, trạng thái hoàn tất và lỗi giới hạn. Không chấp nhận cắt bớt âm thầm.
- Đối chiếu số dòng phân biệt với bốn trường hợp gồm một cột duy nhất, tổ hợp duy nhất dù từng cột có lặp, dòng trùng hoàn toàn và cột có giá trị thiếu lặp lại. Kiểm tra chỉ mục nguồn khi CRLF hoặc trường bao nháy nằm giữa hai khối đọc.
