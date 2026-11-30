import { useState } from "react";
import type { Locale } from "../i18n.ts";

export function WelcomeBlueprint({
	locale,
	onRun,
}: {
	locale: Locale;
	onRun: () => void;
}) {
	const [selected, setSelected] = useState(0);
	const steps =
		locale === "vi"
			? [
					["Nạp mẫu", "Mở dữ liệu đơn hàng có 1.250 dòng trên máy."],
					["Lọc", "Giữ các dòng có số thứ tự lớn hơn 50."],
					["Kiểm chứng", "Xem trước 1.200 dòng và duyệt trước khi chạy."],
					[
						"Tải kết quả",
						"Tải CSV, XLSX hoặc báo cáo HTML sau khi kiểm chứng.",
					],
				]
			: [
					["Load sample", "Open 1,250 sample orders locally."],
					["Filter", "Keep rows with sequence numbers greater than 50."],
					["Verify", "Preview 1,200 rows and approve the plan before running."],
					["Download", "Download CSV, XLSX or HTML after verification."],
				];
	return (
		<section
			className="df-card p-4 flex flex-col gap-3"
			aria-label={
				locale === "vi" ? "Sơ đồ quy trình mẫu" : "Sample workflow preview"
			}
			data-testid="blueprint-mini-dag"
		>
			<ol className="grid grid-cols-2 sm:grid-cols-4 gap-2">
				{steps.map(([label], index) => (
					<li key={label}>
						<button
							type="button"
							className="df-btn-secondary w-full px-2 py-2 rounded-md text-xs"
							aria-pressed={selected === index}
							onClick={() => setSelected(index)}
						>
							{label}
						</button>
					</li>
				))}
			</ol>
			<p className="text-xs">{steps[selected]?.[1]}</p>
			<button
				type="button"
				className="df-btn-primary self-start rounded-md px-3 py-2 text-xs"
				onClick={onRun}
			>
				{locale === "vi" ? "Chạy mẫu + Quy trình" : "Run Sample + Recipe"}
			</button>
		</section>
	);
}
