# Kế hoạch triển khai DataFlow Assistant

Baseline xác minh trên checkout hiện hành là `fdb287c`. Repo đã có đầy đủ mã nguồn ứng dụng (`src/`) và bộ kiểm thử (`tests/unit`, `tests/property`, `tests/e2e/kndataflow.spec.ts`) cùng bộ tài liệu thiết kế và benchmark `data_test_kaggle/`. Kế hoạch dưới đây đóng vai trò lộ trình phân gói P0–P5 và bản nâng cấp sản phẩm M1–M5; trạng thái chạy thực của từng môi trường/ca trình duyệt chỉ rời `NOT_RUN_REAL` khi có bằng chứng đo thực. Dùng [đặc tả](../product/requirements.md), [hợp đồng worker](../contracts/worker-protocol.md) và [hướng dẫn nghiệm thu](../quality/acceptance.md).

## 1. Việc làm trước

1. **Chốt hợp đồng P0 trong buổi khởi động.** Chỉ định người duyệt schema/worker envelope. Chốt version, canonical cell, locator, ID, rowset, operation registry và danh sách mã lỗi. Tạo fixture và expected độc lập gồm bảng có Unicode, số 0 đầu, null, dòng trùng và dòng lệch kiểu. Đây là điểm nối chung để các nhóm mở việc đồng thời.
2. **Kiểm rủi ro trình duyệt ngay trong P0.** Dựng static shell và worker một luồng, đọc CSV nhỏ, truyền DTO và benchmark tối thiểu hủy, khởi tạo offline, mức dùng RAM, IO XLSX có giới hạn. Chốt giới hạn thử nghiệm cùng dependency/version sau khi thấy bằng chứng. Ghi khác biệt hỗ trợ theo đúng target được kiểm.
3. **Tích hợp một đường CSV hoàn chỉnh ở P1.** Nạp → profile → trim/dedup → preview → approve → run → verify → CSV. Bắt buộc có thử sai lệch ngoài phạm vi và kiểm file với reader độc lập. UI dùng workflow 4 chặng ở mức chức năng, đủ thao tác và phát hiện sai state. Các nhánh mở rộng bắt đầu song song theo hợp đồng đã chốt.

## 2. Phân việc có thể chạy song song

Một người hoặc một nhóm giữ quyền ghi từng module. Hợp đồng dùng chung có một người tích hợp. Branch/PR có thể dùng fixture DTO đúng schema trong lúc module thật đang phát triển. Tích hợp thực chỉ khi producer và consumer qua test hợp đồng, sau đó thay fixture bằng đường thật.

| Gói và chủ sở hữu | Có thể bắt đầu | Đầu ra độc lập | Điểm nối để tích hợp |
|---|---|---|---|
| A · Platform/worker | Ngay P0 | Static shell, wasm bootstrap, scheduler, budget và đo tiến độ, test stale/hủy bằng adapter fixture | WorkspaceKey và envelope → mọi gói browser. |
| B · Input adapters | Sau chốt canonical DTO, song song A/C/D/E/F | CSV parser trước, sau đó XLSX và JSON theo cùng snapshot contract, kèm fixture binary/Unicode/locator | SnapshotDescriptor → profiler và engine. |
| C · Profile và rules | Sau chốt canonical DTO, song song A/B/D/E/F | Rule registry, coverage, điểm và tập kỳ vọng từng detector. Outlier và formula evaluation có fixture riêng | ProfileReport, diagnostics/view → planner/UI. Formula semantics → verifier. |
| D · Planner, compiler và stage | Sau chốt plan/policy schema, song song B/C/E/F | Registry, DAG, preview, grant và templates. P1 identity, trim, dedup. P2 thêm variants | Plan/preview + readback theo step → UI và verifier. |
| E · Verifier và writer | Sau chốt canonical/plan, song song B/C/D/F | Verifier tham chiếu tính expected độc lập, inject qua stage fixture; CSV/XLSX và HTML có golden test riêng | Manifest đã publish → writer/UI; engine phải cho đọc đầu ra theo step. |
| F · Workspace, views và recipe | Sau chốt envelope, song song A–E | Shell VI/EN, editor, màn preview/results, IndexedDB, dashboard từ fixtures. Chốt UX prototype ở P3 | DTO và state transitions → tích hợp với worker thật, xử lý lỗi theo code. |
| G · AI Gateway và privacy | Khi khóa DTO gateway, song song P1/P2 sau hợp đồng, tích hợp P4 | Hai endpoint, adapter/rate limit, DTO strict, consent/payload tests và alias fixtures | Proposal → planner. Feature flag bật sau acceptance P4. |
| H · QA/release | Ngay P0, độc lập writer | Oracle, ma trận browser/data, evidence, test lỗi, benchmark và phạm vi phát hành | Thu kết quả và gate từng mốc, không dùng compiler làm expected. |

Nếu nhóm ít người, ghép A+B và C+D, giao E/H cho người kiểm chứng độc lập và F/G cho người phụ trách UI/edge. G có thể hoãn mà không chặn CSV cục bộ. Điểm đồng bộ ban đầu trước khi làm song song là schema ban đầu và ownership. Khi thay hợp đồng, người tích hợp cập nhật producer/consumer trong cùng đợt và duy trì test version tương ứng.

