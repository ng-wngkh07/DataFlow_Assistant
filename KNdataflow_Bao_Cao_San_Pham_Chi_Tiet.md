# BÁO CÁO HOÀN THIỆN SẢN PHẨM & KIẾN TRÚC THỰC TẾ: **KNdataflow**

> **Vai trò tài liệu:** Báo cáo này ghi lại định hướng sản phẩm ngày 29/11/2026, gồm phương án và các ước tính tại thời điểm lập. Yêu cầu triển khai nằm trong [đặc tả kỹ thuật](docs/product/requirements.md). Trạng thái dự án nằm trong [README](README.md).

> **Cơ sở lập báo cáo:** Tổng hợp từ hai tài liệu nguồn bên ngoài repository, `KNdataflow_Y_Tuong_San_Pham_NonTech.md` và `KNdataflow_Bao_Cao_Tom_Tat_De_Tai.md`, và các chốt định hướng mới: **(1) Tiếp nhận đa dạng bảng tính**, **(2) Trọng số sức khỏe ở mức tham khảo**, **(3) Triển khai Live URL dùng qua Internet nhưng dữ liệu xử lý 100% tại máy người dùng**. Các ngưỡng hiệu năng chưa đo trên bộ file mẫu thực tế được đánh dấu rõ là **`[Mục tiêu đề xuất — cần benchmark]`**.

> **🔥 ĐIỂM NHẤN CẬP NHẬT MỚI (UPDATES — 29/11/2026):**
> 1. **Tải về 100% dữ liệu sạch (Full Export):** Tách biệt luồng xem trước trên màn hình (giới hạn `1,000` dòng để UI mượt) với luồng **Export `.xlsx`/`.csv`** (truy vấn xuất đủ **100% số dòng sạch** từ DuckDB-WASM).
> 2. **Gửi Giá trị Mẫu Đủ Bao Phủ (Adaptive Coverage) + Bảng Ánh Xạ Cục Bộ:** Khắc phục tình trạng *narrow-treating* khi giới hạn quá ít (chỉ 5 giá trị). Với các cột danh mục **không chứa PII** (loại trừ tên, SĐT, email, địa chỉ, mã định danh), cho phép gửi **đủ số lượng giá trị đại diện đạt ngưỡng bao phủ ~95% tần suất hoặc tối đa 25–30 giá trị phân biệt/cột**, kết hợp **Bảng Ánh Xạ Ngữ Nghĩa Cục Bộ** tại máy để không bỏ sót biến thể hiếm.
> 3. **Chốt bộ 9 Allowlist Operations & Tư vấn Ngoại lai 2 tầng:** Khóa 9 thao tác chuẩn hóa cho Compiler/Zod/PBT và bổ sung cơ chế thảo luận ngưỡng lọc ngoại lai (tại máy `0` token + hỏi model theo ngữ cảnh kinh doanh).
> 4. **`[Cần Quang Khải thảo luận & chốt UX]` — Bố cục Giao diện:** Đánh dấu mở để **Quang Khải** thảo luận & chốt giữa *Cuộn dọc theo bước* vs *App Workspace 4 chặng + Split-Pane 3 cột* (chi tiết tại Mục 3.2).

---

## 1. Định vị sản phẩm & Nhóm người dùng mục tiêu

- **Tên sản phẩm:** **KNdataflow** *(Costume Contest Edition: Data Exorcist / Daylight Office Mode)*
- **Định vị:** Ứng dụng web **Live URL (Online-first)** nhưng **Client-side Data Processing** — trợ lý làm sạch, kiểm chứng và trực quan hóa dữ liệu dành cho người không chuyên lập trình (Marketing, Sales, Vận hành, Tài chính/Kế toán phổ thông, Chủ shop/SME, Sinh viên).
- **4 Cam kết cốt lõi:**
  1. **Mở link là dùng (Zero Install):** Không GitHub, không Python, không dòng lệnh, không cần tải file `.bat`/`.sh`.
  2. **Dữ liệu gốc ở lại 100% tại máy người dùng:** Toàn bộ file Excel/CSV/JSON chỉ nằm trong bộ nhớ trình duyệt; **0 dòng dữ liệu thô** được gửi lên server.
  3. **Chấp nhận đa dạng bảng tính:** Không khóa cứng vào mỗi file bán hàng; thích ứng linh hoạt với mọi dữ liệu dạng bảng hợp lệ.
  4. **AI gợi ý minh bạch — Con người kiểm duyệt:** Mọi bước xử lý đều kiểm tra được trước khi chạy, bảo toàn file gốc và tự động đối chiếu để không sửa nhầm cột ngoài yêu cầu.

---

## 2. Mô hình Triển khai: Live URL Online-First & Ranh giới Bảo mật Mạng

Vì ứng dụng đi theo hướng **sử dụng qua Internet + deploy Live URL + xử lý dữ liệu trên máy người dùng**, cần phân tách rạch ròi giữa **phần chạy trên Internet** và **phần chạy cục bộ trên trình duyệt**:

