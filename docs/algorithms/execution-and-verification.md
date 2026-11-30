# Workflow thực thi trên stage

Nhận approval gắn plan/policy, mở snapshot đúng revision. Trả verified manifest qua [workflow kiểm chứng](verification.md) hoặc terminal fault. Giữ publisher trong scheduler.

## 1. Thực thi trên stage

1. Xác thực schema, binding, revision, digest, policy, quyền chạy và xác nhận nội dung 0 dòng khi cần dưới `WorkerScheduler` thống nhất cho **cả hai** chế độ `canonical_memory` (`< 5 MiB` và `< 25.000` dòng) và `duckdb_columnar` (`>= 5 MiB` hoặc `>= 25.000` dòng). Tiêu thụ approval atomically khi RUN nhận việc. Gieo stage tạm (`stage_table`, giữ nguyên `working_table` và `raw_table`) từ snapshot gốc. Cache preview không thay stage chạy thật; prefix checkpoint (`CompoundCachePolicy`) khóa theo `(generation, epoch, revision, policyDigest, prefixPlanDigest)` bị dọn ngay khi `INVALIDATE_DRAFT`/`RESET`.
2. Lowering từng variant vào template JS/DuckDB đồng nhất ngữ nghĩa (`derive_formula_check` `#CALC!`/`FX06`, làm tròn `scale`, `metric`, `check` chỉ đọc; `deduplicate` giữ NULL; `parse_currency` số kế toán `(1.000) -> -1000`; `aggregate_group` `${agg}_${measureColumnId}`). Bind literal typed và ID nội bộ đã phân giải. Filter có ngữ nghĩa 3 trạng thái rõ. Tạo cột chỉ dùng đích mới được khai báo. Projection không ghi nhầm schema hoặc đổi thứ tự nguồn.
3. Chạy đúng chuỗi đã duyệt trên `stage_table`. Giữ lineage, phạm vi ghi, rid mất/giữ (`removedSampleRids`), count chính xác và chẩn đoán theo bước. Chỉ hoán đổi `on_commit` (`ALTER TABLE stage_table RENAME TO working_table`) sau khi Independent Verifier (`blocking=true`) trả `OK`; khi lỗi hoặc hủy thực hiện `on_rollback` để xóa `stage_table`.
4. Gửi tiến độ theo batch hoặc điểm kiểm có thể hủy. Engine hoặc budget lỗi thì giải phóng stage và gửi lỗi tương ứng. Mọi kết quả mang đúng `jobId`, `generation`, `epoch` và `revision`.

## Vòng đời lưu trữ

- Với mỗi step, xác định input relation, write set và biến đổi rowset từ domain. Giữ raw chỉ đọc qua API nội bộ. Materialize output nếu cần mutation hoặc readback; chỉ dùng projection/view khi semantics không phụ thuộc alias và có thể kiểm chứng ngay.
- Sau từng bước, đọc lại kết quả để verifier đối chiếu độc lập. Ledger của compiler là dữ liệu quan sát, không phải bảng kỳ vọng. Giữ input/output cần thiết đến khi verifier chốt bước rồi giải phóng phần tạm không còn dùng.
- Biểu diễn các ô typed và giá trị gốc qua cột/tag hoặc sidecar cho trạng thái hỗn hợp. Literal dùng binding của engine; tên cột vật lý lấy từ registry nội bộ từng relation. Quy tắc từng variant nằm trong [workflow biến đổi](normalization-and-transforms.md).
- Cấp manifest một lần sau full readback. Chặn công bố nếu token bị hủy hoặc workspace không còn khớp. Nếu lỗi, giữ raw và áp [workflow lỗi](error-handling.md). T07 và T17 kiểm scope từng bước và công bố.