## 3. Mốc tích hợp và điều kiện chuyển

| Mốc | Phụ thuộc | Kết quả demo và cổng |
|---|---|---|
| P0 · Nền tảng | Chốt hợp đồng, A có smoke | App/worker bootstrap trên target, ghim dependency, đếm RAM nếu trình duyệt hỗ trợ, hủy và bỏ phản hồi cũ. T01/T12/T18 ở phần chạy được, phạm vi chưa chạy ghi riêng. |
| P1 · CSV đầu cuối | A+B(CSV)+C(lõi)+D+E(CSV)+F(shell) | Fixture nhỏ đúng oracle, export toàn phần vượt 1.000 dòng, lỗi verifier chặn xuất, local 0 gateway. T01, T02, T04, T05, T07, T09, T12–T14, T18–T19 trong phạm vi P1. |
| P2 · Định dạng và transforms | P1, B(XLSX/JSON), C+ D+E đủ nhánh dữ liệu | Excel nhiều sheet, JSON lexeme, currency/date/formula, full XLSX. T03, T06, T07, T14, T17, T22–T23 trong phạm vi P2 và DQ liên quan. |
| P3 · UX, nghiệp vụ và output | P1, kết nối dần P2 theo định dạng phụ thuộc | Chốt bố cục, VI/EN, recipe, dashboard, ngoại lệ local và HTML offline. T05, T08–T10, T13–T16, T21–T23 phù hợp. |
| P4 · AI tùy chọn | G hoàn thành và local planner ổn định | PLAN, sample/alias, delta/outlier SUGGEST, consent rõ, payload/attempt logs, fallback. T11, T15, T16 và T20 qua target live; giữ T01 với gateway tắt. |
| P5 · Capacity và phát hành | Các gate thuộc phạm vi phát hành | Chạy đủ T/DQ và fault tương ứng, chốt ngưỡng với dữ liệu thực nghiệm, ghim version asset/edge và tài liệu rollback. Công bố định dạng, browser, giới hạn và phần chưa hỗ trợ. |

## 4. Đo và tối ưu theo thứ tự

- Ghi browser/version, OS, CPU/RAM, chế độ thường/riêng tư, build, WASM variant, fixture hash/seed, network và trạng thái cache. Tăng riêng số dòng, độ rộng cột, kích thước ô, số nhóm, missing/duplicate, ZIP expansion và JSON depth. Lưới đo thăm dò gồm `1k, 10k, 50k, 100k, 200k` dòng ở `canonical_memory` / đối chứng và mở rộng qua chế độ columnar DuckDB-WASM lên tới trần sản phẩm `2.000.000` dòng / `200` cột / `20.000.000` ô logic / `200 MiB` CSV (đối chiếu qua bộ `data_test_kaggle` `T-K01`–`T-K08` và 10 vòng benchmark theo rubric 100 điểm + `Gate 0`), đánh dấu `RESOURCE_LIMIT` (`IMP04`) khi vượt trần.
- Đo bootstrap, parse, profile, preview đầu/lặp, run, verify, export, thời gian UI và hủy. Ghi p50/p95, tỷ lệ lỗi và lượng nhớ quan sát được. Dùng mục tiêu đề xuất 30–60 giây cho luồng tương tác chịu tải và 50 ms cho phép dựng template HTML riêng. Cả hai cần đo ở fixture ghi rõ để chốt mục tiêu phát hành. Tách thời gian cold/warm. Nếu trình duyệt không cung cấp số nhớ, ghi phương pháp/thông tin thay thế có sẵn và giới hạn.
- Ưu tiên loại bản sao lớn, chiếu đúng cột và phóng thích stage trước. Tối ưu sort/group/quantile, readback và writer ở điểm có số đo. Bật checkpoint hoặc index ảnh hưởng sau khi test tương đương exact và đo mức RAM thêm. Ngưỡng công bố dựa trên dữ liệu đo và khoảng dự phòng.
- Với gateway, đo số lượt gọi và cố gắng provider, deadline, tỷ lệ proposal qua validation và lượng token; tính chi phí bằng số liệu sử dụng cộng bảng giá version đã kiểm. Phát hành cấu hình provider ở P4/P5. Tính năng cục bộ phải được nghiệm thu khi gateway tắt.

Mỗi mốc bàn giao build/ref, fixture, oracle, kết quả PASS/FAIL/NOT_RUN_REAL theo môi trường và sơ đồ điểm nối. Mốc cuối lưu cả cấu hình tài nguyên, giới hạn hỗ trợ, lỗi còn biết và bước rollback static build/gateway có schema tương thích.

## 5. Đóng gói nộp bài Kiroween (hậu P5, tùy chọn theo thể lệ)

Tham chiếu [luật Kiroween trên Devpost](https://kiroween.devpost.com/rules). Phần này thực hiện sau khi hoàn thiện sản phẩm, không chặn tiến độ P0–P5:

- Bổ sung và commit thư mục `.kiro/` (specs, steering, hooks/agents) vào repository công khai; đảm bảo `.gitignore` không chặn `.kiro/`.
- Chuẩn bị Live URL chạy thực, bài mô tả (write-up) quy trình phát triển và video demo (~3 phút).