| Thành phần | Chạy ở đâu? | Dữ liệu đi qua mạng? | Vai trò |
| :--- | :--- | :--- | :--- |
| **Static Web App (HTML/JS/CSS/WASM)** | Host trên Vercel / Cloudflare Pages (Live URL), tải về chạy trên trình duyệt | Chỉ tải mã nguồn giao diện & DuckDB-WASM về máy người dùng | Cung cấp giao diện, không lưu dữ liệu người dùng |
| **File Ingestion, Profiling, Cleaning, Verify, Export** | **100% trên máy người dùng** (Browser Web Worker + DuckDB-WASM) | **KHÔNG (0 byte dữ liệu thô gửi đi)** | Đọc file, chấm điểm sức khỏe, chạy kế hoạch làm sạch, đối chiếu ngược file gốc, xuất Excel/CSV/HTML |
| **AI Gateway (`/api/plan`)** | Serverless Edge Function trên Internet (gọi Gemini / Groq) | **Chỉ gửi metadata cột + kiểu dữ liệu + thống kê ẩn danh + câu lệnh người dùng** | Chuyển yêu cầu tiếng Việt/Anh thành kế hoạch JSON chuẩn Allowlist kèm giải thích |
| **Dự phòng khi AI Gateway lỗi/hết quota** | Chạy tại trình duyệt (Local Cache + Rule-based Planner) | Không | Đảm bảo người dùng vẫn hoàn tất quy trình nếu API cloud chạm giới hạn tạm thời |

---

## 3. Kiến trúc Kỹ thuật Thực tế Chi tiết (Client-Heavy + Thin AI Gateway)

### 3.1. Sơ đồ kiến trúc & Luồng chạy tổng thể

> **Chiều chạy tổng quát:** Sơ đồ đi **từ trên xuống dưới theo thứ tự `Bước 1 → Bước 8`**. Mọi bước xử lý dữ liệu thô (`raw_table`, `working_table`) đều chạy **cục bộ trên máy người dùng**; chỉ `Bước 4` đi qua Internet với **metadata ẩn danh (0 dòng dữ liệu thô)**.

```mermaid
flowchart TD
    B1["[Bước 1 | Máy người dùng - Giao diện] Mở Live URL & nạp file (.xlsx / .csv / .json)"]
    B1 -->|"Chiều xuôi: Đưa file vào bộ nhớ tạm"| B2["[Bước 2 | Máy người dùng - Web Worker] Input Gate 4 lớp (Định dạng, Rỗng, Ngữ cảnh bảng)"]

    B2 -->|"Nhánh dừng: Rỗng / Sai định dạng / Không phải bảng"| R1["Từ chối tức thì & Giải thích lý do"]
    B2 -->|"Hợp lệ: Cho phép xử lý"| B3["[Bước 3 | Máy người dùng - Web Worker] Khóa raw_table (Read-Only) & Quét cột chấm Điểm Sức Khỏe"]

    B3 -->|"Đi ra Internet: Chỉ gửi Metadata + Prompt VI/EN (0 dòng thô)"| B4["[Bước 4 | Internet - Edge AI Gateway] Gemini / Groq sinh kế hoạch JSON Allowlist"]
    B4 -.->|"Nhánh dự phòng nếu API lỗi / Hết quota"| FB["[Tại máy] Local Cache & Rule-based Fallback"]

    B4 -->|"Trả kế hoạch về trình duyệt"| B5["[Bước 5 | Máy người dùng - Giao diện] Người dùng xem, sửa trên React Flow & Duyệt"]
    FB -.->|"Cung cấp kế hoạch dự phòng"| B5

    B5 <-->|"Lưu / Tải lại quy trình mẫu"| IDB[("IndexedDB trên máy người dùng")]
    B5 -->|"Bấm Xác nhận chạy"| B6["[Bước 6 | Máy người dùng - Web Worker] Allowlist SQL Compiler chạy trên bản sao working_table"]
    B6 -->|"Chuyển sang kiểm chứng"| B7["[Bước 7 | Máy người dùng - Web Worker] Double-Check: Đối chiếu working_table với raw_table & Công thức"]
    B7 -->|"Pass 100% cột ngoài phạm vi"| B8["[Bước 8 | Máy người dùng - Giao diện] Dashboard 6 nhóm biểu đồ & Xuất .xlsx / .csv + .html"]
```

**Chú thích chiều chạy & ký hiệu:**
- **Mũi tên nét liền (`──▶`):** Luồng xử lý chính từ trên xuống dưới (`Bước 1 → Bước 8`).
- **Mũi tên nét đứt (`- - ▶`):** Nhánh dự phòng khi mất mạng/chạm quota API (`Bước 4 → Fallback → Bước 5`).
- **Mũi tên hai chiều nét đứt (`◀- -▶`):** Đọc/ghi quy trình mẫu (*Workflow Recipe*) trong `IndexedDB` tại máy người dùng để tái sử dụng kỳ sau.
- **Nhánh rẽ ngang ở `Bước 2`:** Điểm chặn bảo vệ — file rỗng hoặc không phải bảng hợp lệ dừng ngay tại máy mà chưa chạm tới AI Gateway.

### 3.2. Chi tiết 4 Tầng Hệ thống

