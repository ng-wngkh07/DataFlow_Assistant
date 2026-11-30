# Hợp đồng AI Gateway

Quy định điểm nối browser và edge cho DF-R10. [Workflow AI](../algorithms/ai-assistance.md) quy định chọn và áp gợi ý tại máy.

## 1. Payload và consent

| Dữ liệu | PLAN | SUGGEST |
|---|---|---|
| Chung | Version, locale VI/EN, `AiGoalEnumSchema` (`clean_duplicates`, `handle_missing`, `normalize_dates`, `normalize_currency`, `trim_text`, `filter_outliers`, `create_calculated_column`, `extract_code_pattern`, `group_and_aggregate`, `filter_rows`, `rename_column`, `revenue_analysis`, `fraud_check`, `general_cleaning`), ID cột riêng theo payload (`p1..p40`), vai trò/kiểu enum và binding cần thiết | Version, locale, intent tư vấn (`OUTLIER` hoặc `PLAN_CHANGE`), ID cột phiên, mục tiêu kinh doanh trong enum |
| Tùy chọn | Tỷ lệ missing theo nhóm. Mẫu danh mục đủ điều kiện theo [workflow AI](../algorithms/ai-assistance.md) | Nhóm cỡ mẫu, tỷ lệ thiếu, dạng phân phối và tỉ lệ ảnh hưởng theo lựa chọn ngưỡng, đều theo nhóm |
| Giữ tại máy | Tên file, nhãn cột gốc, prompt nguyên văn (bao gồm Stage-1 NL Goal Bar), địa chỉ và thông tin liên hệ, định danh, literal filter, số liệu thô | Giá trị chính xác min/max/phân vị, điểm ngoại lệ riêng lẻ và câu hỏi nguyên văn |

1. **Xin đồng ý.** UI hiện chính xác endpoint, loại dữ liệu, giá trị được gửi, coverage quan sát và phạm vi dự kiến. Cho bỏ phần mẫu tùy chọn. Khi có thay đổi nội dung, tạo payload mới để xem và đồng ý lại. Từ chối hoặc hủy trước dispatch có 0 yêu cầu cho hành động đó. Hủy sau dispatch ngừng áp phản hồi, lượt gửi đã phát sinh vẫn được đếm.
2. **Kiểm ở edge.** DTO strict kiểm version, tập enum, trường được phép, phạm vi cột, mục tiêu, token danh mục đã đăng ký và budget. Khóa giới hạn khởi điểm 40 cột (`p1..p40`), 8 mục tiêu, body 16 KiB và deadline đầu cuối 12 giây. Nếu vượt thì yêu cầu thu hẹp trước consent. Bắt buộc thực hiện **cache-before-rate-limit**: `readCache` chạy **trước** `checkRateLimit` để lượt trúng cache canonical digest 24h tiêu thụ `0` quota và `0` provider attempt. Dùng rate limit khởi điểm 5/phút và 30/ngày theo phiên với trần toàn dịch vụ, các con số hiệu chỉnh bằng đo P4. Chỉ ghi log mã lỗi, định lượng và timing theo chính sách.

### Envelope và lỗi giao thức

