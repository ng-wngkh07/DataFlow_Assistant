import {
	AlertTriangle,
	ArrowRight,
	CheckCircle2,
	FileSpreadsheet,
	RotateCcw,
	Sparkles,
	UploadCloud,
	Wand2,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	BUDGET_LIMITS,
	buildDiagnosticQuickFix,
	UNIVERSAL_FILE_ACCEPT,
} from "../../domain/index.ts";
import { STUDY_BRIDGE_FILE_ACCEPT } from "../controller/study-agent-bridge.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { formatDiagnosticTitle, tr } from "../i18n.ts";
import { OFFLINE_SAMPLES } from "../samples.ts";
import { DataGrid } from "./DataGrid.tsx";

export interface ImportStageProps {
	ws: WorkspaceController;
}

export function ImportStage({ ws }: ImportStageProps) {
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const dropZoneRef = useRef<HTMLDivElement | null>(null);
	const importFileRef = useRef(ws.importFile);
	importFileRef.current = ws.importFile;
	const busyRef = useRef(Boolean(ws.busyLabel));
	busyRef.current = Boolean(ws.busyLabel);
	const [dragOver, setDragOver] = useState(false);
	const [quickGoal, setQuickGoal] = useState(ws.promptText);

	useEffect(() => {
		setQuickGoal(ws.promptText);
	}, [ws.promptText]);

	useEffect(() => {
		const el = dropZoneRef.current;
		if (!el) return;
		const onDragOver = (e: globalThis.DragEvent) => {
			e.preventDefault();
			setDragOver(true);
		};
		const onDragLeave = () => setDragOver(false);
		const onDrop = (e: globalThis.DragEvent) => {
			e.preventDefault();
			setDragOver(false);
			const file = e.dataTransfer?.files?.[0];
			if (file && !busyRef.current) void importFileRef.current(file);
		};
		el.addEventListener("dragover", onDragOver);
		el.addEventListener("dragleave", onDragLeave);
		el.addEventListener("drop", onDrop);
		return () => {
			el.removeEventListener("dragover", onDragOver);
			el.removeEventListener("dragleave", onDragLeave);
			el.removeEventListener("drop", onDrop);
		};
	}, []);

	const onStage1GoalSubmit = async () => {
		const parsed = ws.analyzePromptLocal(quickGoal);
		if (parsed && parsed.steps.length > 0) {
			await ws.appendSteps(parsed.steps, true);
		} else {
			ws.setPromptText(quickGoal);
			ws.setStage("plan");
		}
	};

	const hiddenFileInput = (
		<input
			ref={fileInputRef}
			type="file"
			accept={`${UNIVERSAL_FILE_ACCEPT},${STUDY_BRIDGE_FILE_ACCEPT}`}
			className="hidden"
			data-testid="file-upload-input"
			disabled={Boolean(ws.busyLabel)}
			onChange={(e) => {
				const file = e.target.files?.[0];
				if (file) void ws.importFile(file);
				e.currentTarget.value = "";
			}}
		/>
	);

	const needsInputPanel = ws.needsInput ? (
		<section
			data-testid="needs-input-panel"
			className="kn-card p-4 border-2 flex flex-col gap-3"
			style={{ borderColor: "var(--color-warning)" }}
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<span className="kn-pill kn-pill-warn">NEEDS_INPUT</span>
					<h2 className="text-[14px] font-bold m-0 truncate">
						{tr(
							ws.locale,
							`Cần xác nhận cấu trúc cho ${ws.needsInput.file.name}`,
							`Structure selection needed for ${ws.needsInput.file.name}`,
						)}
					</h2>
				</div>
				<button
					type="button"
					className="kn-btn kn-btn-sm kn-btn-ghost px-1.5"
					onClick={() => ws.setNeedsInput(null)}
					aria-label={tr(ws.locale, "Đóng", "Close")}
				>
					<X size={14} />
				</button>
			</div>

			<div className="flex flex-wrap gap-2">
				{ws.needsInput.sheetCandidates?.map((sheet) => (
					<button
						key={sheet}
						type="button"
						data-testid={`needs-input-sheet-${sheet}`}
						className="kn-btn kn-btn-mint"
						onClick={() => void ws.resolveNeedsInput({ sheetName: sheet })}
					>
						Sheet: {sheet}
					</button>
				))}

				{ws.needsInput.tableCandidates?.map((path) => (
					<button
						key={path}
						type="button"
						className="kn-btn kn-btn-mint font-mono-code"
						onClick={() => void ws.resolveNeedsInput({ tablePath: path })}
					>
						JSON Path: {path}
					</button>
				))}

				{ws.needsInput.nestedArrayOption ? (
					<button
						type="button"
						data-testid="needs-input-nested-json"
						className="kn-btn kn-btn-mint"
						onClick={() =>
							void ws.resolveNeedsInput({
								allowNestedArrayAsJsonText: true,
							})
						}
					>
						{tr(
							ws.locale,
							"Giữ mảng JSON lồng nhau dạng văn bản",
							"Keep Nested JSON Arrays as Scalar Text",
						)}
					</button>
				) : null}

				{ws.needsInput.format === "csv" ? (
					<>
						<button
							type="button"
							className="kn-btn kn-btn-mint"
							onClick={() =>
								void ws.resolveNeedsInput({
									delimiter: ",",
									hasHeader: true,
								})
							}
						>
							CSV (,) + Header
						</button>
						<button
							type="button"
							className="kn-btn"
							onClick={() =>
								void ws.resolveNeedsInput({
									delimiter: ";",
									hasHeader: true,
								})
							}
						>
							CSV (;) + Header
						</button>
						<button
							type="button"
							className="kn-btn"
							onClick={() =>
								void ws.resolveNeedsInput({
									delimiter: ",",
									hasHeader: false,
								})
							}
						>
							CSV (No Header)
						</button>
					</>
				) : null}
			</div>
		</section>
	) : null;

	// Empty Welcome Screen (Calm, Single-Column)
	if (!ws.descriptor) {
		return (
			<div className="flex-1 min-h-0 overflow-y-auto px-4 py-6 sm:py-8">
				{hiddenFileInput}
				<div className="max-w-4xl mx-auto w-full flex flex-col gap-6">
					{needsInputPanel}

					{ws.busyLabel ? (
						<div
							role="status"
							data-testid="import-progress"
							className="kn-surface flex items-center gap-3 p-4"
						>
							<span className="kn-pill kn-pill-accent shrink-0">
								<RotateCcw size={15} className="motion-safe:animate-spin" />
							</span>
							<div className="min-w-0">
								<div className="text-sm font-semibold truncate">
									{ws.busyLabel}
								</div>
								<div
									className="text-xs mt-1"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(
										ws.locale,
										"Lần đầu mở bảng lớn, trình duyệt có thể cần tải DuckDB. Hãy giữ thẻ này mở.",
										"Your browser may need to download DuckDB for the first large table. Keep this tab open.",
									)}
								</div>
							</div>
						</div>
					) : null}
					{/* Hero Dropzone */}
					<section
						ref={dropZoneRef}
						data-testid="import-dropzone"
						className="kn-surface p-6 sm:p-8 border-2 border-dashed flex flex-col items-center text-center gap-4 transition-colors"
						style={{
							background: dragOver
								? "var(--color-accent-soft)"
								: "var(--color-surface)",
							borderColor: dragOver
								? "var(--color-accent)"
								: "var(--color-border-hover)",
						}}
					>
						<span
							className="w-14 h-14 rounded-2xl flex items-center justify-center"
							style={{
								background: "var(--color-accent-soft)",
								color: "var(--color-accent-ink)",
							}}
						>
							<UploadCloud size={28} />
						</span>

						<div className="flex flex-col gap-1.5 max-w-lg">
							<h1 className="text-[20px] font-bold m-0 tracking-tight">
								{tr(
									ws.locale,
									"Chọn tệp để kiểm tra và làm sạch",
									"Choose a spreadsheet to inspect and clean",
								)}
							</h1>
							<p
								className="text-[13px] m-0"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Kéo thả CSV, TSV, Excel, JSON hoặc bảng văn bản. PDF và ảnh sẽ được gửi tới dịch vụ OCR trên máy chủ khi chọn tệp.",
									"Drop a CSV, TSV, Excel, JSON or text table. PDF and image files are sent to the server’s OCR service when selected.",
								)}
							</p>
						</div>

						<div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
							<button
								type="button"
								className="kn-btn kn-btn-primary px-5 py-2.5"
								data-testid="choose-file-btn"
								disabled={Boolean(ws.busyLabel)}
								onClick={() => fileInputRef.current?.click()}
							>
								<FileSpreadsheet size={16} />
								{tr(ws.locale, "Chọn tệp từ máy", "Choose File")}
							</button>
							<button
								type="button"
								className="kn-btn"
								onClick={ws.openOnboarding}
							>
								{tr(ws.locale, "Xem hướng dẫn 4 bước", "View 4-Step Guide")}
							</button>
						</div>
					</section>

					{/* 2x2 Sample Datasets */}
					<section className="flex flex-col gap-3">
						<div className="flex items-center justify-between gap-2">
							<h2 className="text-[14px] font-bold m-0">
								{tr(
									ws.locale,
									"Hoặc dùng thử ngay với dữ liệu mẫu",
									"Or try immediately with sample datasets",
								)}
							</h2>
							<span
								className="text-[12px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(ws.locale, "1 chạm nạp ngay", "1-click load")}
							</span>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
							{OFFLINE_SAMPLES.map((sample) => (
								<button
									key={sample.id}
									disabled={Boolean(ws.busyLabel)}
									type="button"
									data-testid={`sample-btn-${sample.id}`}
									onClick={() => {
										void ws.loadOfflineSample(sample.id).then((ok) => {
											if (ok) {
												setQuickGoal(
													ws.locale === "vi"
														? sample.defaultGoalVi
														: sample.defaultGoalEn,
												);
											}
										});
									}}
									className="kn-card p-4 text-left flex flex-col gap-2 hover:border-[color:var(--color-accent)] transition-colors"
								>
									<div className="flex items-center justify-between gap-2">
										<span className="font-bold text-[13.5px]">
											{ws.locale === "vi" ? sample.titleVi : sample.titleEn}
										</span>
										<span className="kn-pill kn-pill-accent font-mono-code text-[11px] shrink-0">
											{sample.format.toUpperCase()} · {sample.rowsHint}
										</span>
									</div>
									<p
										className="text-[12px] m-0 line-clamp-2"
										style={{ color: "var(--color-text-secondary)" }}
									>
										{ws.locale === "vi" ? sample.descVi : sample.descEn}
									</p>
								</button>
							))}
						</div>
					</section>
				</div>
			</div>
		);
	}

	// Loaded Dataset Overview
	const healthScore =
		ws.profileReport?.health.score !== null &&
		ws.profileReport?.health.score !== undefined
			? Math.round(ws.profileReport.health.score)
			: null;

	return (
		<div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
			{hiddenFileInput}
			<div className="max-w-7xl mx-auto w-full flex flex-col gap-4">
				{needsInputPanel}

				{/* KPI Summary Row + File Controls */}
				<section className="grid grid-cols-2 lg:grid-cols-5 gap-3 items-stretch">
					<div className="kn-card p-3.5 flex flex-col justify-between">
						<span
							className="text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Điểm sức khỏe", "Health Score")}
						</span>
						<div className="flex items-baseline gap-1 mt-1">
							<span
								className="text-[22px] font-bold font-mono-code"
								style={{
									color:
										healthScore === null
											? "var(--color-text)"
											: healthScore >= 85
												? "var(--color-success-ink)"
												: healthScore >= 65
													? "var(--color-warning-ink)"
													: "var(--color-error-ink)",
								}}
							>
								{healthScore ?? "—"}
							</span>
							<span
								className="text-[12px] font-mono-code"
								style={{ color: "var(--color-text-secondary)" }}
							>
								/100
							</span>
						</div>
					</div>

					<div className="kn-card p-3.5 flex flex-col justify-between">
						<span
							className="text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Số dòng", "Rows")}
						</span>
						<div className="text-[22px] font-bold font-mono-code mt-1">
							{ws.descriptor.rowCount.toLocaleString()}
						</div>
					</div>

					<div className="kn-card p-3.5 flex flex-col justify-between">
						<span
							className="text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Số cột", "Columns")}
						</span>
						<div className="text-[22px] font-bold font-mono-code mt-1">
							{ws.descriptor.columns.length}
						</div>
					</div>

					<div className="kn-card p-3.5 flex flex-col justify-between">
						<span
							className="text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Cảnh báo phát hiện", "Detected Alerts")}
						</span>
						<div
							className="text-[22px] font-bold font-mono-code mt-1"
							style={{
								color:
									ws.allDiagnostics.length > 0
										? "var(--color-warning-ink)"
										: "var(--color-success-ink)",
							}}
						>
							{ws.allDiagnostics.length}
						</div>
					</div>

					<div className="kn-card p-3.5 col-span-2 lg:col-span-1 flex flex-col justify-between gap-2">
						<button
							type="button"
							className="kn-btn kn-btn-sm w-full"
							data-testid="choose-file-btn"
							disabled={Boolean(ws.busyLabel)}
							onClick={() => fileInputRef.current?.click()}
						>
							<UploadCloud size={13} />
							{tr(ws.locale, "Chọn tệp khác", "Replace File")}
						</button>
						<button
							type="button"
							className="kn-btn kn-btn-sm kn-btn-ghost w-full"
							onClick={() => void ws.resetWorkspace()}
							data-testid="reset-workspace-btn"
						>
							<RotateCcw size={13} />
							{tr(ws.locale, "Làm mới phiên", "Reset Session")}
						</button>
					</div>
				</section>

				{/* Quick Natural Language Goal Bar */}
				<section className="kn-card p-3.5 flex flex-col md:flex-row md:items-center gap-2.5">
					<div className="flex items-center gap-2 shrink-0">
						<Sparkles
							size={16}
							style={{ color: "var(--color-secondary-ink)" }}
						/>
						<span className="font-semibold text-[13px]">
							{tr(ws.locale, "Mục tiêu làm sạch nhanh:", "Quick Clean Goal:")}
						</span>
					</div>
					<input
						type="text"
						value={quickGoal}
						onChange={(e) => setQuickGoal(e.target.value)}
						data-testid="stage1-quick-goal-input"
						placeholder={tr(
							ws.locale,
							"Ví dụ: Xóa dòng trùng theo id, cắt khoảng trắng, chuẩn hóa ngày...",
							"E.g. Remove duplicates by id, trim whitespace, normalize dates...",
						)}
						className="kn-input flex-1 min-w-0"
					/>
					<button
						type="button"
						className="kn-btn kn-btn-primary shrink-0"
						data-testid="stage1-apply-goal-btn"
						onClick={() => void onStage1GoalSubmit()}
					>
						<Wand2 size={14} />
						{tr(ws.locale, "Tạo quy trình", "Create Plan")}
						<ArrowRight size={14} />
					</button>
				</section>

				{/* Diagnostics Summary */}
				<section className="kn-card p-4 flex flex-col gap-3">
					<div className="flex items-center justify-between gap-2 flex-wrap">
						<div className="flex items-center gap-2">
							{ws.allDiagnostics.length > 0 ? (
								<AlertTriangle
									size={16}
									style={{ color: "var(--color-warning-ink)" }}
								/>
							) : (
								<CheckCircle2
									size={16}
									style={{ color: "var(--color-success-ink)" }}
								/>
							)}
							<h2 className="text-[13.5px] font-bold m-0">
								{tr(
									ws.locale,
									"Chẩn đoán tự động & Sửa nhanh 1 chạm",
									"Automated Diagnostics & 1-Click Fixes",
								)}
							</h2>
						</div>
						<span className="kn-pill font-mono-code text-[11px]">
							{ws.engineMode}
						</span>
					</div>

					{ws.allDiagnostics.length === 0 ? (
						<div
							className="p-3 rounded-lg border text-[12.5px]"
							style={{
								background: "var(--color-success-soft)",
								color: "var(--color-success-ink)",
							}}
						>
							{tr(
								ws.locale,
								"Không phát hiện cảnh báo nghiêm trọng ở dữ liệu nguồn.",
								"No critical anomalies detected on source import.",
							)}
						</div>
					) : (
						<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[180px] overflow-y-auto pr-1">
							{ws.allDiagnostics.map((diag, i) => {
								const fixStep = ws.descriptor
									? buildDiagnosticQuickFix(
											diag,
											ws.descriptor.columns,
											ws.policy,
											ws.plan.steps.length + i + 1,
											ws.rawGrid.rows,
										)
									: null;
								const colObj = ws.descriptor?.columns.find(
									(c) => c.columnId === diag.columnId,
								);
								return (
									<div
										key={diag.id}
										data-testid={`diag-card-${diag.family}`}
										className="kn-card-muted p-2.5 flex items-center justify-between gap-2"
									>
										<div className="min-w-0">
											<div className="flex items-center gap-1.5">
												<span
													className={`kn-pill font-mono-code text-[11px] ${
														diag.severity === "error"
															? "kn-pill-error"
															: "kn-pill-warn"
													}`}
												>
													{diag.family} · {diag.count}
												</span>
												{colObj ? (
													<span
														className="text-[11px] font-mono-code truncate"
														style={{ color: "var(--color-text-secondary)" }}
													>
														{colObj.displayLabel}
													</span>
												) : null}
											</div>
											<div className="text-[12px] font-semibold mt-1 truncate">
												{formatDiagnosticTitle(diag, ws.locale)}
											</div>
										</div>

										{fixStep ? (
											<button
												type="button"
												className="kn-btn kn-btn-mint kn-btn-sm shrink-0"
												onClick={() => void ws.appendSteps([fixStep], true)}
											>
												{tr(ws.locale, "Sửa ngay", "Fix")}
											</button>
										) : null}
									</div>
								);
							})}
						</div>
					)}
				</section>

				{/* Full-Width Source Data Preview */}
				<section
					className="kn-surface p-4 flex flex-col gap-3"
					aria-busy={ws.rawGrid.loading}
					inert={
						ws.rawGrid.loading || (!ws.profileReport && Boolean(ws.busyLabel))
					}
				>
					<div className="flex items-center justify-between gap-2 flex-wrap">
						<div className="flex items-center gap-2">
							<h2 className="text-[14px] font-bold m-0">
								{tr(ws.locale, "Xem trước dữ liệu gốc", "Source Data Preview")}
							</h2>
							<span className="kn-pill font-mono-code">
								{ws.rawGrid.rows.length.toLocaleString()} /{" "}
								{ws.rawGrid.total.toLocaleString()}{" "}
								{tr(ws.locale, "dòng", "rows")} ·{" "}
								{tr(
									ws.locale,
									`Tối đa ${BUDGET_LIMITS.maxPreviewRows}`,
									`Cap ${BUDGET_LIMITS.maxPreviewRows}`,
								)}
							</span>
						</div>
						<span
							className="text-[12px]"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(
								ws.locale,
								"Bấm biểu tượng cảnh báo trong ô để xem lỗi & sửa nhanh",
								"Click any highlighted cell icon to inspect & quick-fix",
							)}
						</span>
					</div>

					<DataGrid
						columns={ws.descriptor.columns}
						rows={ws.rawGrid.rows}
						columnProfiles={ws.profileReport?.columnProfiles}
						diagnostics={ws.allDiagnostics}
						totalRowCount={ws.rawGrid.total}
						onServerSearch={ws.searchRawRows}
						locale={ws.locale}
						maxHeight={380}
						onQuickFixColumn={(columnId, kind, cellValue) => {
							void ws.applyGridQuickAction(columnId, kind, cellValue, true);
						}}
						onColumnQuickAction={(columnId, action) => {
							void ws.applyGridQuickAction(columnId, action, undefined, true);
						}}
					/>
				</section>

				{/* Batch Multi-File Runner */}
				<details className="kn-surface p-4" data-testid="batch-runner-panel">
					<summary className="cursor-pointer font-bold text-[13px] flex items-center justify-between gap-2 select-none">
						<span>
							{tr(
								ws.locale,
								"Chạy quy trình hàng loạt nhiều file cùng cấu trúc",
								"Batch Multi-File Runner (Apply Current Pipeline)",
							)}
						</span>
						<span
							className="text-[11px] font-mono-code font-normal"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{ws.batchResults.length > 0
								? `${ws.batchResults.length} files`
								: tr(ws.locale, "Mở rộng", "Expand")}
						</span>
					</summary>
					<div className="mt-3 flex flex-col gap-2.5">
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<span
								className="text-[12px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									`Chọn nhiều tệp (.CSV, .XLSX, .NDJSON, .XML, .YAML...) để chạy theo quy trình ${ws.plan.steps.length} bước hiện tại.`,
									`Select multiple files to process using the current ${ws.plan.steps.length}-step pipeline.`,
								)}
							</span>
							<label className="kn-btn kn-btn-sm kn-btn-primary cursor-pointer">
								<input
									type="file"
									multiple
									accept={UNIVERSAL_FILE_ACCEPT}
									data-testid="batch-files-input"
									className="hidden"
									disabled={ws.batchRunning}
									onChange={(e) => {
										const list = Array.from(e.target.files ?? []);
										if (list.length > 0) void ws.runBatchFiles(list);
										e.currentTarget.value = "";
									}}
								/>
								{ws.batchRunning
									? tr(ws.locale, "Đang chạy...", "Running...")
									: tr(
											ws.locale,
											"Chọn nhiều file & Chạy",
											"Select Files & Run",
										)}
							</label>
						</div>

						{ws.batchResults.length > 0 ? (
							<div className="flex flex-col gap-1.5">
								{ws.batchResults.map((item, idx) => (
									<div
										key={item.id}
										className="kn-card-muted p-2 flex items-center justify-between gap-2 flex-wrap text-[12px]"
									>
										<div className="min-w-0">
											<span className="font-semibold">{item.filename}</span>{" "}
											<span className="kn-pill font-mono-code text-[10.5px]">
												{item.format.toUpperCase()}
											</span>
											<div
												className="text-[11px] font-mono-code"
												style={{ color: "var(--color-text-secondary)" }}
											>
												{item.status === "ok"
													? `${item.inputRows} → ${item.outputRows} rows · Health ${item.healthAfter ?? "—"} · Alerts ${item.threatsDetected}`
													: `Error: ${item.error}`}
											</div>
										</div>
										{item.cleanCsvBytes ? (
											<button
												type="button"
												className="kn-btn kn-btn-sm kn-btn-mint"
												onClick={() => ws.downloadBatchCsv(idx)}
											>
												CSV
											</button>
										) : null}
									</div>
								))}
							</div>
						) : null}
					</div>
				</details>
			</div>
		</div>
	);
}
