import { useEffect, useMemo, useRef, useState } from "react";
import { BUDGET_LIMITS } from "../../domain/index.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";
import { DataGrid } from "./DataGrid.tsx";
import { NodeInspectorDrawer } from "./NodeInspectorDrawer.tsx";
import { PlanFlowCanvas } from "./PlanFlowCanvas.tsx";
import { SuggestionHub } from "./SuggestionHub.tsx";

export interface PlanStageProps {
	ws: WorkspaceController;
}

export function PlanStage({ ws }: PlanStageProps) {
	const [advisorWidth, setAdvisorWidth] = useState(356);
	const [advisorCollapsed, setAdvisorCollapsed] = useState(false);
	const [drawerHeight, setDrawerHeight] = useState(276);
	const [drawerCollapsed, setDrawerCollapsed] = useState(false);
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

	const dragRef = useRef<{
		kind: "col" | "row";
		startPos: number;
		startSize: number;
	} | null>(null);

	useEffect(() => {
		const onMove = (e: PointerEvent) => {
			if (!dragRef.current) return;
			if (dragRef.current.kind === "col") {
				const delta = e.clientX - dragRef.current.startPos;
				setAdvisorWidth(
					Math.min(540, Math.max(280, dragRef.current.startSize + delta)),
				);
			} else {
				const delta = dragRef.current.startPos - e.clientY;
				setDrawerHeight(
					Math.min(520, Math.max(170, dragRef.current.startSize + delta)),
				);
			}
		};
		const onUp = () => {
			dragRef.current = null;
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
	}, []);

	if (!ws.descriptor) {
		return (
			<div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
				<ChibiGhostAvatar
					variant="floating"
					size={64}
					reducedMotion={ws.reducedMotion}
				/>
				<h2 className="text-[16px] font-bold m-0">
					{tr(
						ws.locale,
						"Hãy nạp dữ liệu ở bước Dữ liệu nguồn trước",
						"Import a dataset in Source Data first",
					)}
				</h2>
				<button
					type="button"
					className="kn-btn kn-btn-primary"
					onClick={() => ws.setStage("import")}
				>
					{tr(ws.locale, "Quay về Dữ liệu nguồn", "Go to Source Data")}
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
		<div className="flex-1 min-h-0 flex flex-col p-3 gap-2 overflow-hidden">
			{/* Top Split: Mage.ai Advisor + n8n/Kestra Canvas */}
			<div className="flex-1 min-h-[220px] flex gap-1.5 overflow-hidden">
				<SuggestionHub
					ws={ws}
					collapsed={advisorCollapsed}
					onToggleCollapse={() => setAdvisorCollapsed((v) => !v)}
					width={advisorWidth}
				/>

				{!advisorCollapsed ? (
					<hr
						aria-orientation="vertical"
						aria-label={tr(
							ws.locale,
							"Kéo đổi kích thước panel Trợ lý",
							"Resize Advisor panel",
						)}
						onPointerDown={(e) => {
							dragRef.current = {
								kind: "col",
								startPos: e.clientX,
								startSize: advisorWidth,
							};
						}}
						className="w-1.5 h-auto m-0 border-0 shrink-0 rounded-full cursor-col-resize hover:bg-[color:var(--color-accent)] transition-colors opacity-65 hover:opacity-100"
						style={{ background: "var(--color-border)" }}
					/>
				) : null}

				<PlanFlowCanvas
					ws={ws}
					onQuickAddStep={() => {
						if (advisorCollapsed) setAdvisorCollapsed(false);
						ws.setAdvisorTab("actions");
					}}
				/>
			</div>

			{/* Horizontal Resizer for Bottom Drawer */}
			<hr
				aria-orientation="horizontal"
				aria-label={tr(
					ws.locale,
					"Kéo đổi chiều cao khung Xem trước thay đổi",
					"Resize Change Preview drawer",
				)}
				onPointerDown={(e) => {
					dragRef.current = {
						kind: "row",
						startPos: e.clientY,
						startSize: drawerHeight,
					};
				}}
				className="h-1.5 w-full m-0 border-0 shrink-0 rounded-full cursor-row-resize hover:bg-[color:var(--color-accent)] transition-colors opacity-65 hover:opacity-100"
				style={{ background: "var(--color-border)" }}
			/>

			{/* Resizable Bottom Drawer: Xem trước thay đổi */}
			<section
				data-testid="preview-bottom-drawer"
				className="kn-surface shrink-0 flex flex-col overflow-hidden"
				style={{ height: drawerCollapsed ? 44 : drawerHeight }}
			>
				<div className="px-3.5 py-2 border-b flex items-center justify-between gap-2 flex-wrap">
					<div className="flex items-center gap-2 flex-wrap">
						<span className="font-bold text-[13px]">
							{tr(ws.locale, "Xem trước thay đổi", "Change Preview")}
						</span>
						<span
							className="kn-pill kn-pill-mint font-mono-code"
							data-testid="preview-row-counter"
						>
							{projectedTotal.toLocaleString()} / {sourceTotal.toLocaleString()}{" "}
							{tr(ws.locale, "dòng", "rows")} ·{" "}
							{tr(
								ws.locale,
								`Hiển thị ${shownCap.toLocaleString()}`,
								`Showing ${shownCap.toLocaleString()}`,
							)}
						</span>
						{ws.allDiagnostics.length > 0 ? (
							<span className="kn-pill kn-pill-warn">
								{ws.allDiagnostics.length}{" "}
								{tr(ws.locale, "cảnh báo chẩn đoán", "warnings")}
							</span>
						) : null}
					</div>

					<div className="flex items-center gap-2 relative">
						<button
							type="button"
							className={`kn-btn kn-btn-sm ${onlyAnomalies ? "kn-btn-warn" : ""}`}
							onClick={() => setOnlyAnomalies((v) => !v)}
							data-testid="filter-anomalies-btn"
						>
							<ChibiGhostAvatar
								variant="floating"
								size={15}
								reducedMotion={ws.reducedMotion}
							/>
							{tr(ws.locale, "Chỉ hiện ô có ma lỗi", "Only Anomalies")}
						</button>

						<div className="relative">
							<button
								type="button"
								className="kn-btn kn-btn-sm"
								onClick={() => setColPickerOpen((v) => !v)}
								data-testid="visible-columns-btn"
							>
								{tr(ws.locale, "Cột hiển thị", "Visible Columns")} (
								{visibleColIds.length}/{activeColumns.length})
							</button>

							{colPickerOpen ? (
								<div
									className="absolute right-0 bottom-9 z-40 w-[230px] p-2.5 rounded-xl border shadow-xl flex flex-col gap-1 max-h-[220px] overflow-y-auto"
									style={{ background: "var(--color-surface)" }}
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

						<button
							type="button"
							className="kn-btn kn-btn-sm"
							onClick={() => setDrawerCollapsed((v) => !v)}
							data-testid="drawer-collapse-btn"
						>
							{drawerCollapsed ? "▲" : "▼"}
						</button>
					</div>
				</div>

				{!drawerCollapsed ? (
					<div className="flex-1 min-h-0 p-2">
						<DataGrid
							columns={activeColumns}
							rows={previewRows}
							columnProfiles={ws.profileReport?.columnProfiles}
							diagnostics={ws.allDiagnostics}
							visibleColumnIds={visibleColIds}
							onlyAnomalousRows={onlyAnomalies}
							locale={ws.locale}
							reducedMotion={ws.reducedMotion}
							maxHeight="100%"
							onQuickFixColumn={(columnId, kind) => {
								const id = `fix_${kind}_${Date.now().toString().slice(-4)}`;
								if (kind === "trim" || kind === "sanitize_formula") {
									void ws.appendSteps([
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
									]);
								} else if (kind === "normalize_date") {
									void ws.appendSteps([
										{
											id,
											enabled: true,
											op: "normalize_date",
											columnId,
											inputFormat: "DMY",
											onInvalid: "keep_and_flag",
										},
									]);
								} else if (kind === "parse_currency") {
									void ws.appendSteps([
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
									]);
								}
							}}
						/>
					</div>
				) : null}
			</section>

			<NodeInspectorDrawer ws={ws} />
		</div>
	);
}
