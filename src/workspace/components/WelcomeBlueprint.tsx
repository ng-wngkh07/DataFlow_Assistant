import {
	ArrowRight,
	ChartNoAxesCombined,
	FileSpreadsheet,
	ListFilter,
	ScanLine,
} from "lucide-react";
import { useState } from "react";
import type { Locale } from "../i18n.ts";

const steps = [
	{
		icon: FileSpreadsheet,
		vi: "Nhập bảng",
		en: "Import",
		viDetails: "Mở 1.250 dòng đơn hàng mẫu ngay trong trình duyệt.",
		enDetails: "Open 1,250 sample order rows in your browser.",
	},
	{
		icon: ListFilter,
		vi: "Làm sạch",
		en: "Clean",
		viDetails: "Thêm bộ lọc để giữ các dòng có số thứ tự lớn hơn 50.",
		enDetails: "Add a filter to keep rows with sequence numbers above 50.",
	},
	{
		icon: ScanLine,
		vi: "Kiểm chứng",
		en: "Verify",
		viDetails:
			"Xem trước tác động, duyệt quy trình và kiểm chứng 1.200 dòng kết quả.",
		enDetails:
			"Preview the impact, approve the plan and verify its 1,200 remaining rows.",
	},
	{
		icon: ChartNoAxesCombined,
		vi: "Phân tích",
		en: "Analyze",
		viDetails: "Khám phá biểu đồ rồi tải bảng sạch hoặc báo cáo HTML.",
		enDetails: "Explore charts, then download the clean table or HTML report.",
	},
] as const;

export function WelcomeBlueprint({
	locale,
	busy,
	onRun,
}: {
	locale: Locale;
	busy: boolean;
	onRun: () => void;
}) {
	const [selected, setSelected] = useState(0);
	const vi = locale === "vi";
	const step = steps[selected] ?? steps[0];
	const StepIcon = step.icon;
	const lastStep = selected === steps.length - 1;

	return (
		<section
			className="df-card df-blueprint"
			aria-label={vi ? "Hướng dẫn chạy mẫu" : "Sample workflow guide"}
		>
			<div className="df-blueprint-header">
				<h2>{vi ? "Chạy quy trình đầu tiên" : "Run your first workflow"}</h2>
				<small aria-live="polite">
					{vi ? "Bước" : "Step"} {selected + 1}/{steps.length}
				</small>
			</div>
			<div className="df-blueprint-detail" aria-live="polite">
				<span className="df-blueprint-icon">
					<StepIcon size={18} aria-hidden="true" />
				</span>
				<div>
					<h3 className="font-semibold">{vi ? step.vi : step.en}</h3>
					<p>{vi ? step.viDetails : step.enDetails}</p>
				</div>
			</div>
			<div className="df-tour-actions">
				{selected > 0 && (
					<button
						type="button"
						className="df-btn-secondary df-action"
						onClick={() => setSelected(selected - 1)}
					>
						{vi ? "Quay lại" : "Back"}
					</button>
				)}
				{!lastStep && (
					<button
						type="button"
						className="df-btn-secondary df-action"
						onClick={() => setSelected(selected + 1)}
					>
						{vi ? "Tiếp theo" : "Next"}
					</button>
				)}
				<button
					type="button"
					className="df-btn-primary df-action df-tour-run"
					disabled={busy}
					onClick={onRun}
				>
					{vi ? "Thử quy trình mẫu" : "Try sample workflow"}
					<ArrowRight size={16} aria-hidden="true" />
				</button>
			</div>
		</section>
	);
}