1. **PLAN (`POST /api/plan`):** Dùng `version`, `language`, `goals`, `columns` và `bindings`. Mỗi column gồm `id` phiên (`p1..p40`), `role`, `type`, có thể kèm `missingBand` và `categorySample` đã consent (`catalogId`, `tokens`, `coverageBand`). Mỗi suggestion item trả về có dạng `{ op, columnAlias, reasonCode, formulaSpec? }`, trong đó `formulaSpec` tùy chọn chỉ dùng alias `p1..p40`: `{ op: "+" | "-" | "*" | "/", leftAlias: AliasId, rightAlias?: AliasId, rightLiteral?: string, scale: 0..8, mode: "create" | "check", targetHint?: string }` — tuyệt đối không chứa nhãn gốc, SQL hay JS.
2. **SUGGEST (`POST /api/suggest`):** Dùng `version: 1`, `language` (`"vi" | "en"`), `goal` (`AiGoalEnumSchema`) và `branch` (`"OUTLIER" | "PLAN_CHANGE"`) cùng nhánh payload `.strict()` tương ứng (không gửi `columns`, `context`, `summary` hay `removalBand`):
   - Nhánh `OUTLIER`: gửi `outlier: { columnId (p1..p40), sampleSizeBand, missingBand, distributionShape, tukeyAvailable, p99Available, tukeyRemovalBand, p99RemovalBand }` (`.strict()`). Response hợp lệ: `{ version: 1, requestId, proposalId, origin, recommendedMethod: "KEEP" | "IQR" | "P99" | "CUSTOM_REVIEW", reasonCode, providerAttempts }`.
   - Nhánh `PLAN_CHANGE`: gửi `deltas: [{ op, deltaKind ("add" | "remove" | "reorder" | "tune"), columnAlias? }]` (`1..8` phần tử, `.strict()`). Response hợp lệ: `{ version: 1, requestId, proposalId, origin, recommendations: [{ action: "keep" | "reorder" | "tune" | "insert_after", targetOp, columnAlias?, reasonCode }] (1..8 phần tử), providerAttempts }`.
   Quy mô, tỷ lệ và coverage dùng nhóm hữu hạn được ghim theo version; mọi tham chiếu binding phải trỏ đúng alias và mục tiêu trong payload.

Gateway ánh xạ mã lỗi `AiErrorCode` đi kèm HTTP status: `AI_INVALID_REQUEST` (400/403/405/415 cho DTO/field/method/content-type/origin sai), `AI_BODY_LIMIT` (413 khi vượt 16 KiB), `AI_RATE_LIMIT` (429, kèm `retryAfter`, `retryable: false`, `0` auto-retry), `AI_TIMEOUT` (504 cho deadline 12s), và `AI_UNAVAILABLE` (503 kèm subcode an toàn `AUTH_ERROR | UPSTREAM_429 | SCHEMA_MISMATCH | PROVIDER_DOWN`). Response typed có `proposalId` khi thành công và `code`/safe message khi lỗi; không ghép prompt gốc, API key hoặc dữ liệu file vào nội dung lỗi.

## 2. Provider, ứng dụng phản hồi và fallback

- Gateway phiên bản 1 định tuyến qua chuỗi `EdgeProviderAdapter`: Primary `GeminiProviderAdapter` (`gemini-2.5-flash-lite`, `responseMimeType: "application/json"`, `responseSchema`, `<= 5,5 giây`) → tối đa một Fallback `GroqLlamaProviderAdapter` (`llama-3.1-8b-instant`, `response_format: { type: "json_schema" }`, `<= 4,5 giây`) trong tổng deadline `12 giây` (bỏ qua fallback khi gặp `429` hoặc `remainingDeadline < 2.500ms`). Gateway tách bỏ dấu rào markdown tùy chọn trước khi chạy `.strict()` Zod validation; mọi alias ngoài phạm vi `p1..p40` hoặc khóa dư đều bị từ chối (`0` quyền thực thi). Đếm riêng 1 lần yêu cầu gateway và tổng số lần gọi provider.
- Trả `version`, `proposalId`, `origin`, `suggestions` (hoặc `recommendations`), `clarifications` và error code khi có. PLAN suggestions gồm `op` enum với tham chiếu cột đã gửi (`p1..p40`), placeholder chính sách hữu hạn và `formulaSpec` tùy chọn. SUGGEST OUTLIER chỉ trả `KEEP`, `IQR`, `P99` hoặc `CUSTOM_REVIEW` cùng `reasonCode`. SUGGEST PLAN_CHANGE trả `recommendations[]` typed theo alias trong DTO. Không trả SQL, code để chạy, bước áp tự động hay ngưỡng số cần tin trực tiếp.
- Worker đối chiếu known scope, schema, cột, thao tác và liên kết với dữ liệu hiện tại. Gợi ý ngưỡng nối đến min/median/IQR/P99 đã tính ở máy. Phản hồi đến sau khi đổi version, dataset hoặc plan được đánh dấu hết hiệu lực. Người dùng còn đầy đủ bước chỉnh, preview và duyệt.
- Thứ tự pipeline `/api/plan` cố định: `method/content-type/origin → byteLength <= 16 KiB → strict DTO + binding check → 24h Exact Canonical-Digest Cache (chỉ cho DTO tối giản không có categorySample) → rate limit (5/phút, 30/ngày, có dọn khóa hết hạn) → Primary → Fallback → 0-token local fallback`. Cache khóa bằng canonical digest của toàn bộ DTO chuẩn hóa và version provider/policy, loại dữ liệu nhạy cảm. Không lưu key cloud ở trình duyệt.
- Mất mạng, timeout, rate limit, provider hoặc schema lỗi đưa người dùng về local planner. Không phát sinh gọi mạng do import, kéo node, chạy, kiểm chứng, lọc chart hoặc xuất. Kiểm ca T11/T15/T16 với canary giả lập và số lượt gateway/provider.

