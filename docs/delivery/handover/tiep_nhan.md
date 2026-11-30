# Prompt Tiếp Nhận Bàn Giao (KNdataflow)

> **Bước chuẩn bị dữ liệu trước khi chạy E2E / M4:**  
> Thư mục `data_test_kaggle/` không đẩy lên Git (đã ignore do có file > 100 MB). Hãy tải về từ Google Drive tại https://drive.google.com/drive/folders/1dzO9BtIKai9k0nvXq1eHTAAediTIcA_G?usp=sharing và đặt vào `<repo>/data_test_kaggle/`.

## 1. Dùng với `/teamwork` (bỏ qua phỏng vấn, chạy tiếp ngay)

```text
/teamwork [skip-interview] Tiếp tục dự án DataFlow Assistant (KNdataflow) từ điểm bàn giao hiện tại.
Hãy đọc kỹ docs/delivery/handover-teamwork-overhaul.md, docs/delivery/handover/PROJECT.md, docs/delivery/handover/10_TOOLS_SYNTHESIS.md và docs/delivery/handover/TEST_INFRA.md.
M1 và M2-A đã hoàn tất (npm run validate đang PASS 59/59 tests). Hãy bỏ qua các phần đã xong và triển khai nối tiếp theo thứ tự:
1. Hoàn tất M2-B & M2-C (Worker/DuckDB parity cho create_calculated_column & Split-Quarantine, Independent Verifier chặn export, Edge AI Gemini->Groq + cache-before-rate-limit).
2. Triển khai M3 (tái thiết kế Intro Welcome Studio, Animation/Chuyển cảnh mượt, bảng DataGrid dùng @tanstack/react-table + @tanstack/react-virtual, Safe Formula Studio).
3. Thực thi M4 (10 vòng kiểm thử, đối chiếu & chấm điểm với 10 công cụ tham chiếu trên data_test_kaggle/).
4. Thực thi M5 (chạy đạt 100% 4 tầng tests/e2e/ và chốt cổng npm run format && npm run validate && npm run build && npm run test:e2e).
Tuyệt đối giữ vững DF-R01–DF-R12 và depcruise = 0 vi phạm.
```

## 2. Dùng với Agent đơn lẻ (không bật `/teamwork`)

```text
Tiếp tục dự án DataFlow Assistant (KNdataflow) từ điểm bàn giao hiện tại.
Hãy đọc kỹ docs/delivery/handover-teamwork-overhaul.md, docs/delivery/handover/PROJECT.md, docs/delivery/handover/10_TOOLS_SYNTHESIS.md và docs/delivery/handover/TEST_INFRA.md.
M1 và M2-A đã hoàn tất (npm run validate đang PASS 59/59 tests). Hãy bỏ qua các phần đã xong và triển khai nối tiếp theo thứ tự:
1. Hoàn tất M2-B & M2-C (Worker/DuckDB parity cho create_calculated_column & Split-Quarantine, Independent Verifier chặn export, Edge AI Gemini->Groq + cache-before-rate-limit).
2. Triển khai M3 (tái thiết kế Intro Welcome Studio, Animation/Chuyển cảnh mượt, bảng DataGrid dùng @tanstack/react-table + @tanstack/react-virtual, Safe Formula Studio).
3. Thực thi M4 (10 vòng kiểm thử, đối chiếu & chấm điểm với 10 công cụ tham chiếu trên data_test_kaggle/).
4. Thực thi M5 (chạy đạt 100% 4 tầng tests/e2e/ và chốt cổng npm run format && npm run validate && npm run build && npm run test:e2e).
Tuyệt đối giữ vững DF-R01–DF-R12 và depcruise = 0 vi phạm.
```
