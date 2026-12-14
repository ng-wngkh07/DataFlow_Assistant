# Workflow kiểm chứng độc lập

Nhận snapshot, plan/policy đã duyệt và readback của stage. Trả verified manifest hoặc sai lệch đầu tiên có bước, phạm vi và locator. [Thực thi](execution-and-verification.md) chịu trách nhiệm quản lý stage.

## 1. Bộ kiểm chứng tham chiếu

Giữ logic tham chiếu độc lập với template thực thi cho **cả hai** chế độ `canonical_memory` (`verifyStageReadback`) và `duckdb_columnar` (Independent Columnar Verifier, `blocking=true`, không bỏ qua đọc kiểm ở chế độ columnar). Cùng dùng nghĩa canonical và tham số đã duyệt. Đi từ `raw snapshot` / `raw_table` theo thứ tự plan, kiểm thứ tự schema & ID cột, số dòng & `_rid` đơn điệu duy nhất, **toàn bộ** các cột không thuộc quyền ghi (không chỉ cột ID), giá trị/kiểu được phép đổi, đích ghi và kiểm chứng độc lập trên các cột dẫn xuất trước khi phát hành `VerifiedRunManifest`. Dùng readback trước khi cấp quyền xuất.

| Bất biến | Phép kiểm |
|---|---|
| Danh tính và thứ tự | So tập rid hai chiều, rid trùng, thứ tự, schema và cột mới. |
| Phạm vi ghi | Trên các dòng được giữ, so mọi ô không nằm trong quyền ghi với snapshot gốc. So ô có quyền ghi với giá trị tham chiếu ở bước tương ứng. |
| Biểu diễn | So exact có kiểu và null-safe, gồm missing/blank/null khác nhau, ID text, số decimal và rounding đã duyệt. Hash có thể tìm ứng viên khác biệt, bằng chứng cuối là đối chiếu exact. |
| Row effects | Tính lại bộ lọc true/false/unknown hoặc nhóm trùng trên tập dòng trước bước. Xác định đúng rid bị loại và người sống sót theo policy đã duyệt. |
| Nhóm và tính toán | Tính lại khóa, thành viên hoặc số lượng và aggregate. Kiểm formula theo policy đánh giá bên dưới. |
| Ngân sách | Hết ngân sách verifier là UNVERIFIABLE. Thiếu bằng chứng làm run chưa đủ điều kiện xuất. |

**Staging giao dịch (`on_commit` / `on_rollback`):** Thực thi columnar ghi vào `stage_table` (giữ nguyên `working_table` và `raw_table`). Chỉ khi Independent Verifier (`blocking=true`) trả `OK` và `(generation, epoch, revision, draftSeq)` cùng token hủy còn hiệu lực, `on_commit` mới chạy nguyên tử `DROP TABLE IF EXISTS working_table; ALTER TABLE stage_table RENAME TO working_table;` và công bố `VerifiedRunManifest`. Nếu `VERIFY_FAILED`, `UNVERIFIABLE` hoặc `CANCELLED`, `on_rollback` xóa `stage_table`, giữ nguyên `working_table` đã kiểm chứng trước đó (nếu có) và trả bước + mã bất biến đầu tiên thất bại. Báo cáo giữ chẩn đoán chưa giải quyết. Việc thực thi đúng policy đã duyệt và tính đúng nghiệp vụ là hai trạng thái riêng.

## 2. Phép đối chiếu cuối, Prefix Cache & Split-Quarantine

1. Xây expected rowset, schema và thứ tự từ raw theo plan. Kiểm kết quả từng bước trước khi dọn intermediate. **`CompoundCachePolicy` Prefix Checkpoints** khóa chặt theo `(generation, epoch, revision, policyDigest, prefixPlanDigest)`, bắt buộc thu hồi bởi `INVALIDATE_DRAFT` (ngay cả khi `planDigest` sau đó trùng lại), dọn sạch khi `RESET`, và **không bao giờ** bỏ qua bước readback của Verifier. Với phép biến đổi cấp nhóm, đối chiếu lại key canonical, count và giá trị chỉ số từ dòng tham chiếu. Với công thức, dùng [workflow công thức](formula-checking.md).
2. Đọc theo lô đã sắp rid; merge expected và observed để ghi rid mất, phát sinh hoặc trùng, đối chiếu metadata và mọi ô theo equality typed. So toàn bộ cột ngoài quyền ghi tích lũy trực tiếp với raw trên các rid còn lại. Cột được phép ghi và cột dẫn xuất vẫn so với expected. Readback thiếu dữ liệu hoặc hết budget là `UNVERIFIABLE`; sai cụ thể là `VERIFY_FAILED`.
3. **Split-Quarantine (`Rejected Rows`) bằng SQL Anti-Join:** Trong `duckdb_columnar`, tập dòng bị loại được tính chính xác qua `SELECT b.* FROM stage_before b LEFT JOIN stage_after a ON b._rid = a._rid WHERE a._rid IS NULL ORDER BY b._rid` (không lấy hiệu từ mẫu UI 1.000 dòng), trả `rejectedTotalCount`, mẫu preview `<= 1.000` dòng và nguồn xuất CSV đầy đủ có kiểm chứng. Khóa verified relation và gắn manifest đúng với relation vừa kiểm; thứ tự vật lý không là hợp đồng, luôn dùng `ORDER BY rid`. Một run lỗi không có `runId` xuất hợp lệ.

Mỗi lượt quét trước cho thống kê, nhóm nhãn hoặc chọn dòng đầy đủ nhất phải đọc đủ số dòng của snapshot đầu vào bước đó. Trong từng trang, rid tăng nghiêm ngặt từ con trỏ trước và có thể có khoảng trống sau lọc. Mỗi hàng phải đủ số trường của schema. Nếu thiếu bằng chứng nguồn, trả `UNVERIFIABLE` với lý do `raw_readback_incomplete`. Nếu số trường của hàng staging khác schema đã kiểm, trả `VERIFY_FAILED`. Lượt so sánh cuối vẫn kiểm từng ô và thứ tự rid.

Trong RAM, sau khi xác minh, lập hồ sơ lại trên các dòng còn giữ và schema đầu ra. Cảnh báo từng bước được giữ cùng chẩn đoán đầu ra. Việc kiểm tra công thức của workbook nguồn thuộc bước riêng. Khi không loại dòng nào, điểm trước xử lý của tập giữ lại bằng điểm toàn bộ nguồn. CLI chỉ cần dựng tập rid để xuất các bản ghi bị loại khi có `--rejected`.

Kiểm chốt bằng `T07`, `T13`, `T14`, `T17`, `T19`, `T-K06`, `T-K07` và `DQ16`.
