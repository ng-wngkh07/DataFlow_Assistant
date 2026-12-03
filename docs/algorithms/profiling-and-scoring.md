# Workflow hồ sơ và điểm sức khỏe

Tham chiếu [đặc tả](../product/requirements.md), DF-R03 và DF-R12. Nhận snapshot, policy và phạm vi. Trả profile, bằng chứng theo scope, điểm tham khảo và nhóm chẩn đoán từ [registry](../product/diagnostic-catalog.md).

## 1. Registry và chọn quy tắc

| Trường quy tắc | Yêu cầu |
|---|---|
| Danh tính | family ID, reason code, version, mức độ, hành động và định dạng áp dụng. |
| Phạm vi | Tệp, bảng, cột, dòng, ô, nhóm khóa hoặc quan hệ nhiều cột. |
| Điều kiện | Cần kiểu, role, bộ ID cột, mẫu số, ngày tham chiếu, locale hoặc đơn vị. Kết quả là áp dụng được, cần quyết định hoặc không áp dụng. |
| Phụ thuộc | Cột và phiên bản, tập dòng, key, công thức, ngưỡng hoặc policy được đọc. |
| Phép kiểm | Kiểu scan, điều kiện đủ để đánh giá, kiểm đạt/sai, mẫu số và tập vị trí. |
| Hành động | Chặn nhập, hỏi, gợi ý thao tác allowlist hoặc cảnh báo. Mỗi gợi ý vào plan draft. |

1. Lập hồ sơ theo kiểu nguồn, khả năng parse, vai trò và policy đã xác nhận. Dữ liệu mẫu chỉ dùng gợi ý. Bảng tổng quát hoạt động khi vai trò nghiệp vụ chưa rõ.
2. Tìm quy tắc qua chỉ mục định dạng, phạm vi, kiểu và role. Áp quy tắc chung lên các cột đủ điều kiện. Quy tắc nhiều cột dùng binding xác định từ người dùng, recipe hoặc biểu thức. Trả lựa chọn nếu các binding dẫn đến hiệu ứng khác.
3. Gộp các phép kiểm cùng relation, tập dòng, policy, parser và projection. Tính presence, trạng thái kiểu và biến thể định dạng theo batch. Tái dùng kết quả parse cùng locale, policy và phiên bản đầu vào.
4. Lên lượt riêng cho nhóm chính xác, công thức, phân vị hoặc kiểm chéo có tập riêng. Đọc projection cần thiết. Hash tạo ứng viên trùng và kết luận dựa trên tuple canonical.
5. Tạo record chẩn đoán theo rule version, binding, revision và phạm vi. Tổng và chi tiết dùng các view riêng. Hết ngân sách hiển thị vẫn có tổng thật. Hết ngân sách tính đánh dấu phần chưa kiểm.

```text
profile(relation, policy):
    facts = infer_schema_and_roles(relation, policy, bounded_sample)
    candidates = match_rules(facts.format, facts.columns, policy)
    instances = resolve_bindings(candidates, facts, policy)
    runnable, needs_input, not_applicable = classify(instances)
    scans = batch_compatible_reads(runnable, relation, policy)
    for scan in scans:
        evaluate_and_record(scan, cancellation_token)
    return coverage, issue_counts, paged_locations, needs_input, not_applicable
```

## 2. Kiểu, khóa, công thức và phạm vi

- **Ngày.** Đếm ISO hợp lệ, DMY-only, MDY-only, mơ hồ, lịch sai và unsupported trên toàn cột trước chuyển kiểu. Cả hai nhóm exclusive xuất hiện nghĩa là lẫn quy ước. Giá trị ambiguous cho kết quả khác cần chọn locale. Giữ hệ serial 1900/1904 và đánh dấu serial 60 trong hệ 1900. Nếu rút timestamp về ngày cần chính sách riêng.
- **Số và tiền.** Xác nhận locale và đơn vị, nhóm chữ số, dấu, precision/scale, overflow và cách làm tròn. Phân tách đồng tiền/đơn vị trước aggregate. Text là kiểu mặc định của ID.
- **Khóa.** So tuple canonical. Key-mode chỉ đo trên khóa đầy đủ và báo bao phủ. Trùng toàn dòng dùng equality có kiểu. Giữ locator và ordinal.
- **Công thức.** AST có giới hạn, kiểm vòng và tham chiếu cùng sheet. Báo cache thiếu, cache lỗi, unsupported, lệch hoặc stale. Tách trạng thái cache và trạng thái đánh giá để không đếm hai lần nguyên nhân khi chấm nhất quán.
- **Bao phủ.** Mỗi bộ đếm có đơn vị. Ứng viên chia thành đã kiểm, loại theo policy và chưa kiểm. Đã kiểm chia đạt và vi phạm. Hình thức hiển thị luôn ghi phạm vi mẫu hoặc toàn bộ.

