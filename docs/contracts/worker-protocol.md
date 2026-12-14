# Hợp đồng dữ liệu và giao thức Web Worker

Tham chiếu [đặc tả](../product/requirements.md), DF-R02–DF-R06 và DF-R08–DF-R12. Mọi DTO dùng schema strict, version 1. Parser/engine objects nằm trong worker. Dữ liệu gửi qua message dùng kiểu clone được và các ID ASCII đã cấp.

## Định danh và DTO

| Kiểu | Trường và quy tắc |
|---|---|
| WorkspaceKey | `generation` tăng khi tạo lại worker, `epoch` tăng khi thay/reset dataset, `revision` là hash của byte nguồn và cấu hình parser canonical sau import. |
| SourceLocator | Union `csv(record, startLine, field?)`, `xlsx(sheetId, address)`, `json(pointer)`. Offset và kiểu chỉ số được quy định ở parser. |
| CanonicalCell | Discriminated union theo `tag`. `missing/null/blank` có tag riêng, `text` có chuỗi Unicode đã decode, `integer/decimal` có chuỗi số canonical và lexeme tùy nguồn, `boolean` có bool, `date/timestamp` có typed value theo policy, `error` có code nguồn. Dữ liệu chưa đủ bằng chứng giữ biểu diễn nguồn. |
| SnapshotDescriptor | `WorkspaceKey`, `format` (gồm `csv`, `tsv`, `xlsx`, `json`, `ndjson`, `parquet`, `xml`, `html`, `markdown`, `yaml`, `text`), `parserSettingsDigest`, `fileByteLength`, `columns` có thứ tự (`columnId`, `ordinal`, `sourceLabel`, `displayLabel`, `inferredType`, `inferredRole`, `hasLeadingZeroEvidence: boolean`, `derivedFromStepId?: string`), `rowCount`, `sheetName?`, `availableSheets?`, `mergedRanges?`, `dateSystem?`, `inferredContext`. Row có `rid` và `locator`. |
| ProfileReport | `workspaceKey`, `policyDigest`, `engineMode` (`"canonical_memory" \| "duckdb_columnar"` — quy định `< 5 MiB` và `< 25.000` dòng vs `>= 5 MiB`, `>= 25.000` dòng hoặc Parquet/TSV/JSON lớn; kèm `storageMode: "opfs" \| "memory"` trong runtime DuckDB), `health`, `diagnostics`, `columnProfiles`, `formulaAudits`, `checkedCount`, `uncheckedCount`, `excludedCount`. |
| PolicySnapshot | version, registry/parser binding versions, locale/timezone/date reference, unit và precision/rounding, missing policy, binding và rule options. |
| PreviewReport | `previewId`, `WorkspaceKey`, `draftSeq`, `planDigest`, `policyDigest`, `exact`, `inputRowCount`, `outputRowCount`, `columns`, `stepEffects`, `removedSampleRids: number[] (max 500)`, `sampleRows` tối đa `BUDGET_LIMITS.maxPreviewRows` (`1.000` dòng; `PreviewReportSchema` `.strict()` không có trường `previewCap` riêng — UI đối chiếu `inputRowCount`/`outputRowCount` để hiển thị banner giới hạn preview), `requiredDecisions`, `requiresEmptyConfirm`. |
| NodeBundleReport | `targetNodeId`, `inputColumns`, `inputRowCount`, `inputSampleRows (<= 1.000)`, `outputColumns`, `outputRowCount`, `outputSampleRows (<= 1.000)`, `rejectedColumns`, `rejectedTotalCount`, `rejectedSampleRows (<= 1.000)`, `rejectedReason: "filtered_out" \| "duplicate_removed" \| "none"`, `stepEffect?`, `pinnedCacheHit?`. |
| VerifiedRunManifest | `runId`, `WorkspaceKey`, `planDigest`, `policyDigest`, `ordered schema`, `rowCount`, `order by rid`, `audit counts`, `chart/views`, `rule versions`, `formula/health summary`, `formats` khả dụng, chứng thực `blocking=true`. |

Trong hợp đồng v1, `remainingDiagnostics` của chế độ bộ nhớ gồm chẩn đoán khi quét lại bảng kết quả và cảnh báo từng bước. Chế độ cột dùng báo cáo của bảng đã xử lý. Không suy ra Quality Gate từ điểm sức khỏe hoặc trạng thái xác minh.

