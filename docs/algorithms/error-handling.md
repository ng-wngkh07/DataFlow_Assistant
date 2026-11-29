# Workflow xử lý lỗi, hủy và phục hồi

Nhận lỗi có ngữ cảnh từ parser, worker, verifier, writer, IndexedDB hoặc edge. Trả fault typed, trạng thái an toàn và lựa chọn phục hồi. [Danh mục](../product/diagnostic-catalog.md) quy định mã, ca và điều kiện phát hiện. [Giao thức worker](../contracts/worker-protocol.md) quy định envelope.

## 1. Record và phân loại

- `Fault` gồm code, reason, phase, scope, retryKind, safeArgs, optional locator/stepId và correlation ID của request/job. `retryKind` thuộc `none | after_input | explicit_retry | reinitialize`. Dùng message key i18n và safeArgs, giữ chi tiết exception trong bộ nhớ cục bộ có giới hạn. Edge chỉ có technical metadata.
- `Diagnostic` gồm family, reason, version, status, severity, snapshot key, scope, vị trí, impact/count, provenance và rule action. Status lõi là `VIOLATION | NEEDS_DECISION | NOT_APPLICABLE | NOT_CHECKED`. Pass count giữ trong profile; diagnostic chi tiết phân trang.
- Nhiều điều kiện xảy ra cùng lệnh lấy trạng thái theo biên phát hiện đầu tiên; stale/hủy thắng tại biên công bố, sau đó mới xét publish. Kiểm gate theo thứ tự. Lỗi dữ liệu được giữ trong profile; thiếu chính sách có thể trả NEEDS_INPUT. Verify mismatch rõ ràng là VERIFY_FAILED; thiếu khả năng đối chiếu là UNVERIFIABLE. Lỗi writer tác động artifact, không đổi kết quả verified.
- Dedup diagnostic theo rule version, scope và locator. Khi một lỗi toán hạng có cả FX06 và NUM08, giữ liên kết cùng nguyên nhân, chỉ dùng mẫu số của rule được áp khi tính điểm. Thứ tự trả trang theo severity, family, locator và ID ổn định.

## 2. Thuật toán terminal và cleanup

```text
finalize(job, observation):
    if job.workspace != current_workspace or job.cancelled:
        discard(job.owned_stage_and_urls)
        finish_once_if_waiting(job, cancellation_or_stale_fault)
        return
    classify(observation)
    if observation.blocks_publish:
        discard(job.owned_stage_and_urls)
        preserve_readable_snapshot_and_eligible_verified_runs()
        finish_once(job, typed_fault_or_needs_input)
        return
    outcome = check_budget_and_required_evidence(job)
    if outcome.failed:
        discard(job.owned_stage_and_urls)
        finish_once(job, outcome.typed_fault)
        return
    publish_in_scheduler_if_scope_and_token_still_valid(job)
```

Cancellation, reset và publish đi qua cùng scheduler. Kiểm draftSeq cho kết quả preview, grant và RUN theo khóa phiên đã nhận. Giữa các batch và trước trao quyền, kiểm cả cancellation, scope và budget. Nếu kiểm cuối phát sinh lỗi, xử lý cùng nhánh cleanup. Đóng cursor, unregister bộ nhớ/Blob/object URL, giải phóng SQL relation và kết nối khi hỏng. Giữ snapshot hoặc kết quả đã kiểm chứng cũ đúng epoch khi vẫn đọc được. Một bản retry bắt đầu từ state biết rõ. Retry RUN luôn cần grant mới.

## 3. Hủy, treo, thay file

1. CANCEL đánh dấu đúng job; UI khóa hành động và chờ terminal ack. Khi vượt ngưỡng hủy thử nghiệm hai giây, chấm dứt worker nếu job chưa đáp. Đóng generation cũ và mọi run/approval của nó.
2. Nếu UI còn File capability trong phiên, bootstrap worker mới rồi IMPORT lại với parser settings đã xác nhận. Cấp generation và epoch mới. Rebind draft và preview lại. Nếu File không còn đọc được, trở về màn nhập và giải thích.
3. RESET hoặc chọn file khác tăng epoch ngay phía UI để drop kết quả cũ, báo scheduler cancel/cleanup rồi mở lượt nhập mới sau khi executor sẵn sàng. Yêu cầu chậm từ generation/epoch cũ không được hiển thị hoặc cấp lại quyền.
4. Lỗi parser quay về lựa chọn cấu hình hoặc nguồn, theo fault và reason. Vượt budget hiện limit dimension và phạm vi; tránh retry y nguyên. Lỗi writer giữ verified run và cho đổi định dạng; nếu download dở có thể còn ở sink, báo partial và bước dọn thủ công theo môi trường.
5. Edge failure giữ draft/lựa chọn, trả fallback tại máy. Chỉ adapter đã được cấu hình thử tối đa một provider fallback khi loại lỗi có thể hồi phục và còn deadline. Rate limit phía gateway và validation không retry. Lượt người dùng mới qua consent theo giao thức.

## 4. Bằng chứng và khóa hồi quy

Mỗi lỗi kiểm đủ điều kiện phát hiện, mã/reason, trạng thái sau lỗi và đường phục hồi. Với stage bị hỏng, kiểm raw còn nguyên, không có verified run mới và EXPORT của run mới bị từ chối. Với quota/timeout, đếm gateway/provider và xác nhận local planner hoạt động. Với crash, ghi generation và kiểm phản hồi cũ bị bỏ. Chạy T07, T11–T12 và T18–T22 bằng [hướng dẫn nghiệm thu](../quality/acceptance.md).