## 3. Validation và ngân sách triển khai

| Điểm nối | Hợp đồng v1 thử nghiệm |
|---|---|
| Transport | POST JSON cùng origin, schema version 1, request ID, DTO strict. 405 sai method, 415 sai content type, 403 origin không hợp lệ. Giới hạn body bằng đếm byte thực trước parse. |
| Bindings | Alias `p1`…`p40` theo mỗi payload; gửi cùng role/type và scope phù hợp. ID cột thật giữ ở client. Mỗi alias duy nhất và output phải tham chiếu alias được gửi. |
| Metric bands | Tỷ lệ chia [0,0], (0,0.25], (0.25,0.50], (0.50,0.75], (0.75,0.95), [0.95,1), [1,1]. Sample size nhóm <20, 20–99, 100–999, ≥1.000. Tập distributionShape gồm constant, skewed_low, skewed_high, balanced và unknown, tạo tại máy theo policy có version. Mọi giá trị wire là enum đã ghim. |
| Request budgets | Bắt đầu với tối đa 3 PLAN và 5 SUGGEST mỗi phiên, 5 yêu cầu/phút và 30/ngày theo bộ đếm phiên/IP đã xác định, cộng trần toàn dịch vụ. Token output SUGGEST tối đa 250 trong cấu hình thử nghiệm. |
| Deadline | Client tổng 12 giây, provider chính tối đa 5,5 giây, fallback tối đa 4,5 giây và phải còn đủ thời gian trong deadline chung. Phân tách gateway call và provider attempts. |
| Response | Union success gồm `AiPlanResponse` (`version/requestId/proposalId/origin/suggestions` kèm `formulaSpec?`/`clarifications/alternatives`) và `AiSuggestResponse` (`OUTLIER \| PLAN_CHANGE`); error gồm `code`, `retryable` và `retryAfter` nếu có. Dùng reason codes VI/EN ở UI. |
| Client UI | Stage-2 Advisor (`Ask / Edit / Plan`) và `OutlierAdvisorPanel` gọi trực tiếp `POST /api/plan` và `POST /api/suggest` sau khi duyệt `AiConsentModal` theo digest, chuyển mượt về cố vấn cục bộ 0-token kèm badge `origin: "local_fallback"` khi offline/429/503/504. |

Duyệt payload theo canonical bytes và scope generation/epoch/plan. Đổi schema, dữ liệu, plan hoặc tập chia sẻ trước dispatch làm mất consent cũ. Không tự gửi lại. Cache cho DTO tối giản đã được xác thực, không lưu fallback local, payload danh mục mở rộng, phân phối, literal nghiệp vụ hoặc API key xuống IndexedDB. Cấu hình provider, khả năng structured output, giới hạn token và chi phí được kiểm tại P4 rồi ghim cho bản phát hành.