#### Tầng 1: Presentation & Interactive UX (Main Thread)
- **Framework:** React 19 + TypeScript + Tailwind CSS.
- **`[Cần Quang Khải thảo luận & chốt UX]` — Bố cục tổng thể ứng dụng:**
  - *Phương án A (Cuộn dọc truyền thống):* Dễ theo dõi tuần tự từ trên xuống, nhưng phải cuộn nhiều giữa phần lỗi, AI, sơ đồ và biểu đồ.
  - *Phương án B (App Workspace 4 chặng + Split-Pane 3 cột):* Thanh chuyển 4 chặng (`1. Nạp & Khám` → `2. AI & Sơ đồ` → `3. Đối chiếu & Biểu đồ` → `4. Tải báo cáo`); riêng chặng 2 chia 3 khung (Trái: AI & Gợi ý | Giữa: React Flow | Phải: Chỉnh tham số & Preview) giúp thao tác gọn trong 1 màn hình, nâng tầm cảm giác sản phẩm Costume Contest.
- **Song ngữ Anh – Việt (`i18n`):** Chuyển đổi 1-click toàn bộ giao diện, mô tả lỗi, tooltip giải thích và bộ câu gợi ý mẫu.
- **Dual-Theme (costume & thực dụng):** *Haunting Mode (Data Exorcist)* hỗ trợ nhận diện lỗi trực quan bằng ẩn dụ và *Daylight Office Mode* cho môi trường văn phòng.
- **Khung nhập yêu cầu chống nhiễu:** Hỗ trợ gõ tự nhiên cả tiếng Việt lẫn tiếng Anh, kết hợp **Intent Chips** (bấm chọn nhanh tác vụ phổ biến như xóa trùng, chuẩn hóa ngày, tính tổng theo nhóm, tìm top) để người dùng không phải viết câu dài dễ mơ hồ.
- **Visual Plan Editor (React Flow):** Hiển thị chuỗi bước xử lý dưới dạng sơ đồ kéo-thả; cho phép bật/tắt bước, đổi tham số hoặc xem trước kết quả từng bước trước khi bấm chạy.
- **Interactive Dashboard:** 6 nhóm biểu đồ (chi tiết tại Mục 7) kèm bộ lọc nhanh theo danh mục/thời gian.

#### Tầng 2: Client Compute Worker (Web Worker — Cô lập khỏi UI)
Toàn bộ tác vụ nặng chạy trong **Web Worker riêng** để giao diện không bị đứng khi xử lý file lớn:
1. **Input Gate 4 lớp:** Kiểm tra magic bytes, phát hiện file rỗng, nhận diện schema đa dạng bảng tính (chi tiết tại Mục 4).
2. **DuckDB-WASM Dual-Table Storage (In-Memory mặc định):**
   - `raw_table`: Đọc vào một lần và khóa **Read-Only** suốt phiên (chạy mượt cả chế độ Ẩn danh/Safari).
   - `working_table`: Bản sao thực thi các bước biến đổi.
3. **Single-Pass Columnar Profiler:** Trong 1 lượt quét theo cột, tính đồng thời tỷ lệ Null, Duplicate (dùng Row Hash / `GROUP BY` độ phức tạp $O(N)$), định dạng sai (Regex), và phân vị $Q_1, Q_3$ (phát hiện ngoại lệ bằng IQR / MAD).
4. **Formula Re-evaluator (Kiểm chứng công thức Excel):** Đọc công thức/giá trị trong `.xlsx` (qua SheetJS), tự động tính lại các cột dẫn xuất phổ biến (như `số lượng × đơn giá`, tổng theo nhóm) bằng biểu thức SQL xác định để phát hiện ô lỗi (`#VALUE!`, `#REF!`) hoặc giá trị bị sửa tay lệch công thức.
5. **Gửi Mẫu Đủ Bao Phủ (Adaptive Coverage) & Bảng Ánh Xạ Ngữ Nghĩa Cục Bộ (`UPDATED`):**
   - **Với cột danh mục không chứa PII** (như `status`, `region`, `category`, `channel`; tự động loại trừ cột tên, SĐT, email, địa chỉ, ID và văn bản dài): Thay vì khóa cứng 5 giá trị gây *narrow-treating*, hệ thống lấy **đủ các giá trị phân biệt theo thứ tự tần suất giảm dần cho tới khi đạt ~95% độ bao phủ dữ liệu của cột (tối đa 25–30 giá trị/cột)** để AI nắm trọn ngữ cảnh phân loại.
   - **Bảng Ánh Xạ Ngữ Nghĩa Cục Bộ:** Kết hợp thêm từ điển đồng nghĩa song ngữ tại máy (`"Cancelled"`, `"Canceled"`, `"Đã hủy"`, `"VOID"`, v.v.) như lớp bảo vệ thứ hai để khớp cả những biến thể hiếm nằm ngoài ngưỡng 95%.
6. **Allowlist SQL Compiler (Đã chốt bộ 9 Operations chuẩn hóa):**
   - Không cho phép AI sinh SQL tự do. Compiler chỉ nhận danh sách bước thuộc **9 Allowlist Operations** đã được Zod kiểm tra chặt chẽ: (1) `load_data`, (2) `remove_duplicates`, (3) `handle_missing`, (4) `fix_data_type`, (5) `trim_and_case`, (6) `filter_rows`, (7) `create_calculated_column`, (8) `extract_code_pattern`, (9) `group_and_aggregate`.
