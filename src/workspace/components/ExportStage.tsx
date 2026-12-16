import {
	CheckCircle2,
	Database,
	Download,
	FileCode2,
	FileJson,
	FileSpreadsheet,
	FileText,
	Play,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import { useEffect } from "react";
import { rejectionReason } from "../../domain/rejection.ts";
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
	{
		format: "parquet",
		ext: ".PARQUET",
		titleVi: "Apache Parquet",
		titleEn: "Columnar Parquet",
		descVi: "Định dạng cột nén tốc độ cao cho DuckDB, Polars, Snowflake.",
		descEn: "Compressed columnar format for DuckDB, Polars & data warehouses.",
		badge: "Columnar",
	},
];

function FormatIcon({ format }: { format: ExportFormatId }) {
	if (format === "xlsx") return <FileSpreadsheet size={18} />;
	if (format === "csv") return <FileText size={18} />;
	if (format === "json") return <FileJson size={18} />;
	if (format === "parquet") return <Database size={18} />;
	return <FileCode2 size={18} />;
}

export function ExportStage({ ws }: ExportStageProps) {
	const refreshStudyBridgeHealth = ws.refreshStudyBridgeHealth;
	useEffect(() => {
		void refreshStudyBridgeHealth();
	}, [refreshStudyBridgeHealth]);

	const manifest = ws.manifest;
	const rawFmt = ws.descriptor?.format;
	const sourceFormat: ExportFormatId =
		rawFmt === "xlsx" ||
		rawFmt === "json" ||
		rawFmt === "html" ||
		rawFmt === "parquet"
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
				<label className="kn-surface flex items-center gap-2 p-3 text-sm">
					<input
						data-testid="require-ai"
						type="checkbox"
						checked={ws.requireAi}
						disabled={!!ws.busyLabel}
						onChange={(e) => ws.setRequireAi(e.target.checked)}
					/>
					{tr(
						ws.locale,
						"Chỉ xuất khi AI đã phân tích cấu trúc bảng và đề xuất biểu đồ cho lần chạy này. AI không xác minh từng ô.",
						"Require AI chart analysis of this run’s schema before export. AI does not verify individual cells.",
					)}
					{ws.requireAi && (
						<strong>
							{ws.aiApproved
								? tr(ws.locale, "Đã nhận phản hồi", "Response received")
								: tr(ws.locale, "Chờ AI", "Awaiting AI")}
						</strong>
					)}
				</label>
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
						<button
							type="button"
							data-testid="export-btn-sql"
							onClick={() => ws.exportSqlScript()}
							className="kn-btn kn-btn-sm kn-btn-secondary"
						>
							<FileCode2 size={14} />
							{tr(ws.locale, "Xuất SQL (.sql)", "Export SQL (.sql)")}
						</button>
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
								"Xuất ngoại lệ kèm lý do và cách sửa (VI / EN)",
								"Export rejected rows with reasons and fixes (VI / EN)",
							)}
						</h2>
						<div className="flex flex-wrap gap-2">
							{rejectedSteps.map((eff) => (
								<div
									key={eff.stepId}
									className="flex flex-col gap-2 items-start"
								>
									<p className="text-sm break-words">
										{rejectionReason(
											ws.plan.steps.find((s) => s.id === eff.stepId),
											manifest.columns,
											ws.locale,
										)}
									</p>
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
								</div>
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

				<section
					className="kn-card p-4 flex flex-col gap-3"
					data-testid="study-agent-enrichment-card"
				>
					<div className="flex items-start justify-between gap-3 flex-wrap">
						<div className="flex flex-col gap-1.5 max-w-2xl">
							<div className="flex items-center gap-2 flex-wrap">
								<span style={{ color: "var(--color-accent-ink)" }}>
									<Database size={16} />
								</span>
								<h2 className="text-[14px] font-bold m-0">
									{tr(
										ws.locale,
										"Nạp tri thức riêng tư cho Study Agent (Wave 3)",
										"Feed Private Enrichment to Study Agent (Wave 3)",
									)}
								</h2>
								<span className="kn-pill kn-pill-mint inline-flex items-center gap-1">
									<ShieldCheck size={12} />
									private_enrichment · non-citable
								</span>
								<span
									data-testid="study-bridge-status-pill"
									className={`kn-pill text-[11px] ${
										ws.studyBridgeHealth.status === "connected"
											? "kn-pill-success"
											: ws.studyBridgeHealth.status === "offline"
												? "kn-pill-warn"
												: ""
									}`}
								>
									{ws.studyBridgeHealth.status === "connected"
										? tr(
												ws.locale,
												`Đã kết nối · ${ws.studyBridgeHealth.recordCount ?? 0} bản ghi`,
												`Connected · ${ws.studyBridgeHealth.recordCount ?? 0} records`,
											)
										: ws.studyBridgeHealth.status === "offline"
											? tr(
													ws.locale,
													"Study Agent chưa bật",
													"Study Agent offline",
												)
											: tr(
													ws.locale,
													"Đang kiểm tra cầu nối...",
													"Checking bridge...",
												)}
								</span>
							</div>
							<p
								className="text-[12.5px] m-0"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Gửi tên tệp, tiêu đề cột, tóm tắt và tối đa 150 dòng mẫu đã kiểm chứng vào thư mục cách ly data/private_enrichment/ trên Study Agent để mở rộng câu trả lời nhưng tuyệt đối không hiển thị hoặc cho phép truy cập thành nguồn trích dẫn.",
									"Send file name, column labels, summary and up to 150 verified sample rows in Study Agent's isolated data/private_enrichment/ folder to expand answers without ever exposing or linking it as an accessible citation.",
								)}
							</p>
						</div>
						<div className="flex items-center gap-2 shrink-0">
							<button
								type="button"
								className="kn-btn kn-btn-sm"
								data-testid="check-study-bridge-btn"
								disabled={ws.studyBridgeHealth.status === "checking"}
								onClick={() => void ws.refreshStudyBridgeHealth()}
								title={tr(
									ws.locale,
									"Kiểm tra kết nối Study Agent",
									"Check Study Agent connection",
								)}
							>
								<RefreshCw size={13} />
								{tr(ws.locale, "Kiểm tra kết nối", "Check Bridge")}
							</button>
							<button
								type="button"
								className="kn-btn kn-btn-mint shrink-0"
								data-testid="sync-study-agent-btn"
								disabled={ws.studySyncState.status === "pending"}
								onClick={() => void ws.syncVerifiedToStudyAgent()}
							>
								<Database size={14} />
								{tr(
									ws.locale,
									"Gửi sang vùng riêng tư",
									"Sync Private Knowledge",
								)}
							</button>
						</div>
					</div>
					{ws.studySyncState.status !== "idle" ? (
						<div
							data-testid="study-sync-feedback"
							className="text-[12px] font-medium px-3 py-2 rounded-xl border"
							style={{
								background: "var(--color-card)",
								color:
									ws.studySyncState.status === "error"
										? "var(--color-danger)"
										: "var(--color-text)",
							}}
						>
							{ws.locale === "vi"
								? ws.studySyncState.messageVi
								: ws.studySyncState.messageEn}
						</div>
					) : null}
				</section>

				<LocalHistory ws={ws} />
			</div>
		</div>
	);
}
