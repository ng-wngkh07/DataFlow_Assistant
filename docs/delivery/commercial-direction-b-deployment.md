# Commercial Expansion Deployment & Architecture Guide (Direction B)

Tài liệu triển khai sản xuất cho **KNdataflow (Hướng C + B)** sau khi tối ưu core pipeline và mở rộng các bề mặt thương mại mà vẫn giữ nguyên 100% chuẩn bất biến DF-R01–DF-R12 và Independent Verification (`blocking=true`).

## 1. Web Free / Self-Hosted Edge (Cloudflare Pages, Workers KV, BYOK)

- Entrypoint Fetch API chuẩn nền tảng: [`createPortableEdgeFetchHandler`](../../src/edge/index.ts) trong `src/edge/index.ts`.
- **Pluggable Cache & Rate-Limit Stores:** `AiGatewayService` nhận `cacheStore?: GatewayCacheStore` và `rateLimitStore?: GatewayRateLimitStore` (mặc định `InMemory*` cho môi trường dev/single-node; triển khai Cloudflare Workers hoặc Redis/D1 bằng adapter implement 2 interface nhỏ gọn này).
- **BYOK (Bring Your Own Key):** Hỗ trợ header `X-DataFlow-BYOK-Provider: gemini | groq` và `X-DataFlow-BYOK-Key: <key>`. Yêu cầu BYOK đi trực tiếp tới provider upstream của khách hàng, **bỏ qua cache dùng chung và rate-limit dùng chung của edge**, và **không bao giờ lưu khóa vào log, cache hay disk**.
- **DuckDB-WASM Columnar & OPFS:** `createLocalDuckDbRuntime` hỗ trợ `opfsPath` để giảm áp lực RAM với tập lớn `>= 5 MiB` / Parquet / JSON lớn, tự fallback im lặng về `:memory:` khi trình duyệt hoặc Worker không cấp OPFS.

### Đóng gói Parquet

Chạy `npm run build` trước khi phát hành. Hook `prebuild` và `predev` gọi [prepare-parquet.mjs](../../config/prepare-parquet.mjs). Lần chuẩn bị đầu tiên cần truy cập kho extension chính thức của DuckDB hoặc có sẵn hai tệp đã xác thực trong `public/duckdb/v1.5.4/wasm_{eh,mvp}/parquet.duckdb_extension.wasm`. Script kiểm SHA-256 cho cả cache và nội dung tải mới, dừng nếu sai. Khi nâng DuckDB, kiểm phiên bản engine và ABI rồi cập nhật cả hai digest sau khi xác thực nguồn.

Phục vụ toàn bộ `dist/`, gồm `/duckdb/` cùng origin. Không chuyển hướng đường dẫn này sang CDN hoặc trang HTML. Giữ kiểm chữ ký của DuckDB. Với server loopback, máy có thể ngắt Internet và vẫn lấy được các tệp này. Nếu triển khai từ xa, tải theo yêu cầu từ cùng origin vẫn cần máy chủ hoặc cache cục bộ.

## 2. Self-Hosted Node Server & Loopback OCR Sidecar

- Chạy production server local-first:
  ```bash
  DATAFLOW_HOST=127.0.0.1 DATAFLOW_PORT=4173 npm run start
  ```
- Tài sản DuckDB-WASM được nén sẵn Brotli (`config/precompress.mjs`) và phục vụ cùng origin (`DF-R01`, zero CDN).
- **Decoupled Local OCR Sidecar:** `config/study-bridge.mjs`, `config/edge-api.mjs` và `vite.config.ts` định tuyến `/api/bridge/local-ocr/*` (tương thích ngược `/api/bridge/study-agent/*`) với cấu hình `DATAFLOW_OCR_SIDECAR_URL` / `DATAFLOW_STUDY_AGENT_URL`, luôn ép buộc địa chỉ loopback (`127.0.0.1` / `localhost` / `[::1]`) để không bao giờ rò rỉ tài liệu nội bộ ra mạng ngoài.

## 3. Headless Commercial CLI (`kndf`) cho CI/CD & Batch Automation

Source tại [`src/cli/index.ts`](../../src/cli/index.ts), [`src/cli/pipeline.ts`](../../src/cli/pipeline.ts), [`src/cli/audit-sign.ts`](../../src/cli/audit-sign.ts).

```bash
# Liệt kê công thức dựng sẵn (bao gồm ecommerce & compliance/PII)
npm run cli -- recipes list --json

# Khám phá schema, health score & bảo mật (không đổ raw rows)
npm run cli -- inspect --in ./orders.csv --json

# Chạy pipeline chuẩn hóa + đối chiếu bảng tham chiếu + xuất audit HTML & manifest SHA-256
npm run cli -- run \
  --in ./orders.csv \
  --ref ./customers.csv \
  --recipe tpl_vn_ecommerce_reconcile \
  --out ./out/clean.csv \
  --audit ./out/audit.html \
  --rejected ./out/rejected.csv \
  --manifest ./out/manifest.json \
  --operator ci-bot \
  --fail-on-gate

# Chạy hàng loạt cả thư mục và xuất batch-summary.json
npm run cli -- batch --in-dir ./incoming --recipe ./my_recipe.kndf.json --out-dir ./verified --format csv --fail-on-gate

# Biên dịch Plan sang DuckDB SQL thuần xác định
npm run cli -- sql --in ./orders.csv --recipe tpl_sales_hygiene --out ./out/pipeline.sql
```

