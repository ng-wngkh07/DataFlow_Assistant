# KNdataflow · DataFlow Assistant

KNdataflow giúp kiểm tra và làm sạch bảng dữ liệu ngay trong trình duyệt. Bạn có thể tìm mã bị mất số 0 ở đầu, xem những dòng sẽ bị loại, che email rồi kiểm chứng kết quả trước khi xuất. Có thể dùng quy trình này trên web hoặc chạy lặp lại bằng CLI.

**[Mở ứng dụng](https://dataflow-assistant.tail88c52d.ts.net/)** · [Hướng dẫn triển khai](docs/delivery/commercial-direction-b-deployment.md) · [Điều kiện nghiệm thu](docs/quality/acceptance.md)

## Trạng thái sản phẩm

| Thành phần | Phạm vi hiện tại |
|---|---|
| Web | Nhập bảng, chẩn đoán, xem trước, duyệt, kiểm chứng và xuất. Có giao diện tiếng Việt và tiếng Anh. URL công khai phụ thuộc vào máy chủ đang chạy. |
| Tự động hóa | CLI và máy chủ MCP chạy từ mã nguồn với Node.js. Gói npm đang đặt `private: true`. Chưa có bộ cài thương mại độc lập trong kho này. |
| Nghiệp vụ | Có mẫu cho bán hàng, CRM, tài chính và che dữ liệu cá nhân. Người triển khai cần kiểm tra ánh xạ cột, quy tắc và dữ liệu đầu ra. Tên mẫu HIPAA/GDPR không chứng nhận tuân thủ pháp lý. |
| Thương mại | Có mã xác thực giấy phép Ed25519 ngoại tuyến và điểm tích hợp AI. Chưa có quy trình mua gói, cấp khóa hay quản lý thuê bao hoàn chỉnh trên web. |
| Phân phối | GitHub Actions kiểm tra bản build và tạo gói máy chủ cho `main`. Việc chuyển lưu lượng live là bước triển khai riêng. |

## Thử trong vài phút

1. Mở ứng dụng, đóng hướng dẫn nếu đã đọc và chọn mẫu **Đơn hàng chuẩn 1,250 dòng**. Để thử dữ liệu riêng, chọn **Chọn tệp từ máy** hoặc kéo tệp vào vùng nhập. Với Excel, chọn sheet và dòng tiêu đề nếu ứng dụng yêu cầu.
2. Đối chiếu tên tệp, số dòng và số cột với bản gốc. Mở từng cảnh báo để xem ví dụ. Với mã như `0012`, giữ kiểu văn bản. Bảng hiển thị tối đa 1.000 dòng một lượt. Đây chỉ là cửa sổ xem dữ liệu.
3. Chọn **Tiếp tục làm sạch**. Ở phần thao tác, chọn `mask_pii`, cột email và chế độ `redact`. Thêm bước rồi xem trước. Với `partial_mask`, một phần địa chỉ vẫn đọc được. Băm SHA-256 cho kết quả giống nhau với cùng đầu vào và vẫn có thể liên kết các bản ghi.
4. Nếu thêm bước loại trùng, kiểm tra khóa so sánh và bản ghi giữ lại. Xem số dòng thay đổi và các cảnh báo còn lại trước khi bấm **Duyệt & Chạy kiểm chứng**. Sửa kế hoạch sau khi xem trước sẽ cần duyệt lại.
5. Đối chiếu số dòng đã kiểm chứng với số dòng mong đợi. Nếu kiểm chứng thất bại, quay lại kế hoạch, xem bước lỗi và chạy lại. Điểm sức khỏe cao không bảo đảm quy tắc nghiệp vụ đúng.
6. Vào **Xuất file**. Dùng CSV hoặc XLSX để trao đổi bảng, JSON để giữ cấu trúc, Parquet cho phân tích và HTML để đọc báo cáo ngoại tuyến. SQL là mã tái hiện kế hoạch. Kiểm tra hệ quản trị và tên bảng trước khi chạy SQL. Khi mở CSV bằng Excel, đặt cột mã thành **Text** để Excel giữ số 0 đầu.

### Dữ liệu nào rời thiết bị?

- Đọc bảng CSV, TSV, XLSX, JSON và Parquet thông thường diễn ra tại máy người dùng. Mã ứng dụng, worker và extension Parquet đến từ máy chủ cùng nguồn. Bản live bật tăng tốc tải DuckDB ở lần mở trang. Khi thiếu bộ nhớ đệm, jsDelivr có thể thấy địa chỉ IP, origin và phiên bản WASM ngay cả khi bạn chưa chọn tệp. Yêu cầu này không chứa cookie, tên tệp hay dữ liệu bảng.
- **PDF và ảnh** được gửi tới máy chủ khi chọn tệp để chuyển tiếp sang dịch vụ OCR. Địa chỉ loopback của dịch vụ nằm trên máy chủ. Với tài liệu nhạy cảm, dùng bản tự triển khai có dịch vụ được phê duyệt hoặc chuyển thành CSV cục bộ trước.
- Khi dùng AI, đọc nội dung dự kiến chia sẻ trước khi đồng ý. Tính năng đồng bộ tri thức riêng chuyển thông tin tới Study Agent. Bỏ qua các chức năng này nếu chính sách yêu cầu giữ toàn bộ nội dung tại thiết bị.
- Tệp xuất, audit, manifest và dòng loại có thể chứa thông tin nhạy cảm. Lưu ngoài repository, giới hạn quyền truy cập và quy định thời hạn lưu.

### Tải lần đầu và bảng lớn

CSV từ 25.000 dòng hoặc 5 MiB đi theo luồng DuckDB. Trình duyệt chọn một biến thể WASM phù hợp và worker dùng chung lượt tải khi mở bảng. Lần đầu có thể chậm trên mạng yếu. Giữ thẻ đang mở và đợi số dòng xuất hiện. Lần sau có thể dùng lại tài nguyên đã lưu nếu trình duyệt cho phép. Chế độ riêng tư, xóa dữ liệu trang hoặc thay phiên bản có thể khiến trình duyệt phải tải lại.

Trần đầu vào gồm 2 triệu dòng, 200 cột và 20 triệu ô, áp dụng đồng thời. CSV tối đa 200 MiB, JSON 100 MiB, XLSX 25 MiB trước giải nén. Xem [giới hạn đầy đủ](docs/product/requirements.md) trước khi lên kế hoạch xử lý hàng loạt. Dung lượng bộ nhớ thực tế phụ thuộc thiết bị và các bước trong kế hoạch.

Ví dụ, bảng 10 cột chạm trần 20 triệu ô ở 2 triệu dòng. Với 100 cột, giới hạn tương ứng là 200.000 dòng. Tệp nhiều văn bản dài có thể chạm trần dung lượng sớm hơn. Khi vượt ngưỡng, chia tệp theo bản ghi và giữ tiêu đề ở mỗi phần. Nếu cần phát hiện trùng trên toàn bộ dữ liệu, hãy kiểm tra thêm các bản ghi trùng giữa các phần.

Khi nhập bảng lớn, bạn có thể thấy những dòng đầu trong lúc ứng dụng vẫn đang phân tích. Hãy đối chiếu số dòng nguồn, đợi thông báo đã nạp và kiểm tra các cảnh báo trước khi làm sạch. Để đánh giá máy dùng trong triển khai, đo riêng thời gian hiện bảng và thời gian hoàn tất phân tích với tệp có số cột, độ dài văn bản và tỷ lệ trùng tương tự dữ liệu thực.

## Chạy từ mã nguồn

Dùng Git, npm và Node.js hiện đại có hỗ trợ chạy TypeScript trực tiếp. CI dùng Node 24. Trên macOS Apple Silicon có Homebrew, chạy `export PATH="/opt/homebrew/bin:$PATH"` trước các lệnh nếu máy có nhiều bản Node.

```sh
git clone https://github.com/ng-wngkh07/DataFlow_Assistant.git
cd DataFlow_Assistant
node --version
npm ci
npm run verify:code
npm run build
DATAFLOW_HOST=127.0.0.1 DATAFLOW_PORT=4173 npm run start
```

Mở [localhost](http://127.0.0.1:4173/) và kiểm tra [healthz](http://127.0.0.1:4173/healthz). Nếu chỉ xử lý bảng cục bộ, có thể để trống khóa AI. Để phát triển giao diện, dùng `npm run dev`. Lần build đầu cần tải hai extension Parquet có SHA-256 đã ghim hoặc chuẩn bị trước theo [hướng dẫn đóng gói](docs/delivery/commercial-direction-b-deployment.md).

## Chạy CLI và MCP

Tạo `orders.csv` trong thư mục làm việc riêng, ví dụ `$HOME/kndf-demo`, với nội dung sau.

```csv
order_id,email,amount,country
00000001,one@example.org,10,VN
00000001,one@example.org,10,VN
00000002,two@example.org,20,VN
```

Chạy từ thư mục mã nguồn. Ví dụ này ghi kết quả vào thư mục riêng và giữ nguyên tệp gốc.

```sh
work="$HOME/kndf-demo"
mkdir -p "$work/out"
npm run cli -- recipes list
npm run cli -- inspect --in "$work/orders.csv" --json
npm run cli -- run --in "$work/orders.csv" \
  --recipe tpl_hipaa_gdpr_pii_compliance \
  --out "$work/out/clean.csv" --audit "$work/out/audit.html" \
  --manifest "$work/out/manifest.json" --fail-on-gate
```

Kết quả mẫu có hai dòng, giữ `00000001` và che một phần email thành `o***@example.org`. Không dùng kiểu che này khi cần xóa toàn bộ địa chỉ. Kiểm tra số dòng và mã thoát trước khi đưa kết quả sang hệ thống tiếp theo.

| Mã thoát | Xử lý trong CI |
|---|---|
| 0 | Đọc manifest và kiểm tra cảnh báo theo chính sách của nhóm. |
| 1 | Kiểm tra tệp, tham số, công thức và ánh xạ cột. |
| 2 | Gate thất bại khi bật `--fail-on-gate`. Chặn phát hành kể cả khi đã có tệp kết quả. |
| 3 | Kiểm chứng độc lập thất bại. Dừng quy trình và điều tra sai lệch. |

Dùng `node src/cli/index.ts --help` để xem `batch`, `sql`, `--ref`, `--bind` và `--rejected`. Đối với MCP, cấu hình ứng dụng khách chạy `node` với đường dẫn tuyệt đối tới `src/mcp/server.ts`, tiếp theo là `--root` và đường dẫn thư mục được phép. Ví dụ dưới đây khởi động máy chủ stdio. Máy chủ chờ yêu cầu JSON-RPC từ ứng dụng khách.

```sh
node src/mcp/server.ts --root "$HOME/kndf-demo"
```

Chỉ đặt dữ liệu được phép xử lý trong thư mục này. Dùng `kndf_inspect_dataset`, `kndf_list_recipes` và `kndf_preview_recipe` trước `kndf_run_verified_recipe`. Công cụ `kndf_export_sql` tạo SQL để xem xét.

## Phân phối DuckDB khi mở trang

Mặc định `npm run start` và bản tĩnh trong `dist/` chỉ dùng tài nguyên cùng nguồn. Khi được phép kết nối ra ngoài, chạy `DATAFLOW_WASM_CDN=1 npm run start` sau khi build. Khi bật tùy chọn này, giữ thư mục `dist-bootstrap/` cạnh `dist/` từ cùng bản build. Máy chủ Node dùng trang khởi tạo riêng để khởi động worker song song với giao diện. Chỉ worker đầu tiên được thử tải một bản WASM phù hợp từ jsDelivr trong lúc khởi tạo. Khi bật tiết kiệm dữ liệu và trình duyệt báo được trạng thái này, ứng dụng bỏ qua tải trước.

Với Tailscale Funnel, trỏ HTTPS đến máy chủ Node ở loopback. Trang khởi tạo tải song song giao diện, worker xử lý và JavaScript DuckDB EH cùng nguồn trên trình duyệt hỗ trợ. Safari chỉ tải mã DuckDB khi cần để tránh truyền hai lần. Giữ cache HTTP cho các tệp có hash. Khi dùng Excel lần đầu, trình duyệt cần truy cập máy chủ để lấy mô-đun bảng tính. Nếu triển khai nội bộ, phục vụ đầy đủ `dist/assets/` ngay cả sau khi trang đầu đã mở. Mục tiêu dưới 5 giây tính từ mở trang đến khi có bảng 100.000 dòng trong phép đo tự động. Độ trễ đường truyền có thể vượt mốc này ngay trước khi chọn tệp.

Để giảm số lượt tải lúc mở trang qua Funnel, dùng Node với `DATAFLOW_FUNNEL=1 DATAFLOW_WASM_CDN=1 npm run start` sau khi build. Với trình duyệt chấp nhận Brotli, máy chủ gửi trang chứa sẵn CSS, mã ứng dụng và hai worker cho DuckDB EH. Chỉ WASM được phép dùng CDN như mô tả ở trên. Cần cho phép script nội tuyến, mô-đun và worker từ `blob:` trong chính sách của máy chủ. Tắt `DATAFLOW_FUNNEL` nếu proxy áp dụng chính sách chặt hơn. Tùy chọn này giữ nguyên tên miền và máy chủ API. Mạng chậm vẫn có thể khiến lượt mở đầu vượt 5 giây.

Ứng dụng kiểm tra SHA-256 trước khi dùng bản tải từ CDN hoặc bộ nhớ đệm. Nếu CDN bị chặn, sai nội dung hoặc quá 8 giây, worker dùng tệp cùng nguồn. Luôn giữ cả hai bản EH và MVP trên máy chủ. Muốn tắt kết nối CDN, bỏ biến môi trường rồi khởi động lại máy chủ và mở lại trang. Khi triển khai nội bộ, giữ cấu hình mặc định và kiểm tra mạng bằng hồ sơ mới.

## Checklist triển khai cho khách hàng

1. Chọn phiên bản đã qua CI. Giữ bản đang chạy để có thể quay lại. Dùng máy chủ riêng cho dữ liệu nhạy cảm. Đặt reverse proxy HTTPS và kiểm soát truy cập trước Node nếu có nhiều người dùng.
2. Cấu hình `DATAFLOW_HOST`, `DATAFLOW_PORT` và `DATAFLOW_HTTPS_ORIGIN` theo môi trường. Nếu dùng AI, cấp `DATAFLOW_GEMINI_API_KEY` hoặc `DATAFLOW_GROQ_API_KEY` qua kho bí mật phía máy chủ. Không nhúng khóa vào JavaScript hoặc Git. Chỉ bật đường dẫn OCR và Study Agent cho người dùng được cấp quyền.
3. Phục vụ cả `dist/assets/` và `dist/duckdb/`. Giữ MIME `application/wasm`, Brotli và header `Vary: Accept-Encoding`. Chỉ cache dài hạn tài nguyên có tên gắn hash. Kiểm tra HTML mới không trỏ tới tài nguyên đã bị xóa.
4. Kiểm tra `/healthz`, sau đó nhập dữ liệu tổng hợp trong phiên mới và phiên đã có cache. Thử mã có số 0 đầu, email, dòng trùng, tệp sai cấu trúc và trường hợp gate thất bại. Kiểm tra yêu cầu mạng, số dòng, mở lại tệp đã xuất và đối chiếu nội dung.
5. Chỉ chuyển lưu lượng khi đạt yêu cầu. Nếu có lỗi tải WASM, lỗi kiểm chứng hoặc sai dữ liệu, chuyển về bản trước và giữ log đã loại thông tin nhạy cảm. Với triển khai trả phí, xác nhận điều kiện cấp phép, hỗ trợ, sao lưu và trách nhiệm xử lý dữ liệu trước khi bàn giao.

## Tài liệu kỹ thuật

[Kiến trúc](docs/architecture/system-design.md) · [Workflow](docs/product/data-quality-workflow.md) · [Giao thức worker](docs/contracts/worker-protocol.md) · [Quy tắc repository](AGENTS.md) · [Giấy phép MIT](LICENSE)

Bản checkout công khai không chứa bộ fixture và test nội bộ. Chạy `npm run verify:code` và `npm run build` trên clone mới. Các lệnh Vitest và E2E cần bộ kiểm thử riêng theo hướng dẫn nghiệm thu.