7. **Invariant Diff Verifier (Double-Check) & Full Exporter (`UPDATED`):**
   - Đối chiếu `working_table` với `raw_table` trước khi mở khóa nút tải về.
   - **Tách luồng Preview vs Full Export:** Màn hình UI chỉ hiển thị tối đa `1,000` dòng để giữ mượt, nhưng khi xuất `.xlsx` / `.csv` (UTF-8 BOM) hệ thống truy vấn xuất **100% toàn bộ dòng sạch** từ `working_table`; đồng thời sinh file `.html` độc lập bằng **Template + JSON Injection** trong `< 50ms`.

#### Tầng 3: Local Persistence (IndexedDB)
- Lưu lại cấu hình các bước xử lý (**Workflow Recipe**) dưới dạng JSON trên máy người dùng để tháng sau có file mới cùng cấu trúc chỉ cần nạp vào chạy lại trong vài giây.
- Lưu cache ngắn hạn cho các kế hoạch đã lập theo chữ ký `{schema_hash, prompt, language}` để giảm thời gian chờ và tiết kiệm quota AI.

#### Tầng 4: Thin AI Gateway (Serverless Edge trên Internet)
- **Endpoint `/api/plan`:** Nhận payload siêu nhẹ gồm `{ columns: [{ name, inferred_type, null_rate, sample_patterns, categorical_values_non_pii? }], user_prompt, ui_language }` — **tuyệt đối không gửi dữ liệu thô từng dòng hay PII** (tên khách, SĐT, email, địa chỉ, số tiền giao dịch cụ thể).
- **Định tuyến mô hình & An toàn:** Gọi mô hình LLM chính (ví dụ Gemini) với `Structured Output / JSON Schema`, tự động fallback sang mô hình dự phòng (Groq) hoặc bộ quy tắc cục bộ khi timeout/hết quota. Áp dụng rate-limit theo IP/session để giữ ổn định hệ thống khi có nhiều người dùng truy cập Live URL cùng lúc.

---

## 4. Quy trình Tiếp nhận Đa dạng Bảng tính (4-Layer Input Gate)

### Lớp 1: Bộ lọc & Kiểm tra Định dạng Thực tế
- **UI Filter:** Chỉ cho phép chọn `.xlsx`, `.csv`, `.json` (`accept=".csv,.xlsx,.json"`).
- **Logic Validation:** Kiểm tra phần mở rộng kết hợp **magic bytes / khả năng parse thực tế** (ví dụ `.xlsx` phải đúng chữ ký ZIP `PK\x03\x04` và cấu trúc workbook; `.csv` tự dò dấu phân cách `,`, `;`, `\t` và encoding UTF-8; `.json` phải có thể trải phẳng thành cấu trúc bảng). Nếu là `.xls` (Excel cũ), hướng dẫn người dùng lưu lại dưới dạng `.xlsx`.

### Lớp 2: Kiểm tra File rỗng (Reject Immediately)
Từ chối ngay và chỉ rõ nguyên nhân nếu:
1. File `0 byte`.
2. Có dòng tiêu đề nhưng `0` dòng dữ liệu.
3. Toàn bộ ô trống hoặc chỉ chứa khoảng trắng.
*(Với Excel nhiều sheet: tự động kiểm tra tất cả sheet; nếu sheet đầu rỗng nhưng sheet khác có dữ liệu, cho phép người dùng chọn đúng sheet có dữ liệu).*

### Lớp 3: Phân loại Ngữ cảnh Bảng & Đối chiếu Tiêu đề – Dữ liệu dòng dưới
Vì sản phẩm **tiếp nhận đa dạng bảng tính**, bước này dùng để **hiểu ngữ cảnh bảng nhằm gợi ý quy tắc & biểu đồ phù hợp**, không dùng để từ chối file ngoài ngành bán hàng:
- **Cơ chế quét nhanh (< 10ms tại máy):** Dùng **Rule + Regex nhận diện kiểu giá trị các dòng dưới + Từ điển đồng nghĩa song ngữ Việt–Anh** (không cần train mô hình ML riêng).
- **Bảng nhóm ngữ cảnh gợi ý (không giới hạn cứng):**
  - *Bán hàng / Đơn hàng:* có mã đơn, ngày giao dịch, số lượng / đơn giá / doanh thu.
  - *Khách hàng / CRM:* có tên, SĐT / email, ngày sinh, khu vực / phân khúc.
  - *Marketing / Chiến dịch:* có tên chiến dịch / kênh, chi phí, lượt hiển thị / click / chuyển đổi.
  - *Tài chính / Chi phí / Kho vận:* có ngày hạch toán, hạng mục, thu/chi hoặc tồn kho.
  - *Bảng dữ liệu tổng quát (Generic Tabular):* Mọi bảng hợp lệ khác không rơi vào các nhóm trên vẫn được làm sạch, chấm điểm và phân tích bình thường.