Quy ước exit code cho CI/CD:
- `0`: Pipeline hoàn tất và vượt qua 100% Independent Verification (`VERIFY_FAILED` = 0).
- `1`: Tham số không hợp lệ, thiếu file, hoặc cần `--bind stepId=cN` khi rebind.
- `2`: Quality Gate trả trạng thái `FAIL` khi bật `--fail-on-gate`.
- `3`: Independent Verifier từ chối kết quả (`VERIFY_FAILED` / `UNVERIFIABLE`).

Khi nhiều tệp trong một batch có cùng tên gốc, CLI giữ phần mở rộng nguồn để phân biệt kết quả, audit và manifest. Ví dụ, `sales.csv` và `sales.xlsx` tạo `sales.csv.verified.csv` và `sales.xlsx.verified.csv`. Tên vẫn trùng sau chuẩn hóa Unicode và chữ thường được thêm số thứ tự. Tên gốc duy nhất giữ quy ước cũ. Đọc `outputPath` trong `batch-summary.json` để lấy đúng đường dẫn.

CI cần đọc mã thoát trước khi công bố tệp. Mã 2 vẫn có thể đi kèm tệp đã xác minh để điều tra. SHA-256 giúp kiểm tra toàn vẹn khi có digest tham chiếu tin cậy và không xác thực danh tính người ký.

## 4. Deterministic MCP Server (`kndf-mcp`)

Source tại [`src/mcp/server.ts`](../../src/mcp/server.ts) — JSON-RPC 2.0 qua stdio với rào giam thư mục `--root <dir>` (kiểm chứng `fs.realpathSync`, chặn thoát `..` và symlink trỏ ra ngoài) và quét prompt-injection.

```json
{
  "mcpServers": {
    "kndataflow": {
      "command": "node",
      "args": [
        "/path/to/repo/src/mcp/server.ts",
        "--root",
        "/path/to/data-workspace"
      ]
    }
  }
}
```

5 công cụ an toàn cung cấp cho AI agent:
1. `kndf_inspect_dataset` — đọc schema, inferred types/roles, health score và cảnh báo (không đổ raw data rows).
2. `kndf_list_recipes` — liệt kê catalog offline + file `.kndf.json` trong `--root`.
3. `kndf_preview_recipe` — chạy thử trong RAM với Independent Verifier đầy đủ, trả tác động & Quality Gate.
4. `kndf_run_verified_recipe` — ghi kết quả sạch, audit HTML, rejected CSV và signed manifest `kndf.audit.v1` trong `--root`.
5. `kndf_export_sql` — biên dịch ra DuckDB SQL xác định.

### Lỗi giao thức stdio

Mỗi dòng chứa một thông điệp JSON-RPC 2.0. JSON sai cú pháp trả `-32700`, yêu cầu không hợp lệ trả `-32600` và tham số gọi tool không đúng cấu trúc trả `-32602`. Kiểm tra bằng một `ping` hợp lệ tiếp theo trên cùng tiến trình. Thông báo hợp lệ không mang id không nhận phản hồi.

## 5. Offline Ed25519 Licensing (`community | pro | team`)

- Module [`src/domain/license.ts`](../../src/domain/license.ts) xác thực chữ ký số Ed25519 hoàn toàn cục bộ thông qua WebCrypto `crypto.subtle` (không cần máy chủ license online).
- Token chuẩn dạng `<base64url(payloadJson)>.<base64url(ed25519Signature)>`. Khi chữ ký không hợp lệ, hết hạn hoặc sai public key SPKI, hệ thống tự hạ an toàn về quyền `community`.

## 6. Hướng dẫn đóng gói Desktop App (Tauri — Trạng thái: Chưa build trên host này)

> **Lưu ý môi trường:** Máy macOS hiện tại chưa cài `rustc`/`cargo`, do đó dự án chỉ cung cấp hướng dẫn kiến trúc chuẩn thay vì mã Rust chưa được biên dịch kiểm chứng.

Để đóng gói KNdataflow Desktop Pro (Windows/macOS/Linux):
1. Cài đặt Rust toolchain (`rustup`, `cargo`) và `@tauri-apps/cli`.
2. Trỏ `build.frontendDist` trong `tauri.conf.json` tới `./dist` (từ `npm run build`, đã cấu hình zero external CDN & Brotli WASM assets).
3. Cho phép COOP/COEP hoặc dùng giao thức custom `tauri://` cùng Single-Thread DuckDB bundle (`eh`/`mvp`) để chạy ổn định không phụ thuộc `SharedArrayBuffer`.
4. Nhúng binary hoặc sidecar Node chạy `src/cli/index.ts` / `src/mcp/server.ts` cho phép tự động hóa file dung lượng lớn cục bộ vượt giới hạn tab trình duyệt.
