# Thiết kế lại frontend KNdataflow

Khảo sát giao diện ngày 01/12/2026 dựa trên tài liệu, ảnh và ví dụ công khai của nhà cung cấp. Các môi trường yêu cầu tài khoản được đối chiếu qua tài liệu công khai. Đặc tả nghiệp vụ nằm trong [yêu cầu sản phẩm](../product/requirements.md) và [workflow tổng thể](../product/data-quality-workflow.md).

| Sản phẩm | Mẫu giao diện và cách tương tác | Áp dụng vào KNdataflow |
|---|---|---|
| n8n | Editor dạng sơ đồ. Từ bảng đầu vào có thể chọn dữ liệu của bước trước để điền tham số của bước đang cấu hình. | Chọn bước trên sơ đồ rồi mở bảng kiểm tra đầu vào, cấu hình và kết quả. [UI mapper](https://docs.n8n.io/build/work-with-data/reference-data/use-the-ui-mapper) |
| Mage.ai | Pipeline chia thành các block có thể thao tác riêng. Template biến đổi giúp tìm nhanh tác vụ làm sạch thường gặp. | Hiển thị thao tác theo nhóm và cho kiểm tra từng bước cạnh bản xem trước toàn quy trình. [Blocks](https://docs.mage.ai/design/blocks) · [Transformer blocks](https://docs.mage.ai/guides/blocks/transformer-blocks) |
| Dify.ai | Canvas trực quan, chạy riêng một node và kiểm tra giá trị biến giữa các node khi chỉnh workflow. | Sơ đồ để định vị bước. Chi tiết cột, điều kiện và dữ liệu ở bước đó mở theo nhu cầu. [Single-node run](https://docs.dify.ai/en/self-host/use-dify/debug/step-run) |
| Windmill | Editor điều hướng giữa toolbar, flow inputs và action editor. Có xem trước, thử cả flow hoặc dừng đến một bước. | Tách thao tác xem trước, duyệt và chạy. Giữ phần xem trước riêng của bước để người dùng đối chiếu trước khi thay bảng. [Flow editor](https://www.windmill.dev/docs/flows/editor_components) |
| Dagster | Tài sản dữ liệu có trang chi tiết với checks và lineage riêng. Trang lần chạy có sự kiện và trạng thái của từng tác vụ. | Gắn kết quả với mã lần chạy. Đặt chỉ số chất lượng cạnh nhưng tách khỏi trạng thái kiểm chứng và nhật ký. [Dagster UI](https://dagster.io/docs/guides/operate/webserver) |
| Dataiku DSS | Dùng hình và icon để phân biệt dataset và recipe. Tab Charts nằm trong ngữ cảnh dataset hoặc phân tích. | Dùng cùng định danh cột qua bảng và biểu đồ. Giữ bộ lọc biểu đồ riêng để phạm vi hiển thị luôn rõ. [Visual grammar](https://doc.dataiku.com/dss/latest/flow/visual-grammar.html) · [Charts](https://doc.dataiku.com/dss/latest/visualization/index.html) |
| Kestra | Trang execution chuyển được giữa trạng thái, topology, nhật ký và đầu vào/đầu ra. Người dùng có thể chọn tác vụ trong topology để mở chi tiết. | Bảng kết quả có lối chuyển giữa biểu đồ, nhật ký, bảng đã kiểm chứng và bảng tổng hợp trong cùng lần chạy. [Executions](https://kestra.io/docs/ui/executions) |
| Prefect | Sơ đồ lần chạy thể hiện quan hệ phụ thuộc và đi với trạng thái, log của lần thực thi. | Điều hướng đánh dấu chặng đang mở và các chặng đã hoàn thành. Nhật ký ghi tác động theo từng bước. [Prefect quickstart](https://www.prefect.io/docs/v3/get-started/quickstart) |
| dbt Cloud | Studio IDE đặt các tab Results, Lineage, Problems và Commands cạnh editor. Preview có giới hạn dòng công bố. | Giữ bản xem trước dưới canvas. Ghi rõ số dòng chịu tác động và số dòng hiển thị. [Studio IDE](https://docs.getdbt.com/docs/platform/studio-ide/ide-user-interface) |
| Pipedream | Inspector dùng một danh sách sự kiện gọn. Chọn một lần chạy để đọc đầu vào và log riêng của lần đó. | Giữ thông tin tóm tắt ở đầu chặng Kết quả. Bảng chi tiết và số liệu biểu đồ mở theo nhu cầu. [Inspect events](https://pipedream.com/docs/workflows/building-workflows/inspect) |

## Bố cục và hành vi

- Intro có hai điểm vào trực tiếp. Người dùng có thể nạp bảng của mình hoặc mở dữ liệu đơn hàng và quy trình lọc mẫu. Intro dẫn qua bốn bước bằng nút Tiếp theo và Quay lại, với nút chạy mẫu đặt ngay trong hướng dẫn. Các lựa chọn mẫu, mục tiêu tùy chọn và nút chọn file có thể dùng bàn phím.
- Điều hướng giữ bốn chặng và thu thành thanh ngang trên màn hình hẹp. Workbench chia thành vùng công cụ và vùng canvas. Bảng xem trước và bộ kiểm tra bước nằm dưới canvas.
- Chặng kết quả hiển thị riêng mã lần chạy, số dòng giữ lại, số dòng bị loại, điểm chất lượng nguồn và điểm trên tập dòng giữ lại. Chặng xuất dùng một thẻ cho mỗi định dạng được phép.
- Chart mặc định đếm số dòng theo danh mục nếu có. Trục của histogram, scatter và time series chỉ nhận cột tương thích. Donut và nhóm chỉ cho đếm hoặc tổng. Bảng số liệu cho phép xem lại các giá trị thực sự được vẽ.
- Nếu chạy theo cột và bảng vượt 10.000 dòng đã kiểm chứng, biểu đồ hiện phạm vi 10.000 dòng đầu theo thứ tự nguồn. Dùng số liệu này để đọc đúng phạm vi đã tính. CSV/XLSX vẫn lấy toàn bộ run đã kiểm chứng.
- Dùng lại React Flow, DataGrid ảo hóa và Recharts của dự án. Intro vẽ bằng CSS và icon có sẵn. Biểu đồ tắt hiệu ứng vẽ lại và chỉ dựng bảng số liệu khi mở chi tiết.

## Cấu trúc frontend tham khảo

| Sản phẩm | Cách triển khai xác minh được |
|---|---|
| n8n | Editor Vue dùng Vue Flow và một gói design system chung. [Điểm vào editor](https://github.com/n8n-io/n8n/blob/master/packages/frontend/editor-ui/src/main.ts) |
| Mage.ai | Frontend React/Next.js có lệnh xuất bản tĩnh và Storybook cho component. [Manifest frontend](https://github.com/mage-ai/mage-ai/blob/master/mage_ai/frontend/package.json) |
| Dify.ai | Editor workflow dùng React Flow. Web app có gói component chung và lệnh phát triển với Next.js. [Workflow editor](https://github.com/langgenius/dify/blob/main/web/app/components/workflow-app/components/workflow-main.tsx) · [Manifest web](https://github.com/langgenius/dify/blob/main/web/package.json) |
| Windmill | Frontend Svelte, bộ công cụ SvelteKit và các component xuất riêng. [Manifest frontend](https://github.com/windmill-labs/windmill/blob/main/frontend/package.json) |
| Dagster | React/TypeScript gọi webserver GraphQL. Có thể phát triển webapp và dịch vụ GraphQL trên hai cổng riêng. [Hướng dẫn đóng góp](https://github.com/dagster-io/dagster/blob/master/docs/docs/about/contributing.md) · [Cấu trúc dự án](https://github.com/dagster-io/dagster/blob/master/CLAUDE.md) |
| Dataiku DSS | Tài liệu công khai mô tả dataset, recipe và Charts là các bề mặt của cùng một dự án. Framework nội bộ chưa được xác minh. [Flow](https://doc.dataiku.com/dss/latest/flow/visual-grammar.html) · [Charts](https://doc.dataiku.com/dss/latest/visualization/index.html) |
| Kestra | Vue, Pinia, Monaco Editor và Vue ECharts tách phần trạng thái, chỉnh flow và biểu đồ. [Manifest UI](https://github.com/kestra-io/kestra/blob/develop/ui/package.json) |
| Prefect | Gói UI v2 dùng React, Radix, TanStack Router, Query và Table. Đây là mã nguồn UI công khai. [Manifest UI](https://github.com/PrefectHQ/prefect/blob/main/ui-v2/package.json) |
| dbt Cloud | Studio IDE là bề mặt tích hợp editor SQL với các khu vực riêng cho kết quả, lệnh và lineage. Framework nội bộ chưa được xác minh. [Studio IDE](https://docs.getdbt.com/docs/platform/studio-ide/ide-user-interface) |
| Pipedream | Inspector nằm cạnh workflow và hiển thị đầu vào cùng log của sự kiện đang chọn. Framework nội bộ chưa được xác minh. [Inspect events](https://pipedream.com/docs/workflows/building-workflows/inspect) |

Frontend KNdataflow giữ một workspace React với trạng thái dữ liệu và worker ở cấp ứng dụng. Các màn hình có component riêng nhận dữ liệu và thao tác từ workspace. Giới hạn 80 danh mục và 10 chuỗi của biểu đồ nhóm được kiểm tra trong lúc tổng hợp để giữ bộ nhớ hữu hạn. Khi vượt giới hạn, ứng dụng vẫn báo số dòng hợp lệ để người dùng chọn phạm vi nhỏ hơn.

## Đối chiếu thiết kế sau khi chọn Kestra

Mọi giá trị màu của workspace lấy từ mã nguồn Kestra tại commit `133c53fec316`. CSS ánh xạ màu nền, chữ, viền, nút, trạng thái, modal, canvas và 10 màu chuỗi vào hai chế độ. Báo cáo HTML độc lập dùng cùng bảng màu sáng. Màu thương hiệu của nút chính ở bản nguồn này là `#631bf3`. Các màu dành cho chữ trạng thái dùng cấp màu có độ tương phản cao hơn trong chính bảng màu Kestra. [Bảng màu](https://github.com/kestra-io/kestra/blob/133c53fec31618303bd9de0a90bb3e0529af462d/ui/packages/design-system/src/assets/styles/ks-palette.css) · [Giao diện sáng](https://github.com/kestra-io/kestra/blob/133c53fec31618303bd9de0a90bb3e0529af462d/ui/packages/design-system/src/assets/styles/ks-theme-light.css) · [Giao diện tối](https://github.com/kestra-io/kestra/blob/133c53fec31618303bd9de0a90bb3e0529af462d/ui/packages/design-system/src/assets/styles/ks-theme-dark.css)

| Phần đã rà lại | Mẫu thực tế | Hành vi trong KNdataflow |
|---|---|---|
| Intro | Tour lần đầu dẫn tới chạy flow mẫu trong Kestra. [Hướng dẫn UI](https://kestra.io/docs/ui) · [Quickstart](https://kestra.io/docs/quickstart/index) | Bỏ banner gradient và sơ đồ minh họa tự thiết kế. Hướng dẫn có Tiếp theo, Quay lại và nút chạy quy trình mẫu. |
| Quy trình | Kestra có editor kéo thả, topology và cấu hình tác vụ. n8n kiểm tra dữ liệu đầu vào theo node. [Kestra Flows](https://kestra.io/docs/ui/flows) · [n8n UI mapper](https://docs.n8n.io/build/work-with-data/reference-data/use-the-ui-mapper) | Canvas, bảng kiểm tra bước và xem trước dùng cùng màu Kestra. Quy trình vẫn yêu cầu duyệt và kiểm chứng độc lập theo đặc tả của KNdataflow. |
| Lần chạy và đầu ra | Kestra có trang execution, log theo tác vụ và Input/Output. [Executions](https://kestra.io/docs/ui/executions) | Sau mỗi lượt kiểm chứng, ứng dụng mở nhật ký của lượt đó. Chọn một bước để lọc bảng tác động. Bảng đầu ra, bảng tổng hợp và biểu đồ nằm ở các tab riêng. |
| Biểu đồ | Kestra có form chọn cấu hình, phép tổng hợp và bộ lọc trên dashboard. Dataiku DSS dùng cột nhóm, histogram và scatter theo cặp biến. [Kestra Dashboards](https://kestra.io/docs/ui/dashboard) · [Dataiku Basic Charts](https://doc.dataiku.com/dss/latest/visualization/charts-basics.html) · [Dataiku Bivariate Analysis](https://doc.dataiku.com/dss/14/statistics/bivariate.html) | Giữ sáu họ biểu đồ theo DF-R07. Chuỗi hiển thị dùng bảng màu Kestra, với tối đa 10 chuỗi để mỗi chuỗi có màu riêng. |
| Tải kết quả | Kestra cho truy cập tệp ở Input/Output và tải CSV từ bảng dashboard. [Executions](https://kestra.io/docs/ui/executions) · [Dashboards](https://kestra.io/docs/ui/dashboard) | Có nút tải từ đầu trang kết quả. Màn hình xuất liệt kê các định dạng đủ điều kiện của chính lần chạy. |