**Quy tắc xử lý mâu thuẫn Tiêu đề vs Dữ liệu:**

| Tiêu đề cột | Dữ liệu các dòng dưới | Hành động |
| :--- | :--- | :--- |
| Rõ ràng | Dữ liệu bảng hợp lệ (bất kỳ nhóm nào) | Xử lý bình thường, tự bật gợi ý cho nhóm bảng đó |
| Sai / mơ hồ (`Col1`, `Field_2`, đặt nhầm nhãn) | Dữ liệu các dòng dưới vẫn tạo thành bảng hợp lệ | **Vẫn xử lý bình thường**, cảnh báo và **đề xuất đổi tên tiêu đề chuẩn** ở bước xem trước / sau khi trả output |
| Đúng hoặc sai tiêu đề | **Không phải bảng dữ liệu hợp lệ** (text tự do không phân cột, JSON lồng nhau không phẳng được, dữ liệu hỏng không parse được) | **Dừng ngay và từ chối xử lý**, báo rõ lỗi cấu trúc |

---

## 5. Điểm Sức Khỏe Dữ Liệu (0–100%) — Khung Tham Khảo & Minh Bạch

### 5.1. Ý nghĩa & Giới hạn của điểm %
- Điểm sức khỏe đo **độ sạch và toàn vẹn kỹ thuật** của bảng tính, **không phải** độ chính xác của AI và không thể phát hiện lỗi nhập sai giá trị hợp lệ về mặt kiểu (ví dụ gõ nhầm `100` thành `1.000`).
- Không ép điểm lên `100%` bằng cách tự ý xóa ngoại lệ hoặc điền bừa ô trống; giữ điểm `85–95%` kèm cảnh báo minh bạch cho người dùng tự duyệt đáng tin cậy hơn.

### 5.2. Bộ trọng số tham khảo (Có thể tùy chỉnh theo loại bảng)
> **Ghi chú:** Đây là **phương án trọng số tham khảo khởi điểm**, không phải hằng số cứng. Nếu bảng không có cột khóa định danh để đo trùng mã (hoặc không có cột số để đo ngoại lệ), hệ thống tự động tái phân bổ trọng số sang các tiêu chí còn lại và ghi chú rõ trên giao diện.

$$\text{Health Score (Tham khảo)} = w_1 \cdot S_{\text{Completeness}} + w_2 \cdot S_{\text{Uniqueness}} + w_3 \cdot S_{\text{Validity}} + w_4 \cdot S_{\text{Consistency}}$$

- **Độ đầy đủ ($S_{\text{Completeness}}$, tham khảo `30%`):** Tỷ lệ ô có dữ liệu thật (trừ Null, rỗng, `"N/A"`, `"null"`).
- **Độ duy nhất ($S_{\text{Uniqueness}}$, tham khảo `25%`):** Tỷ lệ dòng không trùng lặp hoàn toàn (hoặc trùng khóa chính nếu người dùng chỉ định cột ID).
- **Độ hợp lệ kiểu & định dạng ($S_{\text{Validity}}$, tham khảo `30%`):** Tỷ lệ ô khớp kiểu dữ liệu chủ đạo của cột (không lẫn chữ vào cột tiền/số, không lẫn chuẩn ngày).
- **Độ nhất quán & Ngoại lệ ($S_{\text{Consistency}}$, tham khảo `15%`):** Phản ánh tỷ lệ ngoại lệ bất thường (IQR/MAD), sai logic cơ bản (ngày sinh tương lai, số lượng âm vô lý) hoặc sai lệch công thức Excel.

### 5.3. Cơ chế tạo niềm tin
- **Tính toán xác định bằng SQL trên DuckDB-WASM** (LLM không can thiệp chấm điểm).
- Hiển thị phân rã 4 thành phần + **bấm vào từng tiêu chí để lọc đúng danh sách dòng/ô bị trừ điểm** + so sánh **Before → After**.

---

## 6. Quy tắc Chuẩn hóa Dữ liệu Chuyên sâu

1. **Ngày tháng & Ngày sinh:**
   - Quét **toàn bộ cột** để phát hiện chuẩn nguồn (`DD/MM/YYYY` hay `MM/DD/YYYY`) dựa trên các giá trị có thành phần `> 12`.
   - Nếu toàn cột mơ hồ (`01–12`), **hiển thị hộp thoại hỏi người dùng xác nhận định dạng nguồn** trước khi chuẩn hóa về `YYYY-MM-DD`.
   - Với ngày sinh: kiểm tra logic biên (không vượt ngày hiện tại, tuổi trong khoảng `0–120` để cảnh báo).
2. **Họ và tên:** Chuẩn hóa khoảng trắng (`trim`, gộp space thừa), chuẩn hóa Unicode tiếng Việt (NFC), Title Case; không tự tách cột Họ/Tên nếu không được yêu cầu.
3. **Mã đơn hàng / Mã định danh:**
   - Mặc định **giữ nguyên kiểu chuỗi (String)** để không mất số `0` ở đầu, loại khoảng trắng thừa, kiểm tra rỗng/trùng.
   - **Không áp quy ước cố định ý nghĩa ký tự** cho mọi hệ thống; cung cấp thao tác tùy chọn **"Tách thông tin từ mã theo mẫu"** để người dùng tự định nghĩa (hoặc chọn mẫu gợi ý) khi cần tách mã chi nhánh/năm/loại đơn.
