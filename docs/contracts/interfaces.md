# Hợp đồng AI Gateway

Quy định điểm nối browser và edge cho DF-R10. [Workflow AI](../algorithms/ai-assistance.md) quy định chọn và áp gợi ý tại máy.

## 1. Payload và consent

| Dữ liệu | PLAN | SUGGEST |
|---|---|---|
| Chung | Version, locale VI/EN, intent enum, ID cột riêng theo payload, vai trò/kiểu enum và binding cần thiết | Version, locale, intent tư vấn, ID cột phiên, mục tiêu kinh doanh trong enum |
| Tùy chọn | Tỷ lệ missing theo nhóm. Mẫu danh mục đủ điều kiện theo [workflow AI](../algorithms/ai-assistance.md) | Nhóm cỡ mẫu, tỷ lệ thiếu, dạng phân phối và tỉ lệ ảnh hưởng theo lựa chọn ngưỡng, đều theo nhóm |
| Giữ tại máy | Tên file, nhãn cột gốc, prompt, địa chỉ và thông tin liên hệ, định danh, literal filter, số liệu thô | Giá trị chính xác min/max/phân vị, điểm ngoại lệ riêng lẻ và câu hỏi nguyên văn |

1. **Xin đồng ý.** UI hiện chính xác endpoint, loại dữ liệu, giá trị được gửi, coverage quan sát và phạm vi dự kiến. Cho bỏ phần mẫu tùy chọn. Khi có thay đổi nội dung, tạo payload mới để xem và đồng ý lại. Từ chối hoặc hủy trước dispatch có 0 yêu cầu cho hành động đó. Hủy sau dispatch ngừng áp phản hồi, lượt gửi đã phát sinh vẫn được đếm.
2. **Kiểm ở edge.** DTO strict kiểm version, tập enum, trường được phép, phạm vi cột, mục tiêu, token danh mục đã đăng ký và budget. Khóa giới hạn khởi điểm 40 cột, 8 mục tiêu, body 16 KiB và deadline đầu cuối 12 giây. Nếu vượt thì yêu cầu thu hẹp trước consent. Dùng rate limit khởi điểm 5/phút và 30/ngày theo phiên với trần toàn dịch vụ, các con số hiệu chỉnh bằng đo P4. Chỉ ghi log mã lỗi, định lượng và timing theo chính sách.

### Envelope và lỗi giao thức

PLAN dùng version, language, goals, columns và bindings. Mỗi column gồm id phiên, role, type, có thể kèm missingBand và categorySample đã consent. CategorySample gồm catalogId, tokens và coverageBand. SUGGEST dùng version, language, goal, columns và context, kèm đúng một nhánh. Nhánh OUTLIER có columnId và summary gồm sampleSizeBand, missingBand, distributionShape và removalBand theo method khả dụng. Nhánh PLAN_CHANGE có op enum, deltaKind (add, remove, reorder, tune) và alias có liên quan, giới hạn 8 bộ thay đổi tóm tắt. Quy mô, tỷ lệ và coverage dùng nhóm hữu hạn được ghim theo version. Mọi tham chiếu binding phải trỏ đúng id và mục tiêu trong payload.

Gateway dùng 400 cho DTO/field sai, 413 khi vượt body, 429 cho rate limit, 503 khi provider không khả dụng hoặc không trả cấu trúc hợp lệ, và 504 cho deadline. Response typed có proposalId khi thành công và error code/safe message khi lỗi. Không ghép prompt gốc hoặc dữ liệu file vào nội dung lỗi.

## 2. Provider, ứng dụng phản hồi và fallback