Với `EXPORT` định dạng `parquet`, sau khi kiểm tra khóa workspace và run, chế độ cột đọc `verified_table` theo thứ tự rid và kiểm số dòng với manifest. Chế độ bộ nhớ dùng các hàng đã công bố của scheduler. Giữ nguyên DTO và mã `EXPORT_FAILED`.

Schema biểu diễn label và giá trị text dạng Unicode đã decode. Kiểm equality của canonical có tag và phần biểu diễn đã cam kết. Các phép normalize chính sách có hiệu ứng rõ, bao gồm NFC hoặc coi tập missing-equivalent là giống nhau đối với thao tác cho phép.

## Envelope

```text
Request  { v, requestId, generation, epoch, revision?, op, payload }
Progress { v, requestId, jobId, generation, epoch, revision?, phase, completed, total? }
Final    { v, requestId, jobId?, generation, epoch, revision?, status, data? | error? }
```

`status` thuộc `OK | NEEDS_INPUT | ERROR | CANCELLED`. ERROR và CANCELLED có error typed. Final chỉ có một lần cho request được worker xử lý. **Cả hai chế độ `canonical_memory` (`< 5 MiB` và `< 25.000` dòng) và `duckdb_columnar` (`>= 5 MiB` hoặc `>= 25.000` dòng; ghi chú: `dataflow.worker.ts` hiện kiểm `>= 5 MiB` trước parse và sẽ đồng nhất ngưỡng `>= 25.000` dòng ở M2-B) bắt buộc đi qua `WorkerScheduler` thống nhất** (không bỏ qua rào chặn ở chế độ columnar). Mọi thông điệp phụ trợ đọc/xem trước (`RAW_PAGE`, `VERIFIED_PAGE`, `PREVIEW_AT_NODE`, `PREVIEW_NODE_BUNDLE`, `BUILD_AI_CONSENT`, `OUTLIER_SUMMARY`) đều phải mang `(generation, epoch, revision?)` và UI bắt buộc loại bỏ phản hồi cũ không khớp. Nếu worker chết, UI kết thúc request đang chờ với `WORKER_LOST` và đóng generation cũ. Revision bắt buộc sau khi import thành công đối với các lệnh gắn dataset. IMPORT final mang revision mới nếu thành công. DRAFT thuộc UI. `draftSeq` tăng mỗi khi draft hoặc policy liên quan đổi, tuần tự trong một epoch. UI gửi INVALIDATE_DRAFT trước lệnh nghiệp vụ của phiên bản mới. Tiến độ đơn điệu trong mỗi pha, total chỉ có khi xác định.

| Lệnh | Payload tối thiểu | Kết quả/điều kiện |
|---|---|---|
| IMPORT | File, parserSettings | SnapshotDescriptor hoặc NeedsInput dùng lựa chọn dạng typed. Epoch được dành cho lần nhập đó. |
| PROFILE | scope, policy | Profile với coverage, diagnostics summary, handle phân trang. |
| INVALIDATE_DRAFT | draftSeq mới | Tăng `draftSeq`, thu hồi `activeGrant`, `latestPreview` và dọn sạch prefix checkpoint cũ (`CompoundCachePolicy`) ở **cả hai** chế độ `canonical_memory` và `duckdb_columnar` (ngay cả khi `planDigest` sau đó trùng lại). Không thu hồi run đã kiểm chứng. Worker từ chối invalidate trong RUN với `WORKER_BUSY`. |
| PREVIEW | draftSeq, Plan, PolicySnapshot | `PreviewReport` (gồm `removedSampleRids` và `NodeBundleReport` qua SQL anti-join cho `Rejected Rows`). Mỗi lần chỉnh draft/policy có digest mới. |
| APPROVE | draftSeq, previewId, planDigest, policyDigest, confirmEmpty | Grant một lần (TTL 15 phút) gắn `WorkspaceKey`, `exact` preview và `planDigest`/`policyDigest`. |
| RUN | draftSeq, approvalId, planDigest, policyDigest | Xác thực và tiêu thụ `ApprovalGrant` nguyên tử, chạy trên stage tạm và qua Independent Verifier (`blocking=true`) trước `on_commit` (`ALTER TABLE stage_table RENAME TO working_table`) hoặc `on_rollback`; trả `VerifiedRunManifest` hoặc lỗi. |
| VIEW | runId hoặc handle phase tương ứng, viewSpec, page | DTO phân trang giới hạn (`<= 200` dòng/trang; preview tối đa `1.000` dòng kèm banner giới hạn preview khi tổng dòng vượt `BUDGET_LIMITS.maxPreviewRows`) cung cấp cùng bộ prop (`columns`, `columnProfiles`, `diffs`, `lineageMap`, `onColumnQuickAction`) cho `<DataGrid>` ảo hóa tại Stage 1, Stage 2 Dock, Stage 3, NDV Modal và Inspector Drawer (xem [UI recipes](../product/ui-recipes.md)). View dữ liệu kết quả cần run đã kiểm chứng. |
| EXPORT | runId, format, options | Xuất đủ 100% `verifiedRowCount` dòng cho `csv` (UTF-8 BOM + chống chèn công thức), `xlsx` (values-only, **không** cắt 50k dòng hay fallback ngầm sang HTML — trả `EXPORT_FAILED` nếu lỗi ghi trong khi giữ `verifiedRun`), `json`, `html` (báo cáo offline), `parquet` (cả `duckdb_columnar` lẫn `canonical_memory` qua DuckDB staging), và CSV Split-Quarantine (`Rejected Rows` đã kiểm chứng). Phía UI có thêm `Export SQL (.sql)` biên dịch thuần Plan đã duyệt sang DuckDB SQL. |
| CANCEL | targetJobId | Action acknowledgement. Job đích kết thúc riêng. |
| RESET | nextEpoch | Đóng quyền đọc của epoch cũ và thu hồi stage/grant/run/cache gắn nguồn. |

