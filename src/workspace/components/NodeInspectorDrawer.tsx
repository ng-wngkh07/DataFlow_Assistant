import { useEffect, useRef } from "react";
import { describeStepHuman, describeStepSql } from "../../domain/index.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { DataGrid } from "./DataGrid.tsx";

export interface NodeInspectorDrawerProps {
	ws: WorkspaceController;
}

/**
 * n8n-style 3-Column NDV Inspector Modal (INPUT | CONFIG & TRANSFORM | OUTPUT + SPLIT-QUARANTINE REJECTED).
 */
export function NodeInspectorDrawer({ ws }: NodeInspectorDrawerProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const bundle = ws.ndvBundle;

	useEffect(() => {
		const dlg = dialogRef.current;
		if (!dlg) return;
		if (ws.ndvOpen && !dlg.open) {
			dlg.showModal();
		} else if (!ws.ndvOpen && dlg.open) {
			dlg.close();
		}
	}, [ws.ndvOpen]);

	if (!ws.ndvOpen) return null;

	const step = ws.plan.steps.find((s) => s.id === ws.selectedNodeId);
	const columns = ws.descriptor?.columns ?? [];
	const human = step ? describeStepHuman(step, columns, ws.locale) : null;
	const sqlText = step ? describeStepSql(step, columns) : null;

	return (
		<dialog
			ref={dialogRef}
			className="kn-dialog"
			style={{ maxWidth: "min(96vw, 1180px)", width: "100%" }}
			data-testid="ndv-inspector-dialog"
			onCancel={(e) => {
				e.preventDefault();
				ws.setNdvOpen(false);
			}}
		>
			<div className="p-4 flex flex-col gap-3 max-h-[86vh] overflow-hidden">
				<div className="flex items-center justify-between gap-3 border-b pb-3">
					<div className="flex items-center gap-2.5 min-w-0">
						<span
							className="w-8 h-8 rounded-xl flex items-center justify-center"
							style={{
								background: "var(--color-secondary-soft)",
								color: "var(--color-secondary-ink)",
							}}
						>
							<ArcaneIcon name="crystal-eye" size={17} />
						</span>
						<div className="min-w-0">
							<h2 className="text-[14.5px] font-extrabold m-0 truncate">
								NDV Inspector — {human?.title ?? ws.selectedNodeId}
							</h2>
							{bundle ? (
								<div className="flex items-center gap-2 mt-0.5 text-[11.5px] font-mono-code">
									<span>
										INPUT: {bundle.inputRowCount.toLocaleString()} → OUTPUT:{" "}
										{bundle.outputRowCount.toLocaleString()}
									</span>
									{bundle.rejectedTotalCount > 0 ? (
										<span className="kn-pill kn-pill-warn">
											-{bundle.rejectedTotalCount} rejected
										</span>
									) : null}
								</div>
							) : null}
						</div>
					</div>

					<button
						type="button"
						className="kn-btn kn-btn-sm"
						onClick={() => ws.setNdvOpen(false)}
						data-testid="ndv-close-btn"
					>
						✕ {tr(ws.locale, "Đóng", "Close")}
					</button>
				</div>

				{!bundle ? (
					<div className="p-6 text-center text-[12.5px]">
						{tr(ws.locale, "Đang tải dữ liệu NDV...", "Loading NDV data...")}
					</div>
				) : (
					<div className="grid grid-cols-1 lg:grid-cols-3 gap-3 flex-1 min-h-0 overflow-hidden">
						{/* Column 1: INPUT */}
						<div className="kn-card p-3 flex flex-col gap-2 min-h-[260px]">
							<div className="flex items-center justify-between">
								<span className="kn-pill font-mono-code">
									INPUT ({bundle.inputRowCount.toLocaleString()})
								</span>
							</div>
							<DataGrid
								columns={bundle.inputColumns}
								rows={bundle.inputSampleRows}
								locale={ws.locale}
								reducedMotion={ws.reducedMotion}
								maxHeight={340}
							/>
						</div>

						{/* Column 2: CONFIG & SQL + SPLIT QUARANTINE */}
						<div className="kn-card p-3 flex flex-col gap-2.5 overflow-y-auto">
							<span className="kn-pill kn-pill-accent self-start">
								CONFIG & LINEAGE
							</span>
							{human ? (
								<p className="text-[12.5px] m-0 font-medium">
									{human.subtitle}
								</p>
							) : null}
							{sqlText ? (
								<pre
									className="p-2.5 rounded-xl border text-[11px] font-mono-code m-0 overflow-x-auto"
									style={{ background: "var(--color-surface)" }}
								>
									{sqlText}
								</pre>
							) : null}

							{bundle.rejectedTotalCount > 0 ? (
								<div className="mt-1 pt-2 border-t flex flex-col gap-2">
									<div className="flex items-center justify-between gap-2">
										<span className="kn-pill kn-pill-warn">
											REJECTED ({bundle.rejectedTotalCount})
										</span>
										{step && ws.manifest ? (
											<button
												type="button"
												className="kn-btn kn-btn-sm kn-btn-warn"
												onClick={() => void ws.exportVerified("csv", step.id)}
											>
												{tr(
													ws.locale,
													"Tải dòng bị loại (.csv)",
													"Export Rejected CSV",
												)}
											</button>
										) : null}
									</div>
									<DataGrid
										columns={bundle.rejectedColumns}
										rows={bundle.rejectedSampleRows}
										locale={ws.locale}
										reducedMotion={ws.reducedMotion}
										maxHeight={180}
									/>
								</div>
							) : (
								<div
									className="text-[12px] p-2.5 rounded-xl border"
									style={{
										background: "var(--color-surface)",
										color: "var(--color-text-secondary)",
									}}
								>
									{tr(
										ws.locale,
										"Bước này không loại bỏ dòng dữ liệu nào.",
										"No rows quarantined or removed by this step.",
									)}
								</div>
							)}
						</div>

						{/* Column 3: OUTPUT */}
						<div className="kn-card p-3 flex flex-col gap-2 min-h-[260px]">
							<div className="flex items-center justify-between">
								<span className="kn-pill kn-pill-mint font-mono-code">
									OUTPUT ({bundle.outputRowCount.toLocaleString()})
								</span>
							</div>
							<DataGrid
								columns={bundle.outputColumns}
								rows={bundle.outputSampleRows}
								locale={ws.locale}
								reducedMotion={ws.reducedMotion}
								maxHeight={340}
							/>
						</div>
					</div>
				)}
			</div>
		</dialog>
	);
}
