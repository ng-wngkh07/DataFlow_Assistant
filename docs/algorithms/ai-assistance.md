# Workflow trợ giúp AI và ánh xạ danh mục

Nhận mục đích VI/EN, binding, policy chia sẻ và scope đang làm việc. Trả ứng viên, quyết định còn thiếu hoặc local fallback. [Hợp đồng gateway](../contracts/interfaces.md) định nghĩa DTO, vận chuyển và giới hạn.

## 1. Gợi ý tại máy

1. Quy trình NL cục bộ 4 bước (`src/domain/local-advisor.ts`, 0-token):
   - **Stage-1 NL Goal Bar:** Tiếp nhận mục tiêu VI/EN tùy chọn ngay tại `ImportStage`, mang `goalText` xuyên suốt `IMPORT → PROFILE → DRAFT` để dựng sẵn bước nháp và chip giải quyết mơ hồ trong `PlanStage`.
   - **Chặn Auto-Clean Hijack:** Phím tắt auto-clean (`dọn sạch toàn bộ`, `auto clean`, `clean all`) chỉ kích hoạt khi prompt **không** chứa động từ thao tác tường minh, biểu thức so sánh hay công thức `=`.
   - **Predicate ghép & Từ đồng nghĩa song ngữ:** Giữ nguyên `and`/`và` bên trong điều kiện `filter_rows`; phân giải cột bằng chuẩn hóa bỏ dấu + từ điển đồng nghĩa VI↔EN (`tuổi↔age`, `giá/đơn giá↔price`, `số lượng↔quantity`, `doanh thu/tổng tiền↔total/amount/revenue/sales`, `ngày↔date`, `khu vực↔region/state/city`) + trùng khớp token; phân tích công thức bằng parser đệ quy `FormulaExprAst` ([kiểm tra công thức](formula-checking.md)).
   - **Chip `DisambiguationItem[]` tường minh:** Khi một mệnh đề có `0` cột khớp hoặc `>= 2` ứng viên đồng hạng, phát `DisambiguationItem` (`{ clause, ambiguityType: "unresolved" | "ambiguous_column", candidates[] }`) thành chip cho người dùng chọn — **không** âm thầm chọn `columns[0]`.
2. Dùng `Safe Formula Studio` (`/` `VarReferencePicker` kèm gợi ý giá trị mẫu, kiểm AST `< 5ms`, preview 5 dòng xanh/đỏ tại máy) và role/lineage state để kiểm tiền đề khi kéo, bật/tắt hoặc sửa node với `0` lượt gọi gateway. Các alternatives typed còn hợp lệ có thể giữ từ lần PLAN đã đồng ý.
3. Với danh mục, group exact toàn cột trên scope tiền tố. Giữ tag phân biệt text `0` và number `0`. Chuẩn hóa NFC, trim, casing theo locale và tra alias versioned. Ambiguous/unmatched cần người dùng chọn. Dùng toàn bộ scope để hiện count và alias hiếm. Sau xác nhận tạo membership typed, chịu trần plan.

## 2. Adaptive coverage

1. Hỏi người dùng xác nhận cột phù hợp với catalog công khai đã đăng ký. Loại cột định danh, PII, liên hệ, text tự do hoặc quyền chia sẻ chưa rõ. Giá trị chỉ đủ điều kiện nếu có đúng một token trong catalog và nằm trong scope. Bảo toàn quyền bỏ phần sample trước consent.
2. Đặt N bằng số dòng không thiếu trong scope, gồm cả giá trị không được chọn để gửi. Gộp các alias của cùng token, đếm theo dòng, sắp tần suất giảm dần rồi token ASCII tăng dần. Chọn token tới khi tổng đếm / N ≥ 0,95 hoặc đủ 25 token. Nếu N = 0 không có sample. Báo chính xác coverage và phần chưa phủ tại máy; DTO chỉ gồm token và coverageBand. Thiếu token đủ điều kiện giữ coverage thấp và vẫn gợi ý cục bộ.
3. Xem payload đúng byte, scope và endpoint; đồng ý theo lượt. Đổi selection, dữ liệu, plan hoặc payload trước gửi yêu cầu đồng ý lại. Từ chối thông tin mẫu vẫn có thể dùng local hoặc xem DTO rút gọn cho một lượt đồng ý mới.

## 3. Tích hợp phản hồi

- Hỏi AI gửi /api/plan sau xác nhận, kèm X-DataFlow-Fresh bằng 1. Dashboard dùng /api/dashboard. /api/suggest hỗ trợ OUTLIER và PLAN_CHANGE tại gateway. Đổi tab không tạo lượt gửi. Xem [hợp đồng](../contracts/interfaces.md) và [đánh giá đoạn trích](document-review.md).
- Kiểm scope request, generation, epoch, revision, draft và schema phản hồi. Bảng Đề xuất hiển thị từng thao tác, nhãn cột ánh xạ tại máy, lý do và mục cần làm rõ của PLAN. Bảng Ngoại lệ hiển thị phương pháp gợi ý và lý do cho cột đã gửi. Nút **Thêm vào bản nháp** thêm từng đề xuất PLAN vào đúng cột đã ánh xạ. Mỗi lần chọn giữ lại các đề xuất khác và thu hồi preview/phê duyệt cũ. Các bước cần tham số được thêm ở trạng thái tắt để người dùng cấu hình trước khi bật. Các mục không có bước áp dụng được vẫn hiển thị lý do. Người dùng xem trước và duyệt theo quy trình hiện có.
- Khi fetch/timeout/quota/schema lỗi (offline, `429`, `503`, `504`), phân loại theo [workflow lỗi](error-handling.md) và chuyển liền mạch về cố vấn cục bộ 0-token kèm badge `origin: "local_fallback"`. Đếm một lượt gateway trên dispatch và số phụ gọi ở edge. Retry do người dùng khởi tạo, xem và đồng ý cho đúng payload của lượt mới. Giữ bản nháp; không reset dataset.
- Kiểm `T11`, `T15`, `T16`, `T20` và `NL-01`–`NL-10` qua gateway và đường offline thật.

## Xác nhận gửi ở bước lập kế hoạch và xuất

Sau khi người dùng xác nhận, client gửi DTO đã hiển thị đến POST /api/plan hoặc POST /api/dashboard. DTO dùng bí danh cột và thuộc tính cho phép. Client kiểm phản hồi trước khi ánh xạ đề xuất sang cột hiện hành. Kết quả cục bộ được ghi nguồn local_fallback.

Gateway dùng TrainedModelClient của Study-Agent cho tuyến study-local trên máy Mac có DATAFLOW_STUDY_AGENT_ROOT. Mỗi yêu cầu dùng stdin riêng, không truyền khóa Gemini. Khi bật yêu cầu AI trước xuất, chỉ chấp nhận phản hồi dashboard có proposalId và ít nhất một lượt thử provider, kể cả danh sách biểu đồ rỗng hợp lệ. Kết quả quy tắc local_fallback không cấp quyền này. Đề xuất còn phải qua ánh xạ bí danh và phép tính trên dữ liệu đã kiểm chứng.