Một job nặng mỗi tab. UI gộp các lần chỉnh preview đang chờ, gửi draft mới sau khi job hiện tại kết thúc hoặc hủy. Worker trả `WORKER_BUSY` với lệnh nặng trùng trong cùng workspace. CANCEL/RESET và INVALIDATE_DRAFT vẫn được tiếp nhận; scheduler kiểm token trước công bố. UI chỉ áp kết quả khớp request, generation, epoch, revision và job hiện còn chờ. Preview/approval còn phải khớp draftSeq hiện hành. Riêng IMPORT nhận revision mới trong epoch đúng. Request đã kết thúc hoặc bị hủy không thể khôi phục UI state. [Workflow lỗi](../algorithms/error-handling.md) quy định retry và điều kiện generation mới.

Các trường tùy chọn sau thuộc policy hoặc bước đã xác nhận và tham gia tính digest hiện hành. Plan cũ bỏ qua các trường này vẫn dùng cách đối chiếu công thức chung.

- `derive_formula_check` ở chế độ `check` nhận `businessRule` cho phép chọn DOM03, DOM08, DOM10 hoặc DOM12. Người dùng chọn quy tắc, biểu thức và cột quan sát. Preview so sánh kết quả decimal đã làm tròn theo scale với giá trị nguồn trong tolerance và giữ nguyên ô. Lỗi mẫu số bằng 0 trả NUM08.
- `aggregate_group.dimension` liên kết cột đơn vị hoặc tiền tệ. Nhóm có nhiều đơn vị hoặc thiếu đơn vị trả metric null và chẩn đoán NUM05/NUM06. Đếm dòng vẫn khả dụng.
- `policy.boundRules` lưu tối đa 32 kiểm tra đã chọn, kèm mã, cột chính, cột đối chiếu hoặc hai biên khi cần. Khoảng ngày ISO và miền số bao gồm cả hai biên. Mỗi quy tắc đếm các dòng đủ dữ kiện và giữ tối đa 500 chỉ số dòng vi phạm. Cấu hình chạy trong worker trên thiết bị.
- `policy.formulaComparison` cho phép chọn sai số mặc định hoặc đánh dấu chính sách đối chiếu cache XLSX chưa quyết định. Sau bước thay đổi dữ liệu, preview và manifest ghi FX08 khi một công thức còn trong bảng phụ thuộc vào ô bị thay đổi hoặc bị loại.

Trong PROFILE, PREVIEW và manifest đã kiểm chứng, mỗi cảnh báo theo dòng mang `rid` hoặc `affectedRids` (tối đa 500 ID khác nhau). `count` vẫn đếm theo quy tắc, ví dụ số nhóm va chạm. Giao diện phân trang các ID đã thu thập, tra locator bằng RAW_PAGE trên snapshot gốc để xác định cả các dòng đã bị loại. Các lỗi cấp tệp, schema hoặc biểu thức giữ phạm vi tương ứng.

## Chuỗi biểu đồ trong VIEW và EXPORT

Worker nhận đặc tả biểu đồ đã ánh xạ sang columnId cục bộ, kiểm runId và dùng dữ liệu verified. Với DuckDB, worker đọc các cột cần thiết theo lô có thứ tự rid, kiểm hủy và đối chiếu tổng số dòng trước khi dựng biểu đồ.