4. **Tư vấn & Thảo luận ngưỡng xử lý Ngoại lai (2 Tầng):**
   - **Tầng 1 (`0` token, tại máy):** DuckDB-WASM tính sẵn phân phối (`Min`, `Median`, `P95`, `P99`, `IQR`, `Max`) và hiển thị 3 lựa chọn (Giữ nguyên / Lọc theo IQR hoặc P99 / Thanh trượt tự chọn ngưỡng) kèm số dòng bị ảnh hưởng tức thì.
   - **Tầng 2 (`1` Delta call khi cần):** Người dùng có thể chat hỏi trực tiếp model theo ngữ cảnh kinh doanh (chỉ gửi tóm tắt phân phối + câu hỏi, 0 dòng thô) để được giải thích đánh đổi (giữ vs bỏ) và gợi ý nút bấm `filter_rows` (hoặc dùng `median` thay `mean`). Tuyệt đối không tự xóa ngoại lai nếu người dùng chưa chủ động duyệt.

---

## 7. Mở rộng Biểu đồ & Tiêu chí Đánh giá Output

### 7.1. Hệ thống 6 Nhóm Biểu đồ Tự động Gợi ý
Thay vì chỉ cố định 2 biểu đồ, dashboard hỗ trợ **6 nhóm biểu đồ** và tự đề xuất theo kiểu dữ liệu cột:
1. **Line / Area Chart:** Xu hướng theo thời gian (1 cột Ngày + 1+ cột Số).
2. **Bar / Horizontal Bar:** Xếp hạng Top / So sánh giá trị theo danh mục (1 cột Danh mục + 1 cột Số).
3. **Donut / Pie Chart:** Tỷ trọng cơ cấu khi số nhóm nhỏ ($\le 6\text{--}8$ nhóm).
4. **Grouped / Stacked Bar:** So sánh đa chiều (Thời gian/Danh mục chính × Danh mục phụ × Số).
5. **Histogram:** Phân phối tần suất của 1 biến số liên tục (giá trị đơn hàng, độ tuổi, điểm số).
6. **Scatter Plot:** Tương quan giữa 2 biến số liên tục (ví dụ chi phí quảng cáo vs doanh thu).

### 7.2. Tiêu chí Đánh giá Chất lượng Output & Double-Check
1. **Double-Check Bất biến (Invariant Diff Check):**
   - Với mọi cột **không nằm trong danh sách cần sửa** của kế hoạch đã duyệt, hệ thống đối chiếu giá trị với `raw_table` (theo khóa dòng gốc còn lại sau bước lọc, nếu có) để **chứng minh khớp 100% không bị biến đổi ngoài ý muốn**.
2. **File dữ liệu sạch (`.xlsx` hoặc `.csv` đúng định dạng đầu vào/lựa chọn):**
   - Không lỗi font tiếng Việt (CSV xuất UTF-8 có BOM), giữ số `0` đầu ở mã/SĐT, pass kiểm tra Double-Check, có bảng báo cáo sai khác số liệu công thức (nếu phát hiện lệch).
3. **File báo cáo `.html` độc lập:**
   - Mở được trên mọi trình duyệt không cần Internet hay cài đặt phần mềm; ghi lại đầy đủ: Điểm sức khỏe Trước/Sau, nhật ký từng bước đã chạy (Audit Trail), bảng tóm tắt thống kê/ngoại lệ/bất thường, bảng kiểm chứng công thức và biểu đồ tương tác.

---

## 8. Tối ưu Tốc độ, Giới hạn Đầu vào & Capacity `[Cần Benchmark Thực tế]`

### 8.1. Cách tránh kịch bản chạy > 30 phút
- **Không để LLM xử lý từng dòng và không bắt LLM tự viết HTML:** Tách hoàn toàn LLM (chỉ chạy 1 lần trên metadata) khỏi DuckDB-WASM (tính toán vector hóa) và HTML Template Engine (bơm JSON trong `< 50ms`).
- Toàn bộ xử lý bảng vài nghìn đến vài chục nghìn dòng trong DuckDB-WASM hoàn tất trong **mili-giây đến vài giây**.

### 8.2. Ngưỡng Đầu vào & Kế hoạch Benchmark Thực nghiệm
> **Mục tiêu trải nghiệm web tương tác:** Thời gian phản hồi chấp nhận được là **vài giây đến tối đa 30–60 giây** (không đợi 30 phút).

- **Ngưỡng mục tiêu đề xuất (cần chạy benchmark để chốt cứng):**
  - Dung lượng tối đa: **`10–25 MB` cho `.xlsx`** (do giải nén XML tốn RAM trình duyệt) và **`50 MB` cho `.csv`/`.json`**.
  - Quy mô khuyến nghị: **`≤ 100.000 dòng`** và **`≤ 50–100 cột`**.
