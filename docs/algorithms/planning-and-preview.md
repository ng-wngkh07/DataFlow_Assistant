# Workflow lập kế hoạch và kiểm tương thích

Tham chiếu [đặc tả](../product/requirements.md), DF-R04–DF-R05. Nhận snapshot, policy, draft và evidence. Trả normalized plan, read/write set, row dependencies và quyết định còn thiếu cho [preview](preview-and-approval.md).

## 1. Sinh ứng viên và gắn cột

1. Chuyển intent VI/EN (bao gồm từ Stage-1 NL Goal Bar và `FormulaExprAst` trong [kiểm tra công thức](formula-checking.md)) thành mục tiêu hữu hạn. Tạo đề xuất theo rule ID và phạm vi. Khi gắn cột mơ hồ (0 ứng viên hoặc `>= 2` ứng viên đồng hạng), trả danh sách có cấu trúc `DisambiguationItem[]` (`{ clause, ambiguityType: "unresolved" | "ambiguous_column", candidates[] }`) để UI hiển thị chip chọn tường minh — **tuyệt đối không** âm thầm chọn `columns[0]`/`firstNumCol`/`firstTextCol`.
2. Gắn cN và cột dẫn xuất, kiểm kiểu predicate, rounding, NULL/unknown, AST, đích ghi và giới hạn. Recipe gợi binding khi duy nhất. Khi nhiều lựa chọn dẫn đến kết quả khác, phát `DisambiguationItem` để người dùng xác nhận.
3. Chỉ gộp ứng viên trùng trước khi đưa vào draft khi scope, variant, tham số và mục đích đồng nhất. Giữ liên kết đến phát hiện nguồn. Các bước người dùng đã xếp được xử lý theo đúng thứ tự. Recipe, editor và AI đi qua cùng hợp đồng strict.
4. Chỉ đưa bước đang bật vào plan chuẩn hóa. Kiểm step ID duy nhất, cột dẫn xuất có đúng producer và kiểu đích hợp lệ. Plan rỗng được preview theo identity.

### Các trường của variant

| Variant | Tham số bắt buộc hoặc quyết định rõ |
|---|---|
| deduplicate | mode whole_row hoặc key, columnIds cho key, keep = first_source, incompleteKey = keep. |
| fill_missing | columnId, missingPolicy và source tagged literal hoặc statistic. Statistic khai báo median/mean đã hỗ trợ, đơn vị, scale và tập dòng tại bước. |
| normalize_date | columnId, format ISO/DMY/MDY và onInvalid = keep_and_flag trong luồng cơ sở. |
| parse_currency | columnId, locale, currency, precision, scale, rounding và onInvalid. |
| trim_and_case / rename_column | columnId, chính sách text theo locale hoặc nhãn mới. Trim, collapse, NFC và casing được chọn rõ. |
| filter_rows | Predicate typed eq/in/lt/lte/gt/gte hoặc phép kết hợp hữu hạn, chính sách unknown keep/drop. Membership có typed literals và row scope tại bước. |
| derive_formula_check | mode `check` hoặc `create`, `expression` (`FormulaExprAst`), `comparison` input và `policy` cho `check`; `targetColumnId` (`d_calc_<slug>_<counter>`), `targetLabel`, `scale` và `type` (`metric`) cho `create`. |
| extract_code_pattern / aggregate_group | Template và đích mới, hoặc groupKeys, measure, aggregation, unit và thứ tự ổn định. |

Chấp nhận ID cột theo alias nội bộ ASCII, giới hạn ID và danh sách trong schema. Literal có tag text, boolean, integer, decimal, date hoặc null theo phép toán, dùng biểu diễn số chính xác khi cần. Giá trị null/missing cần variant kiểm rõ. AST chỉ cho phép các node đã đăng ký và có trần độ sâu, node, range. Column label hiển thị không trở thành identifier SQL. Mọi ID, literal và field do người dùng/provider cung cấp được kiểm trước compiler.

Ví dụ phần plan đã chuẩn hóa sau khi chọn khóa. Kiểm version và tên field qua Zod strict.

