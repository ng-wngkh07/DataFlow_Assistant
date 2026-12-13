import {
	CheckCircle2,
	Download,
	FileCode2,
	FileJson,
	FileSpreadsheet,
	FileText,
	Play,
} from "lucide-react";
import type { ExportFormatId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ExportDashboardPanel } from "./ExportDashboardPanel.tsx";
import { LocalHistory } from "./LocalHistory.tsx";

export interface ExportStageProps {
	ws: WorkspaceController;
}

const FORMAT_CARDS: Array<{
	format: ExportFormatId;
	ext: string;
	titleVi: string;
	titleEn: string;
	descVi: string;
	descEn: string;
	badge: string;
}> = [
	{
		format: "xlsx",
		ext: ".XLSX",
		titleVi: "Bảng tính Excel",
		titleEn: "Verified Excel",
		descVi: "Xuất toàn bộ dòng sạch, giữ đúng mã văn bản có số 0 đứng đầu.",
		descEn: "All verified rows with leading-zero text IDs preserved.",
		badge: "Verified",
	},
	{
		format: "csv",
		ext: ".CSV",
		titleVi: "CSV UTF-8",
		titleEn: "Formula-Safe CSV",
		descVi: "Tệp CSV chuẩn UTF-8 và vô hiệu hóa chuỗi công thức nguy hiểm.",
		descEn: "UTF-8 CSV with spreadsheet formula-injection protection.",
		badge: "Formula-Safe",
	},
	{
		format: "json",
		ext: ".JSON",
		titleVi: "JSON Canonical",
		titleEn: "Canonical JSON",
		descVi: "Giữ nguyên cấu trúc và độ chính xác số lớn / định danh.",
		descEn: "Preserves canonical schema and large integer precision.",
		badge: "Schema Fidelity",
	},
	{
		format: "html",
		ext: ".HTML",
		titleVi: "Báo cáo Offline",
		titleEn: "Offline Report",
		descVi: "Trang báo cáo kèm biểu đồ, mở trực tiếp không cần Internet.",
		descEn: "Self-contained report with charts that opens offline.",
		badge: "Zero CDN",
	},
];

function FormatIcon({ format }: { format: ExportFormatId }) {
	if (format === "xlsx") return <FileSpreadsheet size={18} />;
	if (format === "csv") return <FileText size={18} />;
	if (format === "json") return <FileJson size={18} />;
	return <FileCode2 size={18} />;
}