- **Quy trình đo để chốt ngưỡng thật:** Tạo bộ file test tăng dần quy mô (`1k`, `10k`, `50k`, `100k`, `200k` dòng × `15`, `50`, `100` cột cho cả `.csv` và `.xlsx`), đo 3 mốc: (1) Thời gian parse file, (2) Thời gian profiling + chạy pipeline, (3) Mức RAM đỉnh của tab trình duyệt & ngưỡng gây crash/chậm > 30 giây, từ đó khóa giới hạn an toàn ở mức ~70–80% ngưỡng crash.
- **Quản lý Capacity:**
  - **Trên máy người dùng:** Mỗi user tự dùng CPU/RAM trình duyệt của mình nên **không ảnh hưởng lẫn nhau**; trong 1 tab chỉ cho chạy **1 job tại 1 thời điểm** qua hàng đợi Web Worker.
  - **Trên AI Gateway (Internet):** Chỉ đây là tài nguyên dùng chung; bảo vệ bằng **rate-limit theo phiên**, **cache kế hoạch theo schema + prompt**, và **fallback offline theo quy tắc** khi API chạm ngưỡng miễn phí.

---

## 9. Chiến lược API Gateway, Chi phí, Ngưỡng Ổn định & Gợi ý Lai 3 Lớp

### 9.1. Nguyên tắc cốt lõi: "Lập Plan 1 lần — Thực thi cục bộ 0 API Call"
Vì **KNdataflow** chạy thuần web theo mô hình **Client-Heavy**, toàn bộ thao tác thực thi các bước nhỏ không bao giờ gọi lại AI:
- **Mở file & Quét chất lượng:** `0` API call (100% tại DuckDB-WASM).
- **Lập kế hoạch tổng (Plan):** **`1` API call** duy nhất trả về toàn bộ chuỗi bước JSON theo Allowlist.
- **Thực thi N bước nhỏ, Preview từng bước, Double-Check, Dashboard & Xuất Excel/HTML:** **`0` API call** (trình duyệt tự biên dịch JSON Plan thành truy vấn DuckDB chạy ngay trên máy — có thể chạy lại nhiều lần hoặc khi mất mạng).
- **Chỉ gọi thêm API (tối đa 1–2 lần/phiên)** khi người dùng chủ động gõ câu hỏi phân tích mới hoặc bấm nút *"Nhờ AI tối ưu/sửa bước này"*.

### 9.2. Kiến trúc Gợi ý Lai 3 Lớp khi chỉnh sửa Workflow (Tiết kiệm 85–90% Token)
Để người dùng nhận được gợi ý thông minh ngay trên từng cú click sửa sơ đồ mà **không bắn API mỗi lần thao tác**, hệ thống kết hợp 3 lớp:

1. **Lớp 1 — Local Micro-Profiling & Lineage Advisor (Chạy tự động trên mọi thao tác — `0` token, `< 30ms`):**
   - **Pre-computed Branch Hints:** Ngay từ lần gọi `/api/plan` đầu tiên, AI trả kèm phương án thay thế (`alternatives`) và gợi ý kế tiếp theo ngữ nghĩa bài toán ngay trong cùng JSON Plan.
   - **Live Micro-Profiling trên DuckDB-WASM:** Mỗi khi người dùng bật/tắt/sửa/kéo node, Web Worker chạy nháp nhanh trên `working_table` để phát hiện chính xác lỗi mới phát sinh (ví dụ: tắt bước làm sạch tiền tệ sẽ làm hỏng phép tính phía sau), thay đổi tỷ lệ ô trống sau khi lọc, hoặc cột bị mất do sai thứ tự bước.
   - **Column Role State Machine:** Dựa vào vai trò cột (`Time`, `Category`, `Metric`, `ID`) đã gắn ở Lớp 3 Input Gate để tự bật nút gợi ý bước kế tiếp chuẩn theo dữ liệu thật.
2. **Lớp 2 — On-Demand Delta AI Suggest (Gọi theo chủ đích):**
   - Gom các thay đổi liên tiếp và chỉ gọi `/api/suggest` khi người dùng chủ động bấm nút *"Hỏi thêm AI ✨"* (hoặc debounce ≥ 6–8 giây nếu bật Auto-Assist).
   - Chỉ gửi **Schema nén + Danh sách bước rút gọn + Thay đổi gần nhất (Delta)** và khóa `max_output_tokens = 250` (~500–650 tokens/lượt).
3. **Lớp 3 — Phân tuyến Model & Khóa Ngân sách Phiên:**
   - `/api/plan` dùng model mạnh (`Gemini 3.x Flash` → `Groq gpt-oss-120b`); `/api/suggest` dùng model nhẹ phản hồi `< 0.5s` (`Groq gpt-oss-20b` hoặc `Flash-Lite`).
   - Giới hạn mềm mỗi phiên **≤ 3 lượt Full Plan + ≤ 5 lượt Suggest**; vượt ngưỡng sẽ tự động duy trì bằng Lớp 1 tại máy mà không gián đoạn trải nghiệm.

### 9.3. Ngưỡng Vận hành & Chống Quá tải cho `/api/plan`

