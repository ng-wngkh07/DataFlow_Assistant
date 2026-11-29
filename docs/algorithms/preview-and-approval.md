# Workflow xem tác động và phê duyệt

Nhận snapshot đã khóa, plan và policy digest. Trả per-step effects và page DTO cho UI hoặc quyết định cần bổ sung. Worker là nơi duy nhất cấp grant. [Giao thức](../contracts/worker-protocol.md) định nghĩa khóa vòng đời.

## 1. Preview theo tác động

```text
preview(revision, plan, policy):
    validate(plan, revision, policy)
    state = open_matching_prefix_or_seed_raw(revision, plan, policy)
    for step in remaining_steps:
        check_preconditions(step, state)
        before = state
        state, delta = evaluate_staged(step, state)
        rules = rules_reading(delta.columns, delta.keys, delta.rowset, delta.policy)
        rules = rules + recheck_applicability(delta, before, state)
        recompute_rules(rules, affected_scope_or_exact_fallback(delta))
        save_audit_summary(step, delta)
    return impact_counts, bounded_rows, diagnostics, required_decisions
```

| Tác động | Cách cập nhật |
|---|---|
| Đổi ô cùng kiểu | Chạy lại rule cấp ô và rule chéo trên dòng liên quan. Rule phụ thuộc toàn cột chạy trên đúng phạm vi đó. |
| Đổi thành phần khóa | Kiểm cả nhóm khóa cũ và mới, gồm thành viên, thứ tự và collision. Quét lại cột khóa khi thiếu index đầy đủ. |
| Đổi tập dòng | Cập nhật rule theo population. Tính lại trung vị, phân vị, độ đầy đủ, khóa và các hậu kiểm chịu ảnh hưởng. |
| Đổi kiểu, locale, binding hoặc policy | Xét quy tắc đang chạy và quy tắc từng thiếu tiền đề. Làm mất hiệu lực cache không phù hợp. |
| Đổi ô được công thức tham chiếu | Dùng phụ thuộc trực tiếp hoặc bắc cầu. Nếu thiếu index, kiểm lại vùng công thức hỗ trợ. |

Chẩn đoán mới thay cả dấu lỗi cũ đã hết hiệu lực. Lỗi mới trở về bản nháp cho người dùng. Bản đầu quét lại phạm vi liên quan. Cache tiền tố dùng revision, digest tiền tố, rule/policy version, phạm vi và budget. Tái sử dụng khi mọi yếu tố khớp. Giới hạn checkpoint theo RAM và thu hồi khi reset. Bật index/caching mở rộng sau khi đo preview lặp và vượt ca đối chiếu toàn phần.

## 2. Xem trước và duyệt

- Hiển thị tối đa 1.000 dòng, lấy mẫu xác định và gắn phạm vi. Tính số dòng bị loại chính xác trên toàn bộ tiền tố, kể cả dữ liệu ngoài trang.
- Mỗi bước hiện cột sửa, số ô/khóa, true/false/unknown và số dòng giữ/bỏ. Khi còn 0 dòng, yêu cầu xác nhận riêng.
- Cấp approval khi preview đầy đủ cho plan digest và policy hiện tại. Nếu thiếu quyết định, ảnh hưởng chưa thể kiểm hoặc hết ngân sách cần thiết, cho người dùng thu hẹp, bỏ bước hoặc sửa rồi preview lại.
- Chọn giữ ngoại lệ là mặc định. IQR/P99 hoặc ngưỡng tự nhập tạo filter typed và chính sách unknown. Tính count chính xác cho lựa chọn cuối.

## 3. Oracle xuyên giai đoạn

Fixture CSV có dòng 1 mã 0012, ngày 13/02/2026, lượng 2. Dòng 2 mã 0012 có dấu cách cuối, ngày 14/02/2026, lượng 10. Dòng 3 mã 0007, ngày 03/04/2026, lượng thiếu. Dòng 4 mã 0009, ngày 31/02/2026, lượng thiếu. Chọn DMY và giữ dòng đầu theo mã đã trim.

Thứ tự trim, dedup, điền trung vị, chuẩn hóa ngày cho ID dòng 1, 3, 4. Loại đúng dòng 2, điền 2 cho hai ô thiếu, đổi các ngày hợp lệ sang 2026-02-13 và 2026-04-03, giữ 31/02/2026 kèm cảnh báo. Nếu đổi chính sách fill trước dedup, giá trị điền là 6 và cần preview/approval mới.

## Chốt an toàn

- Lấy mẫu dữ liệu theo rid với lựa chọn xác định; giới hạn toàn bộ trang preview hiện mở ở 1.000 dòng. Phạm vi chẩn đoán và số đếm không bị giới hạn bởi mẫu. Dùng [workflow ngoại lệ](outlier-advice.md) khi xuất phát từ ngưỡng thống kê.
- Cache chỉ ghi sau khi bước hoàn tất. Grant gắn draftSeq và thu hồi qua INVALIDATE_DRAFT khi UI sửa. So full key gồm worker generation, epoch, revision, digest tiền tố, policy/rule versions, projection và phạm vi. Xóa checkpoint chưa hoàn tất; fallback chạy lại tiền tố nếu không đủ RAM hoặc không thể chứng minh hiệu ứng cũ.
- Kiểm lại digest và tính đầy đủ ngay tại APPROVE. Khi hết ngân sách exact, trả `PREVIEW_INCOMPLETE`; có thể hiện thống kê đã đo với nhãn phạm vi. Khi grant hết hạn hoặc không còn khớp, trả `STALE_APPROVAL`. Kiểm ở T05, T06, T14–T16.