- Gateway phiên bản 1 gửi dữ liệu hợp lệ tới provider theo cấu hình edge. Ràng buộc structured output và nguồn của các gợi ý. Khi lỗi có thể phục hồi, tối đa một fallback provider trong cùng deadline. Đếm riêng 1 lần yêu cầu gateway và tổng số lần gọi provider. DTO của client không hợp lệ kết thúc trước provider. Provider timeout, unavailable hoặc output sai schema có thể kích hoạt đúng một fallback trong deadline.
- Trả version, proposalId, origin, suggestions, clarifications và error code khi có. PLAN suggestions gồm op enum với tham chiếu cột đã gửi và placeholder chính sách hữu hạn. SUGGEST OUTLIER chỉ trả KEEP, IQR, P99 hoặc CUSTOM_REVIEW cùng reason code. SUGGEST PLAN_CHANGE trả đề xuất typed và chỉ dựa trên alias trong DTO. Không trả SQL, code để chạy, bước áp tự động hay ngưỡng số cần tin trực tiếp.
- Worker đối chiếu known scope, schema, cột, thao tác và liên kết với dữ liệu hiện tại. Gợi ý ngưỡng nối đến min/median/IQR/P99 đã tính ở máy. Phản hồi đến sau khi đổi version, dataset hoặc plan được đánh dấu hết hiệu lực. Người dùng còn đầy đủ bước chỉnh, preview và duyệt.
- Cache đề xuất từ payload tối giản tối đa 24 giờ, khóa bằng canonical digest của toàn bộ DTO đã chuẩn hóa và version provider/policy, bao gồm thứ tự và binding alias. Dùng lại sau khi kiểm cột/kiểu/scope hiện tại. Cache lưu đề xuất đã qua schema và loại dữ liệu nhạy cảm. Payload mẫu mở rộng hoặc summary theo dữ liệu chỉ dùng trong phiên. Không lưu key cloud ở trình duyệt.
- Mất mạng, timeout, rate limit, provider hoặc schema lỗi đưa người dùng về local planner. Không phát sinh gọi mạng do import, kéo node, chạy, kiểm chứng, lọc chart hoặc xuất. Kiểm ca T11/T15/T16 với canary giả lập và số lượt gateway/provider.

## 3. Validation và ngân sách triển khai

| Điểm nối | Hợp đồng v1 thử nghiệm |
|---|---|
| Transport | POST JSON cùng origin, schema version 1, request ID, DTO strict. 405 sai method, 415 sai content type, 403 origin không hợp lệ. Giới hạn body bằng đếm byte thực trước parse. |
| Bindings | Alias `p1`…`p40` theo mỗi payload; gửi cùng role/type và scope phù hợp. ID cột thật giữ ở client. Mỗi alias duy nhất và output phải tham chiếu alias được gửi. |
| Metric bands | Tỷ lệ chia [0,0], (0,0.25], (0.25,0.50], (0.50,0.75], (0.75,0.95), [0.95,1), [1,1]. Sample size nhóm <20, 20–99, 100–999, ≥1.000. Tập distributionShape gồm constant, skewed_low, skewed_high, balanced và unknown, tạo tại máy theo policy có version. Mọi giá trị wire là enum đã ghim. |
| Request budgets | Bắt đầu với tối đa 3 PLAN và 5 SUGGEST mỗi phiên, 5 yêu cầu/phút và 30/ngày theo bộ đếm phiên/IP đã xác định, cộng trần toàn dịch vụ. Token output SUGGEST tối đa 250 trong cấu hình thử nghiệm. |
| Deadline | Client tổng 12 giây, provider chính tối đa 5,5 giây, fallback tối đa 4,5 giây và phải còn đủ thời gian trong deadline chung. Phân tách gateway call và provider attempts. |
| Response | Union success gồm version/requestId/proposalId/origin/suggestions/clarifications/alternatives tùy endpoint; error gồm code, retryable và retryAfter nếu có. Dùng reason codes VI/EN ở UI. |

Duyệt payload theo canonical bytes và scope generation/epoch/plan. Đổi schema, dữ liệu, plan hoặc tập chia sẻ trước dispatch làm mất consent cũ. Không tự gửi lại. Cache cho DTO tối giản đã được xác thực, không lưu fallback local, payload danh mục mở rộng, phân phối, literal nghiệp vụ hoặc API key xuống IndexedDB. Cấu hình provider, khả năng structured output, giới hạn token và chi phí được kiểm tại P4 rồi ghim cho bản phát hành.