```json
{
  "schemaVersion": 1,
  "steps": [
    {"id": "s1", "op": "deduplicate", "mode": "key", "columnIds": ["c1"],
     "keep": "first_source", "incompleteKey": "keep"}
  ]
}
```

## 2. Đồ thị và thứ tự

Mỗi bước khai báo tập cột đọc, tập ghi, kiểu đầu ra, tác động lên tập dòng và tiền đề. Dùng phiên bản logic cho cột và tập dòng. Nối cạnh producer → consumer cho read-after-write. Thêm cạnh khi thao tác phải đọc phiên bản cũ trước lần thay thế tiếp theo hoặc khi thứ tự các writer ảnh hưởng hiệu ứng. Bước lọc và loại trùng tạo phiên bản mới cho tập dòng.

Topo sort kiểm vòng hoặc gợi thứ tự bản nháp chưa sắp, O(V + E) sau khi dựng cạnh. Với thứ tự người dùng chọn, kiểm từng tiền đề và báo đúng node/cột vi phạm. Chỉ gộp hoặc tái sử dụng bước khi chứng minh cùng giá trị, lineage, chẩn đoán và thứ tự. RUN giữ thứ tự đã duyệt.

| Tiền đề | Thứ tự và quyết định |
|---|---|
| Lọc ngày cần ISO | normalize_date trước filter_rows, theo locale xác nhận. |
| Chuẩn hóa khóa có thể tạo trùng | trim_and_case rồi kiểm lại khóa. deduplicate yêu cầu policy giữ dòng đã duyệt. |
| Điền thống kê theo tập sạch | deduplicate hoặc filter chạy trước fill_missing. |
| Tạo kết quả phân tích | aggregate_group xuất view riêng. Cột tính toán cần đích mới và quyền ghi đã duyệt. |

Kiểm danh sách step active từ trái sang phải và dựng DAG từ ID producer, phiên bản cột và rowset. Cột được tạo có đúng một producer đứng trước mọi consumer. Tại mỗi step, chụp các phiên bản đọc, tăng version sau ghi và liên kết các bước phụ thuộc population. Với draft chưa có thứ tự, topo-sort chỉ sinh đề xuất với tie theo vị trí khai báo; không tự chỉnh thứ tự đã có. Trả `INVALID_PLAN` cho shape/chu kỳ/thứ tự sai, `MISSING_BINDING` cho cột hoặc policy chưa quyết; giữ draft để sửa.

Ngữ pháp số và phạm vi thực thi nằm trong [các phép biến đổi](normalization-and-transforms.md). Khi đổi bước, tính prefix digest bị ảnh hưởng và chuyển toàn bộ đường đánh giá sang workflow preview.

## 3. Chuẩn hóa trước khi tạo digest

- Đặt schema cho từng discriminator op ở ranh giới request. ID step và cột là ASCII có giới hạn. Cột nguồn dùng `cN`; cột tạo mới dùng ID không va chạm `d_calc_<slug>_<counter>` do editor/parser cấp trong namespace riêng (kiểm trùng với cả cột gốc và các bước đang bật). Ghim thứ tự key của object cho canonical JSON và giữ thứ tự mảng; thao tác đổi thứ tự sẽ đổi planDigest. Xây policyDigest riêng từ policy chứa version.
- `filter_rows` dùng cây condition giới hạn thử nghiệm 16 tầng, 128 node và tối đa 256 giá trị cho membership. Mỗi predicate chứa column ID, comparand có tag và luật đơn vị nếu dùng số. Nếu vượt membership, planner yêu cầu thu hẹp hoặc dùng trường đã xác nhận. Việc gộp giá trị tương đương cần giữ same typed membership và cùng chính sách unknown.
- Thuộc tính `onInvalid` v1 là `keep_and_flag` cho đổi kiểu. Nhánh kiểm công thức khai báo đích quan sát; nhánh create khai báo cột đích mới. Create/extract không được đổi ID cột đã tồn tại. Aggregate dùng ID view từ stepId và cho phép đọc qua scope riêng.
- Giữ kết quả normalize gồm read/write set, population dependency và output relation kind cho mỗi step. Mọi candidate từ quick actions, AI hoặc recipe được rebind và validate. UI không gửi write set do người dùng tự khai để thay quyền ghi đã suy ra.