| Tham số bảo vệ API | Ngưỡng khuyến nghị | Mục đích |
| :--- | :--- | :--- |
| **Kích thước payload `/api/plan`** | **≤ 16 KB** | Chặn gửi dữ liệu lớn hoặc payload spam |
| **Độ dài `user_prompt`** | **≤ 500 ký tự** | Ngăn nhồi text dài gây tốn token |
| **Số cột gửi lên LLM** | **≤ 40 cột ưu tiên** | Nén bảng metadata; giữ file 50–100 cột dưới trần 8,000 TPM của Groq |
| **Timeout phân tầng** | Tier 1 (Gemini): **5.5s** → Tier 2 (Groq): **4.5s** → Client: **12s** | Đảm bảo kịp chuyển sang Tier 2 nếu Tier 1 chậm/treo |
| **Validate phía Server** | Zod Schema + Kiểm tra cột tồn tại | Nếu Tier 1 bịa tên cột/lệch schema → tự nhảy Tier 2 ngay trên server |
| **Rate-limit theo IP/Session** | **5 req / phút**, **30 req / ngày** | Bảo vệ Live URL khỏi bot đốt sạch quota miễn phí |
| **Cache cục bộ (IndexedDB)** | **TTL 24 giờ** *(không cache bản `offline-fallback`)* | Tránh kẹt ở chế độ offline khi mạng chập chờn tạm thời |

### 9.4. Tối ưu Giảm 70–90% Lượt gọi & Dự toán Chi phí

- **5 Tối ưu kỹ thuật bổ sung:** (1) **Bypass LLM hoàn toàn cho Intent Chips & 2 bộ dữ liệu mẫu** (biên dịch trực tiếp tại máy `< 5ms`), (2) **Nén metadata dạng bảng gọn** (giảm ~50% input tokens), (3) **Kiểm tra `Origin` + Rate-limiter miễn phí** (Upstash Redis Free Tier / Cloudflare Workers), (4) **Tùy chọn BYOK** (người dùng tự điền API key vào `sessionStorage` nếu muốn vượt ngưỡng), (5) **Bọc `<user_goal>` + truyền `ui_language` (`vi`/`en`)** để chống prompt injection và đồng bộ ngôn ngữ.

| Giai đoạn / Quy mô | Lưu lượng ước tính | Cấu hình AI Gateway | Chi phí AI / tháng |
| :--- | :---: | :--- | :---: |
| **Thi đấu Kiroween & Mở rộng ban đầu** | 50 – 500 lượt/ngày | Gemini Free Tier → Groq Free Tier → Local Fallback | **\$0** |
| **Nhiều người dùng thường xuyên** | ~1,000 lượt/ngày | Groq Paid (`gpt-oss-20b` / `120b`) + Cache + Hybrid Advisor | **~\$8 – \$16 / tháng** |
| **Lưu lượng cộng đồng lớn** | ~5,000 lượt/ngày | Hybrid Routing (`20b` cho suggest, `120b`/Gemini Flash cho plan) | **~\$40 – \$85 / tháng** |

---

## 10. Vai trò của Email Sinh viên & Định hướng Xây dựng Sản phẩm Hữu ích

### 10.1. Giá trị thực tế của Email Sinh viên (`.edu`)
- **Trong cuộc thi Kiroween 2026:**
  - Là điều kiện xác minh hợp lệ cho giải phụ **Best Student Project** (`$1,500 USD + 1-Year Kiro Pro Max`), yêu cầu cung cấp email sinh viên, LinkedIn, năm học/bằng cấp và tên trường cho toàn bộ thành viên.
- **Hỗ trợ xây dựng & hoàn thiện sản phẩm với chi phí `$0`:**
  - **GitHub Student Developer Pack:** Mở khóa GitHub Pro, GitHub Copilot Student, tên miền miễn phí năm đầu (`.me`/`.tech`/`.live`) để Live URL gọn đẹp, công cụ thiết kế/tài liệu (Figma Education, Notion Education), và công cụ phát triển (JetBrains, v.v.).
  - **Hạ tầng thử nghiệm nội bộ:** **Azure for Students** (`$100` credit/năm, không cần thẻ tín dụng) giúp thử nghiệm, benchmark hoặc học tập các dịch vụ cloud/AI mà không tốn chi phí cá nhân.

### 10.2. Nguyên tắc giữ sản phẩm bền vững & hữu ích lâu dài
1. **Không phụ thuộc vào gói ưu đãi sinh viên cho phần lõi người dùng:** Vì quyền lợi sinh viên có thời hạn (hết khi ra trường) và giới hạn cho mục đích học tập/phi thương mại, toàn bộ luồng vận hành chính của KNdataflow được đặt trên nền **tính toán tại trình duyệt (DuckDB-WASM) + Free Tier phổ thông (Vercel/Cloudflare + Gemini/Groq) + Offline Fallback** để sản phẩm luôn chạy ổn định lâu dài cho người dùng thật.
2. **Tập trung vào giá trị thực cho người không chuyên:** Ưu tiên giải quyết trọn vẹn nỗi đau hàng ngày (nhận đa dạng bảng tính, không mất số `0` đầu, phát hiện lệch công thức, Double-Check không sửa nhầm cột, xuất Excel/HTML sạch đẹp), thay vì chạy theo các tính năng phức tạp.