export function ExportStage({ ws }: ExportStageProps) {
	const manifest = ws.manifest;
	const rawFmt = ws.descriptor?.format;
	const sourceFormat: ExportFormatId =
		rawFmt === "xlsx" || rawFmt === "json" || rawFmt === "html"
			? rawFmt
			: "csv";

	if (!manifest) {
		return (
			<div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
				<span
					className="w-12 h-12 rounded-2xl flex items-center justify-center"
					style={{
						background: "var(--color-accent-soft)",
						color: "var(--color-accent-ink)",
					}}
				>
					<Download size={24} />
				</span>
				<h2 className="text-[16px] font-bold m-0">
					{tr(
						ws.locale,
						"Hãy chạy kiểm chứng ở bước Làm sạch trước khi xuất",
						"Run Approve & Run on the Clean stage before exporting",
					)}
				</h2>
				<button
					type="button"
					className="kn-btn kn-btn-primary"
					onClick={() => ws.setStage("plan")}
				>
					<Play size={14} />
					{tr(ws.locale, "Quay về Làm sạch", "Return to Clean Stage")}
				</button>
			</div>
		);
	}

	const primaryCard =
		FORMAT_CARDS.find((c) => c.format === sourceFormat) ?? FORMAT_CARDS[0]!;
	const extraCards = FORMAT_CARDS.filter(
		(c) => c.format !== primaryCard.format,
	);
	const rejectedSteps = manifest.stepEffects.filter(
		(e) => e.removedRowCount > 0,
	);

	return (
		<div
			className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5"
			data-export-delivery="all"
			data-export-source-format={primaryCard.format}
		>
			<div className="max-w-7xl mx-auto w-full flex flex-col gap-5">
				{/* Summary Header */}
				<section className="kn-card p-4 flex items-center justify-between gap-4 flex-wrap">
					<div className="flex items-center gap-3">
						<span
							className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
							style={{
								background: "var(--color-success-soft)",
								color: "var(--color-success-ink)",
							}}
						>
							<CheckCircle2 size={20} />
						</span>
						<div>
							<h1 className="text-[16px] font-bold m-0">
								{tr(ws.locale, "Xuất Dữ Liệu Sạch", "Verified Export")}
							</h1>
							<span
								className="text-[12px] font-mono-code"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{manifest.runId}
							</span>
						</div>
					</div>

					<div className="flex items-center gap-2 flex-wrap">
						<span className="kn-pill kn-pill-success font-mono-code">
							Health{" "}
							{ws.profileReport?.health.score !== null &&
							ws.profileReport?.health.score !== undefined
								? Math.round(ws.profileReport.health.score)
								: "—"}{" "}
							→{" "}
							{manifest.healthAfterRetained.score !== null
								? Math.round(manifest.healthAfterRetained.score)
								: "—"}
						</span>
						<span className="kn-pill font-mono-code">
							{manifest.columns.length} cols ·{" "}
							{manifest.verifiedRowCount.toLocaleString()} rows
						</span>
					</div>
				</section>

				{/* Primary Source-Matched Format Card */}
				<section
					data-testid={`export-card-${primaryCard.format}`}
					data-export-role="primary"
					className="kn-card p-4 border-2 flex flex-col md:flex-row md:items-center justify-between gap-4"
					style={{
						borderColor: "var(--color-accent)",
						background: "var(--color-accent-soft)",
					}}
				>
					<div className="flex items-start gap-3 min-w-0">
						<span
							className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
							style={{
								background: "var(--color-accent)",
								color: "#ffffff",
							}}
						>
							<FormatIcon format={primaryCard.format} />
						</span>
						<div className="flex flex-col gap-1 min-w-0">
							<div className="flex items-center gap-2 flex-wrap">
								<span className="kn-pill kn-pill-mint">
									{tr(ws.locale, "Khớp định dạng gốc", "Matches Source")}
								</span>
								<span className="text-[16px] font-bold font-mono-code">
									{primaryCard.ext}
								</span>
								<span className="kn-pill kn-pill-accent">
									{primaryCard.badge}
								</span>
							</div>
							<div className="font-semibold text-[13.5px]">
								{ws.locale === "vi" ? primaryCard.titleVi : primaryCard.titleEn}
							</div>
							<p
								className="text-[12px] m-0"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{ws.locale === "vi" ? primaryCard.descVi : primaryCard.descEn}
							</p>
						</div>
					</div>

					<button
						type="button"
						disabled={
							!manifest.availableFormats.includes(primaryCard.format) ||
							Boolean(ws.busyLabel)
						}
						data-testid={`export-btn-${primaryCard.format}`}
						onClick={() => void ws.exportVerified(primaryCard.format)}
						className="kn-btn kn-btn-primary shrink-0 px-5 py-2.5"
					>
						<Download size={15} />
						{tr(
							ws.locale,
							`Tải tệp ${primaryCard.ext}`,
							`Download ${primaryCard.ext}`,
						)}
					</button>
				</section>

				{/* Supplementary Export Formats (Always visible immediately) */}
				<section
					data-testid="export-supplementary-formats"
					className="flex flex-col gap-2.5"
				>
					<span
						className="text-[12px] font-bold"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(ws.locale, "Các định dạng khác", "Other Export Formats")}
					</span>
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
						{extraCards.map((card) => {
							const allowed = manifest.availableFormats.includes(card.format);
							return (
								<div
									key={card.format}
									data-testid={`export-card-${card.format}`}
									data-export-role="supplementary"
									className="kn-card p-4 flex flex-col justify-between gap-3"
								>
									<div className="flex flex-col gap-1.5">
										<div className="flex items-center justify-between gap-2">
											<div className="flex items-center gap-2">
												<span style={{ color: "var(--color-accent-ink)" }}>
													<FormatIcon format={card.format} />
												</span>
												<span className="text-[15px] font-bold font-mono-code">
													{card.ext}
												</span>
											</div>
											<span className="kn-pill kn-pill-mint">{card.badge}</span>
										</div>
										<div className="font-semibold text-[13px]">
											{ws.locale === "vi" ? card.titleVi : card.titleEn}
										</div>
										<p
											className="text-[11.5px] m-0"
											style={{ color: "var(--color-text-secondary)" }}
										>
											{ws.locale === "vi" ? card.descVi : card.descEn}
										</p>
									</div>

									<button
										type="button"
										disabled={!allowed || Boolean(ws.busyLabel)}
										data-testid={`export-btn-${card.format}`}
										onClick={() => void ws.exportVerified(card.format)}
										className="kn-btn kn-btn-secondary w-full"
									>
										<Download size={14} />
										{tr(ws.locale, `Tải ${card.ext}`, `Download ${card.ext}`)}
									</button>
								</div>
							);
						})}
					</div>
				</section>

				{ws.plan.steps
					.filter(
						(s) =>
							s.enabled &&
							s.op === "extract_code_pattern" &&
							s.strategy.kind === "json_dict_array" &&
							manifest.columns.some((c) => c.derivedFromStepId === s.id) &&
							manifest.columns.some((c) => c.columnId === s.sourceColumnId),
					)
					.map((s) => (
						<button
							key={s.id}
							type="button"
							className="kn-btn self-start"
							data-testid={`export-genres-${s.id}`}
							onClick={() => void ws.exportVerified("csv", undefined, s.id)}
						>
							<Download size={14} />
							{tr(ws.locale, "Xuất bảng thể loại", "Export genre rows")} ·{" "}
							{s.id} (.csv)
						</button>
					))}

				<ExportDashboardPanel ws={ws} manifest={manifest} />

				{rejectedSteps.length > 0 ? (
					<section className="kn-surface p-4 flex flex-col gap-2.5">
						<h2 className="text-[13.5px] font-bold m-0">
							{tr(
								ws.locale,
								"Tải Các Dòng Bị Loại Theo Từng Bước (Split-Quarantine)",
								"Rejected Rows Exports (Split-Quarantine)",
							)}
						</h2>
						<div className="flex flex-wrap gap-2">
							{rejectedSteps.map((eff) => (
								<button
									key={eff.stepId}
									type="button"
									data-testid={`export-rejected-${eff.stepId}`}
									className="kn-btn kn-btn-warn"
									onClick={() => void ws.exportVerified("csv", eff.stepId)}
								>
									<Download size={13} />
									{eff.op} ({eff.stepId}) · -{eff.removedRowCount}{" "}
									{tr(ws.locale, "dòng bị loại", "rejected")}
								</button>
							))}
						</div>
					</section>
				) : null}

				{ws.lastExports.length > 0 ? (
					<section className="kn-surface p-4 flex flex-col gap-2">
						<h2 className="text-[13.5px] font-bold m-0">
							{tr(ws.locale, "Lịch sử tải trong phiên", "Session Export Log")}
						</h2>
						<div className="grid grid-cols-1 md:grid-cols-2 gap-2">
							{ws.lastExports.map((exp) => (
								<div
									key={`${exp.fileName}-${exp.timestampIso}`}
									data-testid={`export-log-${exp.format}`}
									className="kn-card-muted p-2.5 flex items-center justify-between gap-2 text-[12px]"
								>
									<span className="font-mono-code font-bold truncate">
										{exp.fileName}
									</span>
									<span className="kn-pill kn-pill-success font-mono-code shrink-0">
										{(
											exp.writtenDataRows ?? manifest.verifiedRowCount
										).toLocaleString()}{" "}
										rows · {(exp.byteLength / 1024).toFixed(1)} KB
									</span>
								</div>
							))}
						</div>
					</section>
				) : null}

				<LocalHistory ws={ws} />
			</div>
		</div>
	);
}
