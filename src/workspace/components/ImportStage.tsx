import { useEffect, useRef, useState } from "react";
import { BUDGET_LIMITS, buildDiagnosticQuickFix } from "../../domain/index.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { formatDiagnosticTitle, tr } from "../i18n.ts";
import { OFFLINE_SAMPLES } from "../samples.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";
import { DataGrid } from "./DataGrid.tsx";

export interface ImportStageProps {
	ws: WorkspaceController;
}

export function ImportStage({ ws }: ImportStageProps) {
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const dropZoneRef = useRef<HTMLDivElement | null>(null);
	const importFileRef = useRef(ws.importFile);
	importFileRef.current = ws.importFile;
	const [dragOver, setDragOver] = useState(false);
	const [quickGoal, setQuickGoal] = useState(ws.promptText);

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
			if (file) void importFileRef.current(file);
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

	return (
		<div className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col gap-5">
			{/* Hero Summoning Dropzone + Offline Samples */}
			<section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
				<div
					ref={dropZoneRef}
					data-testid="import-dropzone"
					className="xl:col-span-5 rounded-2xl border-2 border-dashed p-5 flex flex-col justify-between gap-4 transition-all"
					style={{
						background: dragOver
							? "var(--color-accent-soft)"
							: "var(--color-surface)",
						borderColor: dragOver
							? "var(--color-secondary)"
							: "var(--color-border-hover)",
						boxShadow: "0 12px 32px -16px var(--color-glow)",
					}}
				>
					<div className="flex items-start gap-3.5">
						<div
							className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
							style={{
								background:
									"linear-gradient(135deg, var(--color-accent-soft), var(--color-secondary-soft))",
								border: "1px solid var(--color-border-hover)",
							}}
						>
							<ChibiGhostAvatar
								variant="logo"
								size={38}
								reducedMotion={ws.reducedMotion}
							/>
						</div>
						<div className="min-w-0">
							<div className="flex items-center gap-2 flex-wrap">
								<h1 className="text-[17px] font-extrabold m-0 tracking-tight">
									{tr(
										ws.locale,
										"Cổng Nạp Dữ Liệu Cục Bộ",
										"Local Arcane Data Portal",
									)}
								</h1>
								<span className="kn-pill kn-pill-mint">
									.XLSX · .CSV · .JSON
								</span>
							</div>
							<p
								className="text-[12.5px] mt-1 mb-0"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Kéo thả bảng tính, CSV lớn (DuckDB-WASM) hoặc JSON có cấu trúc. Mọi phân tích & chuẩn hóa chạy 100% trong trình duyệt.",
									"Drop spreadsheets, large CSVs (DuckDB-WASM), or nested JSON. Everything runs locally in your browser.",
								)}
							</p>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2.5">
						<input
							ref={fileInputRef}
							type="file"
							accept=".csv,.xlsx,.xls,.json"
							className="hidden"
							data-testid="file-upload-input"
							onChange={(e) => {
								const file = e.target.files?.[0];
								if (file) void ws.importFile(file);
								e.currentTarget.value = "";
							}}
						/>
						<button
							type="button"
							className="kn-btn kn-btn-primary"
							data-testid="choose-file-btn"
							onClick={() => fileInputRef.current?.click()}
						>
							<ArcaneIcon name="cauldron" size={16} />
							{tr(ws.locale, "Chọn tệp từ máy", "Choose Local File")}
						</button>
						{ws.descriptor ? (
							<button
								type="button"
								className="kn-btn"
								onClick={() => void ws.resetWorkspace()}
								data-testid="reset-workspace-btn"
							>
								{tr(ws.locale, "Làm mới phiên", "Reset Session")}
							</button>
						) : null}
					</div>
				</div>

				{/* 4 Curated Offline Samples */}
				<div className="xl:col-span-7 kn-surface p-4 flex flex-col gap-3">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<ArcaneIcon name="sparkles" size={18} />
							<h2 className="text-[13.5px] font-bold m-0">
								{tr(
									ws.locale,
									"Kho Dữ Liệu Mẫu Offline (Nhấn 1 lần để kiểm chứng)",
									"Offline Demo Vault (1-Click Verification)",
								)}
							</h2>
						</div>
						<span
							className="text-[11px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Không tải mạng", "Zero network")}
						</span>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						{OFFLINE_SAMPLES.map((sample) => {
							const active = ws.activeFileName === sample.fileName;
							return (
								<button
									key={sample.id}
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
									className="text-left p-3 rounded-xl border transition-all flex flex-col gap-1.5"
									style={{
										background: active
											? "var(--color-accent-soft)"
											: "var(--color-card)",
										borderColor: active
											? "var(--color-secondary)"
											: "var(--color-border)",
									}}
								>
									<div className="flex items-start justify-between gap-2 flex-wrap">
										<span className="font-bold text-[12.5px] leading-snug">
											{ws.locale === "vi" ? sample.titleVi : sample.titleEn}
										</span>
										<span className="kn-pill kn-pill-accent font-mono-code shrink-0 text-[10.5px]">
											{sample.badge}
										</span>
									</div>
									<p
										className="text-[11.5px] m-0 line-clamp-2"
										style={{ color: "var(--color-text-secondary)" }}
									>
										{ws.locale === "vi" ? sample.descVi : sample.descEn}
									</p>
								</button>
							);
						})}
					</div>
				</div>
			</section>

			{/* NEEDS_INPUT Resolution Drawer */}
			{ws.needsInput ? (
				<section
					data-testid="needs-input-panel"
					className="kn-card p-4 border-2 flex flex-col gap-3"
					style={{ borderColor: "var(--color-warning)" }}
				>
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<span className="kn-pill kn-pill-warn">NEEDS_INPUT</span>
							<h2 className="text-[14px] font-bold m-0">
								{tr(
									ws.locale,
									`Cần xác nhận cấu trúc cho ${ws.needsInput.file.name}`,
									`Structure selection needed for ${ws.needsInput.file.name}`,
								)}
							</h2>
						</div>
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							onClick={() => ws.setNeedsInput(null)}
						>
							✕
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
			) : null}

			{/* Stage 1 Results: Profile Health, Diagnostics, Quick NL Goal & Raw DataGrid */}
			{ws.descriptor ? (
				<>
					{/* Quick Goal Prompt -> Stage 2 Pipeline */}
					<section className="kn-card p-3.5 flex flex-col md:flex-row md:items-center gap-3">
						<div className="flex items-center gap-2 shrink-0">
							<span className="kn-pill kn-pill-mint">0-token local</span>
							<span className="font-bold text-[12.5px]">
								{tr(ws.locale, "Mục tiêu nhanh:", "Quick Intent:")}
							</span>
						</div>
						<input
							type="text"
							value={quickGoal}
							onChange={(e) => setQuickGoal(e.target.value)}
							data-testid="stage1-quick-goal-input"
							placeholder={tr(
								ws.locale,
								"Ví dụ: Xóa dòng trùng lặp, trim khoảng trắng, chuẩn hóa ngày...",
								"E.g. Remove duplicate rows, trim spaces, normalize dates...",
							)}
							className="flex-1 px-3 py-2 rounded-xl border text-[13px] min-w-0"
							style={{
								background: "var(--color-surface)",
								color: "var(--color-text)",
							}}
						/>
						<button
							type="button"
							className="kn-btn kn-btn-primary shrink-0"
							data-testid="stage1-apply-goal-btn"
							onClick={() => void onStage1GoalSubmit()}
						>
							<ArcaneIcon name="crystal-wand" size={15} />
							{tr(
								ws.locale,
								"Biên dịch sang Quy trình",
								"Compile into Pipeline",
							)}
						</button>
					</section>

					{/* Profiler Summary + Diagnostics */}
					<section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
						<div className="lg:col-span-4 kn-card p-4 flex flex-col gap-3">
							<div className="flex items-center justify-between">
								<h2 className="text-[13.5px] font-bold m-0">
									{tr(
										ws.locale,
										"Báo cáo Profiler Tại Máy",
										"Local Profiler Summary",
									)}
								</h2>
								<span className="kn-pill kn-pill-accent font-mono-code">
									{ws.engineMode}
								</span>
							</div>

							<div className="grid grid-cols-3 gap-2">
								<div
									className="p-2.5 rounded-xl border"
									style={{ background: "var(--color-surface)" }}
								>
									<div
										className="text-[11px]"
										style={{ color: "var(--color-text-secondary)" }}
									>
										{tr(ws.locale, "Sức khỏe", "Health")}
									</div>
									<div
										className="text-[20px] font-extrabold font-mono-code"
										style={{ color: "var(--color-secondary-ink)" }}
									>
										{ws.profileReport?.health.score !== null &&
										ws.profileReport?.health.score !== undefined
											? Math.round(ws.profileReport.health.score)
											: "—"}
									</div>
								</div>
								<div
									className="p-2.5 rounded-xl border"
									style={{ background: "var(--color-surface)" }}
								>
									<div
										className="text-[11px]"
										style={{ color: "var(--color-text-secondary)" }}
									>
										{tr(ws.locale, "Số dòng", "Rows")}
									</div>
									<div className="text-[20px] font-extrabold font-mono-code">
										{ws.descriptor.rowCount.toLocaleString()}
									</div>
								</div>
								<div
									className="p-2.5 rounded-xl border"
									style={{ background: "var(--color-surface)" }}
								>
									<div
										className="text-[11px]"
										style={{ color: "var(--color-text-secondary)" }}
									>
										{tr(ws.locale, "Cảnh báo", "Alerts")}
									</div>
									<div
										className="text-[20px] font-extrabold font-mono-code"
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
							</div>

							<div className="flex flex-wrap gap-1.5">
								{ws.descriptor.columns.map((col) => (
									<span
										key={col.columnId}
										className="kn-pill font-mono-code text-[11px]"
										title={`${col.displayLabel} (${col.inferredRole})`}
									>
										{col.displayLabel}:{" "}
										<strong style={{ color: "var(--color-accent-ink)" }}>
											{col.inferredType}
										</strong>
									</span>
								))}
							</div>
						</div>

						<div className="lg:col-span-8 kn-card p-4 flex flex-col gap-2.5">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<ChibiGhostAvatar
										variant="spirit"
										size={24}
										reducedMotion={ws.reducedMotion}
									/>
									<h2 className="text-[13.5px] font-bold m-0">
										{tr(
											ws.locale,
											"Chẩn đoán & Cơ hội Sửa Nhanh",
											"Diagnostics & Quick-Fix Opportunities",
										)}
									</h2>
								</div>
								<span
									className="text-[11.5px]"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{ws.profileReport
										? `${ws.profileReport.checkedCount} checked · ${ws.profileReport.excludedCount} excluded`
										: ""}
								</span>
							</div>

							{ws.allDiagnostics.length === 0 ? (
								<div
									className="p-4 rounded-xl border text-[12.5px]"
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
								<div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[168px] overflow-y-auto pr-1">
									{ws.allDiagnostics.map((diag, i) => {
										const fixStep = ws.descriptor
											? buildDiagnosticQuickFix(
													diag,
													ws.descriptor.columns,
													ws.policy,
													ws.plan.steps.length + i + 1,
												)
											: null;
										return (
											<div
												key={diag.id}
												data-testid={`diag-card-${diag.family}`}
												className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
												style={{ background: "var(--color-surface)" }}
											>
												<div className="min-w-0">
													<div className="flex items-center gap-1.5">
														<span
															className={`kn-pill font-mono-code ${
																diag.severity === "error"
																	? "kn-pill-error"
																	: "kn-pill-warn"
															}`}
														>
															{diag.family}:{diag.count}
														</span>
														{diag.columnId ? (
															<span
																className="text-[11px] font-mono-code truncate"
																style={{ color: "var(--color-text-secondary)" }}
															>
																{diag.columnId}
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
						</div>
					</section>

					{/* Raw Preview Virtualized Table with Chibi Ghost Alerts */}
					<section className="kn-surface p-3.5 flex flex-col gap-2.5 flex-1 min-h-[260px]">
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<div className="flex items-center gap-2">
								<h2 className="text-[13.5px] font-bold m-0">
									{tr(
										ws.locale,
										"Xem trước dữ liệu gốc",
										"Source Preview Grid",
									)}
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
								className="text-[11.5px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Nhấn vào Ma Chibi cạnh ô lỗi để xem chẩn đoán & thêm bước sửa",
									"Click any Chibi Ghost next to an error cell for details & quick fix",
								)}
							</span>
						</div>

						<DataGrid
							columns={ws.descriptor.columns}
							rows={ws.rawGrid.rows}
							columnProfiles={ws.profileReport?.columnProfiles}
							diagnostics={ws.allDiagnostics}
							locale={ws.locale}
							reducedMotion={ws.reducedMotion}
							maxHeight={330}
							onQuickFixColumn={(columnId, kind) => {
								const id = `fix_${kind}_${Date.now().toString().slice(-4)}`;
								if (kind === "trim" || kind === "sanitize_formula") {
									void ws.appendSteps(
										[
											{
												id,
												enabled: true,
												op: "trim_and_case",
												columnId,
												nfc: true,
												trim: true,
												collapseSpaces: true,
												casing: "none",
												locale: ws.locale === "vi" ? "vi-VN" : "en-US",
											},
										],
										true,
									);
								} else if (kind === "normalize_date") {
									void ws.appendSteps(
										[
											{
												id,
												enabled: true,
												op: "normalize_date",
												columnId,
												inputFormat: "DMY",
												onInvalid: "keep_and_flag",
											},
										],
										true,
									);
								} else if (kind === "parse_currency") {
									void ws.appendSteps(
										[
											{
												id,
												enabled: true,
												op: "parse_currency",
												columnId,
												locale: "en-US",
												currency: "USD",
												scale: 2,
												rounding: "half_up",
												onInvalid: "keep_and_flag",
											},
										],
										true,
									);
								}
							}}
						/>
					</section>
				</>
			) : (
				<section className="kn-surface p-8 flex flex-col items-center justify-center text-center gap-3 flex-1 min-h-[220px]">
					<ChibiGhostAvatar
						variant="floating"
						size={72}
						reducedMotion={ws.reducedMotion}
					/>
					<h2 className="text-[16px] font-bold m-0">
						{tr(
							ws.locale,
							"Chưa có tập dữ liệu nào được triệu hồi",
							"No dataset summoned yet",
						)}
					</h2>
					<p
						className="text-[12.5px] max-w-[480px] m-0"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(
							ws.locale,
							"Chọn một tệp .xlsx, .csv, .json từ máy hoặc bấm ngay bộ mẫu 1,250 dòng ở trên để khám phá quy trình làm sạch, Ma Chibi bắt lỗi và biểu đồ kết quả.",
							"Choose a local .xlsx, .csv, or .json file or click the 1,250-row sample above to inspect cleaning steps, Chibi Ghost anomaly beacons, and charts.",
						)}
					</p>
				</section>
			)}
		</div>
	);
}
