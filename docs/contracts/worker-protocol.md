# Hợp đồng dữ liệu và giao thức Web Worker

Tham chiếu [đặc tả](../product/requirements.md), DF-R02–DF-R06 và DF-R08–DF-R12. Mọi DTO dùng schema strict, version 1. Parser/engine objects nằm trong worker. Dữ liệu gửi qua message dùng kiểu clone được và các ID ASCII đã cấp.

## Định danh và DTO

| Kiểu | Trường và quy tắc |
|---|---|
| WorkspaceKey | `generation` tăng khi tạo lại worker, `epoch` tăng khi thay/reset dataset, `revision` là hash của byte nguồn và cấu hình parser canonical sau import. |
| SourceLocator | Union `csv(record, startLine, field?)`, `xlsx(sheetId, address)`, `json(pointer)`. Offset và kiểu chỉ số được quy định ở parser. |
| CanonicalCell | Discriminated union theo `tag`. `missing/null/blank` có tag riêng, `text` có chuỗi Unicode đã decode, `integer/decimal` có chuỗi số canonical và lexeme tùy nguồn, `boolean` có bool, `date/timestamp` có typed value theo policy, `error` có code nguồn. Dữ liệu chưa đủ bằng chứng giữ biểu diễn nguồn. |
| SnapshotDescriptor | WorkspaceKey, format, parser settings digest, columns có thứ tự, rowCount và schema evidence. Column có columnId, source path/label, display label, type/role evidence. Row có rid và locator. |
| PolicySnapshot | version, registry/parser binding versions, locale/timezone/date reference, unit và precision/rounding, missing policy, binding và rule options. |
| PreviewReport | previewId, WorkspaceKey, draftSeq, planDigest, policyDigest, exactness, scope, per-step effects, data samples tổng tối đa 1.000 dòng trong view preview đang mở, requiredDecisions. |
| VerifiedRunManifest | runId, WorkspaceKey, planDigest, policyDigest, ordered schema, rowCount, order by rid, audit counts, chart/views, rule versions, formula/health summary, formats khả dụng. |

Schema biểu diễn label và giá trị text dạng Unicode đã decode. Kiểm equality của canonical có tag và phần biểu diễn đã cam kết. Các phép normalize chính sách có hiệu ứng rõ, bao gồm NFC hoặc coi tập missing-equivalent là giống nhau đối với thao tác cho phép.

## Envelope

```text
Request  { v, requestId, generation, epoch, revision?, op, payload }
Progress { v, requestId, jobId, generation, epoch, revision?, phase, completed, total? }
Final    { v, requestId, jobId?, generation, epoch, revision?, status, data? | error? }
```

`status` thuộc `OK | NEEDS_INPUT | ERROR | CANCELLED`. ERROR và CANCELLED có error typed. Final chỉ có một lần cho request được worker xử lý. Nếu worker chết, UI kết thúc request đang chờ với `WORKER_LOST` và đóng generation cũ. Revision bắt buộc sau khi import thành công đối với các lệnh gắn dataset. IMPORT final mang revision mới nếu thành công. DRAFT thuộc UI. `draftSeq` tăng mỗi khi draft hoặc policy liên quan đổi, tuần tự trong một epoch. UI gửi INVALIDATE_DRAFT trước lệnh nghiệp vụ của phiên bản mới. Tiến độ đơn điệu trong mỗi pha, total chỉ có khi xác định.

| Lệnh | Payload tối thiểu | Kết quả/điều kiện |
|---|---|---|
| IMPORT | File, parserSettings | SnapshotDescriptor hoặc NeedsInput dùng lựa chọn dạng typed. Epoch được dành cho lần nhập đó. |
| PROFILE | scope, policy | Profile với coverage, diagnostics summary, handle phân trang. |
| INVALIDATE_DRAFT | draftSeq mới | Thu hồi grant, preview theo phiên bản cũ và hủy preview đang chạy. Không thu hồi run đã kiểm chứng. Worker từ chối invalidate trong RUN với WORKER_BUSY. UI khóa chỉnh draft trong RUN, người dùng có thể hủy RUN trước khi sửa. |
| PREVIEW | draftSeq, Plan, PolicySnapshot | PreviewReport. Mỗi lần chỉnh draft/policy có digest mới. |
| APPROVE | draftSeq, previewId, planDigest, policyDigest, confirmEmpty | Grant một lần gắn workspace/preview/TTL. |
| RUN | draftSeq, approvalId, planDigest, policyDigest | Tiêu thụ grant nguyên tử và trả VerifiedRunManifest hoặc lỗi. |
| VIEW | runId hoặc handle phase tương ứng, viewSpec, page | DTO giới hạn theo đúng phạm vi. View dữ liệu kết quả cần run đã kiểm chứng. |
| EXPORT | runId, format, options | Kết quả writer hoàn tất có số dòng/bytes và artifact hoặc lỗi có phạm vi sink. |
| CANCEL | targetJobId | Action acknowledgement. Job đích kết thúc riêng. |
| RESET | nextEpoch | Đóng quyền đọc của epoch cũ và thu hồi stage/grant/run/cache gắn nguồn. |

Một job nặng mỗi tab. UI gộp các lần chỉnh preview đang chờ, gửi draft mới sau khi job hiện tại kết thúc hoặc hủy. Worker trả `WORKER_BUSY` với lệnh nặng trùng trong cùng workspace. CANCEL/RESET và INVALIDATE_DRAFT vẫn được tiếp nhận; scheduler kiểm token trước công bố. UI chỉ áp kết quả khớp request, generation, epoch, revision và job hiện còn chờ. Preview/approval còn phải khớp draftSeq hiện hành. Riêng IMPORT nhận revision mới trong epoch đúng. Request đã kết thúc hoặc bị hủy không thể khôi phục UI state. [Workflow lỗi](../algorithms/error-handling.md) quy định retry và điều kiện generation mới.
