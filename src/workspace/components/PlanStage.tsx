import {
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	Columns3,
	GitBranch,
	Power,
	Redo2,
	Table2,
	Undo2,
	UploadCloud,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { BUDGET_LIMITS, describeStepHuman } from "../../domain/index.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { DataGrid } from "./DataGrid.tsx";
import { NodeInspectorDrawer } from "./NodeInspectorDrawer.tsx";
import { PlanFlowCanvas } from "./PlanFlowCanvas.tsx";
import { SuggestionHub } from "./SuggestionHub.tsx";

export interface PlanStageProps {
	ws: WorkspaceController;
}

export function PlanStage({ ws }: PlanStageProps) {
	const [advisorCollapsed, setAdvisorCollapsed] = useState(false);
	const [rightView, setRightView] = useState<"table" | "graph">("table");
	const [onlyAnomalies, setOnlyAnomalies] = useState(false);
	const [colPickerOpen, setColPickerOpen] = useState(false);

	const activeColumns = useMemo(
		() => ws.previewReport?.columns ?? ws.descriptor?.columns ?? [],
		[ws.previewReport, ws.descriptor],
	);
	const [visibleColIds, setVisibleColIds] = useState<string[]>(() =>
		activeColumns.map((c) => c.columnId),
	);

	useEffect(() => {
		setVisibleColIds(activeColumns.map((c) => c.columnId));
	}, [activeColumns]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey)) return;
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
			if (e.key.toLowerCase() === "z") {
				e.preventDefault();
				if (e.shiftKey) {
					if (ws.canRedo) void ws.redoPlan();
				} else if (ws.canUndo) {
					void ws.undoPlan();
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [ws]);

	const impactSummary = useMemo(() => {
		const effects = ws.previewReport?.stepEffects ?? [];
		return effects.reduce(
			(acc, eff) => {
				acc.modified += eff.modifiedCellCount;
				acc.removed += eff.removedRowCount;
				acc.flagged += eff.flaggedCellCount;
				return acc;
			},
			{ modified: 0, removed: 0, flagged: 0 },
		);
	}, [ws.previewReport]);

	if (!ws.descriptor) {
		return (
			<div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
				<span
					className="w-12 h-12 rounded-2xl flex items-center justify-center"
					style={{
						background: "var(--color-accent-soft)",
						color: "var(--color-accent-ink)",
					}}
				>
					<UploadCloud size={24} />
				</span>
				<h2 className="text-[16px] font-bold m-0">
					{tr(
						ws.locale,
						"Hãy nạp dữ liệu ở bước Nhập dữ liệu trước",
						"Import a dataset in the Import stage first",
					)}
				</h2>
				<button
					type="button"
					className="kn-btn kn-btn-primary"
					onClick={() => ws.setStage("import")}
				>
					{tr(ws.locale, "Quay về Nhập dữ liệu", "Go to Import")}
				</button>
			</div>
		);
	}

	const sourceTotal = ws.descriptor.rowCount;
	const projectedTotal = ws.previewReport?.outputRowCount ?? sourceTotal;
	const previewRows =
		ws.previewReport && ws.previewReport.sampleRows.length > 0
			? ws.previewReport.sampleRows
			: ws.rawGrid.rows;
	const shownCap = Math.min(
		BUDGET_LIMITS.maxPreviewRows,
		Math.max(previewRows.length, projectedTotal),
	);

	return (
		<div className="flex-1 min-h-0 flex flex-col lg:flex-row p-3 gap-3 overflow-y-auto lg:overflow-hidden">
			{/* Left Cleaning Tools Workbench */}
			<SuggestionHub
				ws={ws}
				collapsed={advisorCollapsed}
				onToggleCollapse={() => setAdvisorCollapsed((v) => !v)}
			/>

			{/* Right Primary Workspace: Applied Steps + Table-First Live Preview (or Flow Graph) */}
			<div className="flex-1 min-w-0 min-h-[420px] lg:min-h-0 flex flex-col gap-2.5 overflow-hidden">
				{/* Applied Steps & View Switcher Strip */}
				<div
					className="kn-surface px-3.5 py-2.5 flex flex-col gap-2 shrink-0"
					data-testid="plan-stage-controls"
				>
					<div className="flex items-center justify-between gap-2 flex-wrap">
						<div className="flex items-center gap-2 flex-wrap">
							<span className="kn-pill font-mono-code">
								{ws.plan.steps.length} {tr(ws.locale, "bước xử lý", "steps")}
							</span>
							<span
								className="kn-pill kn-pill-mint font-mono-code"
								data-testid="preview-row-counter-badge"
							>
								{projectedTotal.toLocaleString()} /{" "}
								{sourceTotal.toLocaleString()} {tr(ws.locale, "dòng", "rows")}
							</span>
							{ws.plan.steps.length > 0 ? (
								<span
									className="kn-pill font-mono-code"
									data-testid="plan-impact-summary"
									style={{ color: "var(--color-text-secondary)" }}
								>
									~{impactSummary.modified.toLocaleString()}{" "}
									{tr(ws.locale, "ô sửa", "modified")} · -
									{impactSummary.removed.toLocaleString()}{" "}
									{tr(ws.locale, "dòng lọc", "removed")}
									{impactSummary.flagged > 0
										? ` · ${impactSummary.flagged.toLocaleString()} ${tr(ws.locale, "gắn cờ", "flagged")}`
										: ""}
								</span>
							) : null}
							{ws.allDiagnostics.length > 0 ? (
								<span className="kn-pill kn-pill-warn">
									<AlertTriangle size={12} />
									{ws.allDiagnostics.length}{" "}
									{tr(ws.locale, "cảnh báo", "warnings")}
								</span>
							) : null}
							<div className="inline-flex items-center gap-1 ml-1">
								<button
									type="button"
									className="kn-btn kn-btn-sm kn-btn-ghost px-2"
									data-testid="plan-undo-btn"
									disabled={!ws.canUndo}
									title={tr(
										ws.locale,
										"Hoàn tác (Ctrl/Cmd+Z)",
										"Undo (Ctrl/Cmd+Z)",
									)}
									aria-label={tr(ws.locale, "Hoàn tác", "Undo")}
									onClick={() => void ws.undoPlan()}
								>
									<Undo2 size={13} />
								</button>
								<button
									type="button"
									className="kn-btn kn-btn-sm kn-btn-ghost px-2"
									data-testid="plan-redo-btn"
									disabled={!ws.canRedo}
									title={tr(
										ws.locale,
										"Làm lại (Ctrl/Cmd+Shift+Z)",
										"Redo (Ctrl/Cmd+Shift+Z)",
									)}
									aria-label={tr(ws.locale, "Làm lại", "Redo")}
									onClick={() => void ws.redoPlan()}
								>
									<Redo2 size={13} />
								</button>
							</div>
						</div>

						{/* Segmented Switcher: Table Preview (default) vs Flow Graph */}
						<fieldset
							className="inline-flex rounded-lg p-0.5 border m-0 min-w-0"
							style={{ background: "var(--color-card)" }}
							aria-label={tr(ws.locale, "Chế độ hiển thị", "View mode")}
						>
							<button
								type="button"
								className="px-2.5 py-1 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5"
								onClick={() => setRightView("table")}
								style={{
									background:
										rightView === "table"
											? "var(--color-surface)"
											: "transparent",
									color:
										rightView === "table"
											? "var(--color-accent-ink)"
											: "var(--color-text-secondary)",
									boxShadow:
										rightView === "table"
											? "0 1px 2px var(--color-shadow)"
											: "none",
								}}
							>
								<Table2 size={13} />
								{tr(ws.locale, "Bảng xem trước", "Preview Table")}
							</button>
							<button
								type="button"
								className="px-2.5 py-1 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5"
								data-testid="toggle-flow-canvas-btn"
								aria-expanded={rightView === "graph"}
								onClick={() =>
									setRightView((v) => (v === "graph" ? "table" : "graph"))
								}
								style={{
									background:
										rightView === "graph"
											? "var(--color-surface)"
											: "transparent",
									color:
										rightView === "graph"
											? "var(--color-accent-ink)"
											: "var(--color-text-secondary)",
									boxShadow:
										rightView === "graph"
											? "0 1px 2px var(--color-shadow)"
											: "none",
								}}
							>
								<GitBranch size={13} />
								{tr(ws.locale, "Sơ đồ luồng", "Flow Graph")}
							</button>
						</fieldset>
					</div>

					{/* Power Query-style Applied Step Pills */}
					{ws.plan.steps.length > 0 ? (
						<div
							className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
							data-testid="applied-steps-strip"
						>
							<span
								className="text-[11px] font-semibold shrink-0 mr-1"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(ws.locale, "Các bước:", "Steps:")}
							</span>
							{ws.plan.steps.map((step, idx) => {
								const info = describeStepHuman(step, activeColumns, ws.locale);
								const enabled = step.enabled !== false;
								return (
									<div
										key={step.id}
										className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-lg border text-[11.5px] shrink-0"
										style={{
											background: enabled
												? "var(--color-card)"
												: "var(--color-surface)",
											opacity: enabled ? 1 : 0.6,
										}}
									>
										<button
											type="button"
											onClick={() => void ws.inspectNode(step.id, true)}
											className="font-semibold bg-transparent border-0 p-0 text-left hover:underline max-w-[180px] truncate"
											title={info.subtitle}
										>
											{idx + 1}. {info.title}
										</button>
										<button
											type="button"
											className="p-0.5 rounded bg-transparent border-0 opacity-70 hover:opacity-100"
											title={tr(ws.locale, "Bật/tắt bước", "Toggle step")}
											aria-label={tr(ws.locale, "Bật/tắt bước", "Toggle step")}
											onClick={() => void ws.toggleStepEnabled(step.id)}
										>
											<Power size={11} />
										</button>
										<button
											type="button"
											className="p-0.5 rounded bg-transparent border-0 opacity-70 hover:opacity-100 disabled:opacity-30"
											disabled={idx === 0}
											title={tr(ws.locale, "Đưa lên trước", "Move up")}
											aria-label={tr(ws.locale, "Đưa lên trước", "Move up")}
											onClick={() => void ws.moveStep(step.id, -1)}
										>
											<ArrowUp size={11} />
										</button>
										<button
											type="button"
											className="p-0.5 rounded bg-transparent border-0 opacity-70 hover:opacity-100 disabled:opacity-30"
											disabled={idx === ws.plan.steps.length - 1}
											title={tr(ws.locale, "Đưa xuống sau", "Move down")}
											aria-label={tr(ws.locale, "Đưa xuống sau", "Move down")}
											onClick={() => void ws.moveStep(step.id, 1)}
										>
											<ArrowDown size={11} />
										</button>
										<button
											type="button"
											className="p-0.5 rounded bg-transparent border-0 opacity-75 hover:opacity-100"
											style={{ color: "var(--color-error-ink)" }}
											title={tr(ws.locale, "Xóa bước", "Remove step")}
											aria-label={tr(ws.locale, "Xóa bước", "Remove step")}
											onClick={() => void ws.removeStep(step.id)}
										>
											<X size={11} />
										</button>
									</div>
								);
							})}
						</div>
					) : null}
				</div>

				{/* Main View: Table Preview (default) OR Flow Graph */}
				{rightView === "table" ? (
					<section
						data-testid="preview-table-panel"
						className="kn-surface flex-1 min-h-0 flex flex-col overflow-hidden"
					>
						<div className="px-3.5 py-2 border-b flex items-center justify-between gap-2 flex-wrap">
							<div className="flex items-center gap-2 flex-wrap">
								<span className="font-bold text-[13px]">
									{tr(
										ws.locale,
										"Bảng xem trước kết quả làm sạch",
										"Live Cleaning Preview",
									)}
								</span>
								<span
									className="kn-pill kn-pill-mint font-mono-code"
									data-testid="preview-row-counter"
								>
									{projectedTotal.toLocaleString()} /{" "}
									{sourceTotal.toLocaleString()} {tr(ws.locale, "dòng", "rows")}{" "}
									·{" "}
									{tr(
										ws.locale,
										`Hiển thị ${shownCap.toLocaleString()}`,
										`Showing ${shownCap.toLocaleString()}`,
									)}
								</span>
							</div>

							<div className="flex items-center gap-2 relative">
								<button
									type="button"
									className={`kn-btn kn-btn-sm ${onlyAnomalies ? "kn-btn-warn" : ""}`}
									onClick={() => setOnlyAnomalies((v) => !v)}
									data-testid="filter-anomalies-btn"
								>
									<AlertTriangle size={13} />
									{tr(ws.locale, "Chỉ hiện dòng có lỗi", "Only Anomalies")}
								</button>

								<div className="relative">
									<button
										type="button"
										className="kn-btn kn-btn-sm"
										onClick={() => setColPickerOpen((v) => !v)}
										data-testid="visible-columns-btn"
									>
										<Columns3 size={13} />
										{tr(ws.locale, "Cột", "Columns")} ({visibleColIds.length}/
										{activeColumns.length})
									</button>

									{colPickerOpen ? (
										<div
											className="absolute right-0 top-9 z-40 w-[230px] p-2.5 rounded-xl border shadow-xl flex flex-col gap-1 max-h-[240px] overflow-y-auto"
											style={{
												background: "var(--color-surface)",
												boxShadow: "0 10px 25px var(--color-shadow)",
											}}
										>
											{activeColumns.map((col) => {
												const checked = visibleColIds.includes(col.columnId);
												return (
													<label
														key={col.columnId}
														className="flex items-center gap-2 text-[12px] cursor-pointer py-0.5"
													>
														<input
															type="checkbox"
															checked={checked}
															onChange={(e) => {
																if (e.target.checked) {
																	setVisibleColIds((prev) => [
																		...prev,
																		col.columnId,
																	]);
																} else if (visibleColIds.length > 1) {
																	setVisibleColIds((prev) =>
																		prev.filter((id) => id !== col.columnId),
																	);
																}
															}}
														/>
														<span className="truncate">{col.displayLabel}</span>
													</label>
												);
											})}
										</div>
									) : null}
								</div>
							</div>
						</div>

						<div className="flex-1 min-h-0 p-2.5">
							<DataGrid
								columns={activeColumns}
								rows={previewRows}
								columnProfiles={ws.profileReport?.columnProfiles}
								diagnostics={ws.allDiagnostics}
								visibleColumnIds={visibleColIds}
								onlyAnomalousRows={onlyAnomalies}
								totalRowCount={projectedTotal}
								onServerSearch={ws.searchRawRows}
								locale={ws.locale}
								maxHeight="100%"
								onQuickFixColumn={(columnId, kind, cellValue) => {
									void ws.applyGridQuickAction(
										columnId,
										kind,
										cellValue,
										false,
									);
								}}
								onColumnQuickAction={(columnId, action) => {
									void ws.applyGridQuickAction(
										columnId,
										action,
										undefined,
										false,
									);
								}}
							/>
						</div>
					</section>
				) : (
					<PlanFlowCanvas
						ws={ws}
						onClose={() => setRightView("table")}
						onQuickAddStep={() => {
							if (advisorCollapsed) setAdvisorCollapsed(false);
							ws.setAdvisorTab("actions");
						}}
					/>
				)}

				{ws.previewReport &&
				ws.previewReport.stepEffects.some(
					(eff) => eff.removedRowCount > 0 || eff.flaggedCellCount > 0,
				) ? (
					<details
						className="kn-surface p-2.5 shrink-0"
						data-testid="quarantine-inspector-panel"
					>
						<summary className="cursor-pointer font-bold text-[12px] flex items-center justify-between gap-2 select-none">
							<span className="flex items-center gap-1.5">
								<AlertTriangle
									size={14}
									style={{ color: "var(--color-warning-ink)" }}
								/>
								{tr(
									ws.locale,
									`Dòng bị loại / cách ly (${impactSummary.removed.toLocaleString()} dòng · ${impactSummary.flagged.toLocaleString()} gắn cờ)`,
									`Quarantined / Removed Rows (${impactSummary.removed.toLocaleString()} removed · ${impactSummary.flagged.toLocaleString()} flagged)`,
								)}
							</span>
							<span
								className="text-[11px] font-mono-code font-normal"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(ws.locale, "Xem chi tiết", "Inspect")}
							</span>
						</summary>
						<div className="mt-2 flex flex-wrap gap-2">
							{ws.previewReport.stepEffects
								.filter(
									(eff) => eff.removedRowCount > 0 || eff.flaggedCellCount > 0,
								)
								.map((eff) => (
									<div
										key={eff.stepId}
										className="kn-card-muted px-2.5 py-1.5 flex items-center gap-2 text-[11.5px]"
									>
										<span className="font-mono-code font-semibold">
											{eff.op}
										</span>
										<span className="kn-pill kn-pill-warn font-mono-code">
											-{eff.removedRowCount} / {eff.flaggedCellCount} flag
										</span>
										<button
											type="button"
											className="kn-btn kn-btn-sm"
											onClick={() => void ws.inspectNode(eff.stepId, true)}
										>
											{tr(ws.locale, "Soi dòng loại", "Inspect Rejected")}
										</button>
									</div>
								))}
						</div>
					</details>
				) : null}
			</div>

			<NodeInspectorDrawer ws={ws} />
		</div>
	);
}