## 3. Điểm sức khỏe và ngoại lệ

| Thành phần | Trọng số | Tỷ lệ thành phần |
|---|---:|---|
| Đầy đủ | 0,30 | Số ô có giá trị trên ô đủ điều kiện. |
| Duy nhất | 0,25 | Số tuple khác nhau trên số dòng có thể so sánh. |
| Hợp lệ | 0,30 | Số ô hợp lệ trên ô không thiếu đã kiểm theo kiểu. |
| Nhất quán | 0,15 | Số lần kiểm qua trên các lần đủ điều kiện đã đánh giá. |

Điểm là 100 nhân tổng tích trọng số và tỷ lệ, chia tổng trọng số các thành phần áp dụng. Mẫu số bằng 0 cho unavailable. Trước/sau dùng cùng policy và cùng các dòng giữ lại. Hiện điểm toàn bộ dữ liệu gốc, điểm cùng phạm vi và tỷ lệ loại dòng. Thành phần thiếu mẫu số ở một phía không có delta. Delta tổng chỉ dùng các thành phần có mẫu số ở cả hai phía, tái chuẩn hóa trọng số và công bố chúng. Tập rỗng không có điểm.

Tính min, max, median, P95, P99, Q1, Q3 và IQR trên giá trị finite cùng đơn vị. Phân vị p có h = (n − 1) × p trên dãy sắp tăng. Nội suy tuyến tính giữa vị trí floor và ceil theo phần lẻ của h. Ngưỡng so sánh dùng precision đã chốt và làm tròn khi hiển thị. Tukey cần ít nhất 20 giá trị và IQR dương. Giữ giá trị nằm trong hai biên bao gồm biên. P99 giữ giá trị nhỏ hơn hoặc bằng ngưỡng trên. Tập suy biến hiện giữ nguyên hoặc nhập ngưỡng riêng. Chỉ tạo filter draft khi được chọn. Báo missing, sai kiểu và khác đơn vị theo nhóm và xử lý bằng policy unknown.

## Tổ chức phép đọc

- Với dữ liệu đã nạp, quét những cột có rule active theo batch. Một lượt đọc gộp presence, kiểu và format tương thích. Grouping, order statistics và đồ thị công thức có chi phí riêng. Exact sort cho phân vị/nhóm khi cần; cấp estimate chỉ để hiển thị và gắn nhãn, không áp xuống filter hay điểm exact.
- Mỗi rule run xuất checked, failed, passed, excluded và unchecked. Rule cần chọn binding hiện trong required decisions. Hết trần detail chỉ hạn chế trang. Thiếu compute budget đánh dấu phạm vi chưa kiểm, không coi là đạt. Mẫu số độc lập của từng thành phần lấy từ phạm vi checked.
- Mỗi điểm dùng một policy digest. Nếu điểm gốc và điểm sau được tạo trên tập dòng khác nhau, ghi cả điểm gốc toàn bảng, điểm gốc trên rid còn lại, điểm sau trên cùng rid và tỷ lệ loại. Kiểm T04 và DQ15.

Trong Hồ sơ cột, có thể bật hoặc bỏ yêu cầu bắt buộc và chọn hoặc xóa kiểu đích riêng từng cột. Thay đổi cập nhật `requiredColumns` và `columnTargetTypes`, thu hồi bản duyệt cũ và chạy lại PROFILE. SCH05 liệt kê các dòng thiếu ở cột bắt buộc. SCH06 chỉ liệt kê giá trị có mặt nhưng sai kiểu đích. TXT05 giữ mã định danh ở dạng văn bản và đưa các dòng có số 0 đầu vào bộ lọc dòng nguồn.
