# Kiểm API và bảo mật production

## Kịch bản ngày 30/11/2026

1. Mở HTTPS, xác nhận server chỉ phục vụ dist và hai route gateway. Kiểm HTML, các header và phản hồi GET với đường dẫn tới cấu hình server.
2. Gửi DTO thử thiếu Origin, sai Origin, sai schema và đúng schema với provider chưa cấu hình. Kiểm status và nội dung lỗi an toàn. Trong trình duyệt, kiểm hủy consent, payload sau consent, offline fallback và baseline từ cùng bộ fixture.
3. Kiểm server adapter với credential sinh ngẫu nhiên và transport mô phỏng. Kiểm header gửi Google, chính sách redirect và lỗi upstream. Kiểm toàn bộ bundle, danh sách file chuẩn bị commit và lịch sử Git bằng scanner. Kiểm quy tắc bỏ qua file key và hook trước commit.
4. Đối chiếu các thiết lập remote, advisory npm và kết quả Actions. CI dùng token đọc, action ghim SHA, chạy unit, build, quét lịch sử và bundle. Sau push thành công lên main, workflow giao dist, backend và lockfile cùng SHA. Giải nén artifact ở thư mục release riêng trên Mac, chạy `npm ci --omit=dev`, rồi khởi động origin từ thư mục đó với biến môi trường của host.

## Kết nối Gemini trên Mac

Tạo key riêng cho dự án ở [Google AI Studio](https://aistudio.google.com/apikey), giới hạn cho Gemini API và thiết lập quota của project. Lưu trong trình quản lý mật khẩu hoặc macOS Keychain. Khi muốn bật, nạp key vào môi trường của **tiến trình Node trên Mac**. Ví dụ trong zsh tại terminal riêng, nhập key ở lời nhắc ẩn rồi chạy origin theo hướng dẫn host. Giá trị nhập ở lời nhắc không nằm trong lệnh shell hay trong file repo.

```zsh
read -rs 'DATAFLOW_GEMINI_API_KEY?Gemini key: '
echo
export DATAFLOW_GEMINI_API_KEY
export DATAFLOW_PORT=4182
export DATAFLOW_HTTPS_ORIGIN=https://your-host.example
npm start
```

Origin ở cổng này cần được thay thế có kiểm soát khi bật key. Khởi động lại với môi trường mới sau khi đổi hoặc thu hồi key. Khi test thật, dùng fixture tổng hợp, duyệt nội dung ở consent và xác nhận response có origin primary. Browser chỉ gọi API cùng origin. CI build không cần production key. Nếu nghi ngờ lộ, thu hồi key ở Google, kiểm usage, tạo key mới và thay tại host. [Hướng dẫn Google](https://ai.google.dev/gemini-api/docs/api-key).

Ứng dụng tải JavaScript và DuckDB-WASM vào trình duyệt. Web Worker chạy xử lý bảng bằng CPU và RAM của thiết bị truy cập. Mac phục vụ asset qua tunnel và xử lý gateway khi người dùng duyệt gửi metadata. Một Mac đủ cho cấu hình này nếu máy thức và origin, tunnel, mạng đều hoạt động. Dữ liệu lớn vẫn chịu giới hạn RAM và ngân sách verifier của trình duyệt. Quick Tunnel dùng hostname tạm. Muốn giữ URL cố định, dùng named tunnel, hostname riêng và chạy origin cùng cloudflared dưới launchd. Với site riêng, đặt Cloudflare Access trước gateway trước khi cấp quota có phí. Origin allowlist và rate limit không xác thực danh tính người dùng.

Hook pre-commit dùng `git config --local core.hooksPath .githooks` và cần Gitleaks trong PATH. Push protection GitHub và CI bổ sung các lớp kiểm phía remote. Scanner dựa vào mẫu nhận diện, không thể bảo đảm phát hiện mọi bí mật hay bảo vệ một máy chủ đã bị chiếm quyền.

## Kết quả trên Mac và GitHub

- Site production qua HTTPS đạt 37/37 ca Chromium trong 26,4 giây, gồm baseline và nhóm AI. Lượt đầu đạt 35/37. Hai ca HTTP dùng Origin từ trang trắng nên bị 403. Sau khi mở đúng site, cả hai ca đạt. Các ca mô phỏng provider trong browser chỉ xác nhận luồng consent, lỗi và fallback.
- Kiểm HTTP trực tiếp đạt HTML 200, header nosniff, đường dẫn mã backend 404, thiếu/sai Origin 403, DTO sai 400, DTO hợp lệ khi thiếu key 503. Chưa gọi provider bằng key thật. Adapter Gemini là đường gọi đã triển khai. Groq fallback còn là tùy chọn trong thiết kế.
- Validate đạt 67 unit test. Hai test adapter dùng credential ngẫu nhiên đạt. Build thành công. npm audit báo 0 advisory ở thời điểm kiểm. Gitleaks ban đầu báo 16 kết quả trong lịch sử, đều là mã dịch chẩn đoán và tên trường percentile trong tài liệu. Ngoại lệ chỉ khớp chính xác các giá trị đó. Quét lại cả bảy commit lịch sử và dist đã đạt.
- GitHub đã bật secret scanning, push protection, Dependabot alerts, Dependabot security updates và CodeQL mặc định. Lượt CodeQL ban đầu trên main thành công. Main yêu cầu PR và status check verify. Actions mặc định chỉ đọc và không được duyệt PR. Lượt kiểm này dùng Chromium trên macOS.
- Runner GitHub đầu tiên báo 15 kết quả ở bước quét dist do chưa nạp cấu hình nhận diện mã dịch. Đã tái hiện trên Mac, truyền cấu hình đã kiểm và xác nhận workflow GitHub đạt. Bản cuối ghim action chạy Node 24 và dùng model `gemini-3.5-flash-lite` cho project Gemini mới. [Thông tin model](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite).
