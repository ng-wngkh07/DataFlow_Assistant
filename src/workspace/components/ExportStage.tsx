import {
	ArrowDownToLine,
	Check,
	FileCode2,
	FileSpreadsheet,
	FileText,
} from "lucide-react";
import type { VerifiedRunManifest } from "../../domain/index.ts";
import type { Locale } from "../i18n.ts";

const formats = [
	{
		type: "csv",
		icon: FileText,
		title: "CSV",
		vi: "Bảng UTF-8 có BOM. Dùng XLSX để giữ mã có số 0 ở đầu khi mở trong Excel.",
		en: "UTF-8 table with BOM. Use XLSX to preserve leading zeros when opening in Excel.",
	},
	{
		type: "xlsx",
		icon: FileSpreadsheet,
		title: "Excel",
		vi: "Bảng chỉ chứa giá trị. Cột mã định danh được lưu dưới dạng văn bản.",
		en: "Values-only spreadsheet. Identifier columns are stored as text.",
	},
	{
		type: "html",
		icon: FileCode2,
		title: "HTML",
		vi: "Báo cáo ngoại tuyến gồm điểm chất lượng và nhật ký kiểm chứng.",
		en: "Offline report with quality scores and the verification log.",
	},
] as const;

interface ExportStageProps {
	locale: Locale;
	manifest: VerifiedRunManifest | null;
	log: readonly string[];
	busy: boolean;
	onExport: (format: (typeof formats)[number]["type"]) => void;
	onPlan: () => void;
}

export function ExportStage({
	locale,
	manifest,
	log,
	busy,
	onExport,
	onPlan,
}: ExportStageProps) {
	const vi = locale === "vi";
	return (
		<section className="flex flex-col gap-4">
			<header className="df-card df-dataset">
				<span className="df-upload-icon">
					<ArrowDownToLine size={22} aria-hidden="true" />
				</span>
				<div>
					<h1>{vi ? "Tải kết quả" : "Download results"}</h1>
					<p>
						{manifest
							? `${manifest.verifiedRowCount.toLocaleString(locale)} ${vi ? "dòng đã kiểm chứng" : "verified rows"} · ${manifest.runId}`
							: vi
								? "Hãy duyệt và chạy quy trình để kiểm chứng dữ liệu trước khi xuất."
								: "Approve and run your workflow to verify the data before exporting."}
					</p>
				</div>
				{!manifest && (
					<button type="button" className="df-control" onClick={onPlan}>
						{vi ? "Mở quy trình" : "Open workflow"}
					</button>
				)}
			</header>
			{manifest && (
				<div className="df-export-grid">
					{formats
						.filter(({ type }) => manifest.availableFormats.includes(type))
						.map(({ type, icon: Icon, title, vi: help, en }) => (
							<article className="df-card df-export-card" key={type}>
								<span className="df-upload-icon">
									<Icon size={21} aria-hidden="true" />
								</span>
								<h2>{title}</h2>
								<p>{vi ? help : en}</p>
								<button
									className="df-btn-primary df-action"
									type="button"
									data-testid={`btn-export-${type}`}
									disabled={busy}
									onClick={() => onExport(type)}
								>
									<ArrowDownToLine size={15} aria-hidden="true" />
									{vi ? "Tải" : "Download"} {type.toUpperCase()}
								</button>
							</article>
						))}
				</div>
			)}
			{log.length > 0 && (
				<section className="df-card df-export-history" data-testid="export-log">
					<h2>{vi ? "Tệp đã xuất trong phiên" : "Exports in this session"}</h2>
					<ul>
						{log.map((entry) => (
							<li key={entry}>
								<Check size={15} aria-hidden="true" />
								{entry}
							</li>
						))}
					</ul>
				</section>
			)}
		</section>
	);
}
