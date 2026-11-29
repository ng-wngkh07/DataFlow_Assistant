# Workflow kiểm chứng độc lập

Nhận snapshot, plan/policy đã duyệt và readback của stage. Trả verified manifest hoặc sai lệch đầu tiên có bước, phạm vi và locator. [Thực thi](execution-and-verification.md) chịu trách nhiệm quản lý stage.

## 1. Bộ kiểm chứng tham chiếu

Giữ logic tham chiếu độc lập với template thực thi. Cùng dùng nghĩa canonical và tham số đã duyệt. Đi từ snapshot theo thứ tự plan, tính ID dòng lẽ ra bị xóa, giá trị/kiểu được phép đổi, đích ghi, schema và thứ tự mong đợi. Dùng stream/projection theo ID nếu có thể. So snapshot chuyển dạng và từng kết quả quan sát ở stage đủ để gắn sai lệch đầu tiên với một bước. Dùng readback trước khi cấp quyền xuất.

| Bất biến | Phép kiểm |
|---|---|
| Danh tính và thứ tự | So tập rid hai chiều, rid trùng, thứ tự, schema và cột mới. |
| Phạm vi ghi | Trên các dòng được giữ, so mọi ô không nằm trong quyền ghi với snapshot gốc. So ô có quyền ghi với giá trị tham chiếu ở bước tương ứng. |
| Biểu diễn | So exact có kiểu và null-safe, gồm missing/blank/null khác nhau, ID text, số decimal và rounding đã duyệt. Hash có thể tìm ứng viên khác biệt, bằng chứng cuối là đối chiếu exact. |
| Row effects | Tính lại bộ lọc true/false/unknown hoặc nhóm trùng trên tập dòng trước bước. Xác định đúng rid bị loại và người sống sót theo policy đã duyệt. |
| Nhóm và tính toán | Tính lại khóa, thành viên hoặc số lượng và aggregate. Kiểm formula theo policy đánh giá bên dưới. |
| Ngân sách | Hết ngân sách verifier là UNVERIFIABLE. Thiếu bằng chứng làm run chưa đủ điều kiện xuất. |

Nếu sai, hủy stage, trả bước và mã bất biến đầu tiên thất bại cùng vị trí theo quyền. Có thể giữ run đã kiểm chứng trước đó của cùng revision. Khi đạt, công bố verified relation, manifest và audit. Báo cáo giữ chẩn đoán chưa giải quyết. Việc thực thi đúng policy đã duyệt và tính đúng nghiệp vụ là hai trạng thái riêng.

## 2. Phép đối chiếu cuối

1. Xây expected rowset, schema và thứ tự từ raw theo plan. Kiểm kết quả từng bước trước khi dọn intermediate. Với phép biến đổi cấp nhóm, đối chiếu lại key canonical, count và giá trị chỉ số từ dòng tham chiếu. Với công thức, dùng [workflow công thức](formula-checking.md).
2. Đọc theo lô đã sắp rid; merge expected và observed để ghi rid mất, phát sinh hoặc trùng, đối chiếu metadata và mọi ô theo equality typed. So cột ngoài quyền ghi tích lũy trực tiếp với raw trên các rid còn lại. Cột được phép ghi vẫn so với expected. Readback thiếu dữ liệu hoặc hết budget là `UNVERIFIABLE`; sai cụ thể là `VERIFY_FAILED`.
3. Khóa verified relation và gắn manifest đúng với relation vừa kiểm. Giữ thứ tự truy vấn bằng ORDER BY rid; thứ tự vật lý không là hợp đồng. Một run lỗi không có runId xuất hợp lệ. Giữ cảnh báo công thức hoặc nghiệp vụ còn lại trong kết quả hợp lệ.

Kiểm chốt bằng T07, T13, T14, T17 và DQ16.
