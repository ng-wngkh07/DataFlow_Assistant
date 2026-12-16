import { Layers, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { describeStepHuman, describeStepSql } from "../../domain/index.ts";
import { rejectionReason } from "../../domain/rejection.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { DataGrid } from "./DataGrid.tsx";

export interface NodeInspectorDrawerProps {
	ws: WorkspaceController;
}

/**
 * 3-Column Node Inspector Modal (INPUT | CONFIG & TRANSFORM | OUTPUT + REJECTED).
 */
export function NodeInspectorDrawer({ ws }: NodeInspectorDrawerProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const pressedOutsideRef = useRef(false);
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

	const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
		const dlg = dialogRef.current;
		if (!dlg) return false;
		const r = dlg.getBoundingClientRect();
		return (
			e.clientX < r.left ||
			e.clientX > r.right ||
			e.clientY < r.top ||
			e.clientY > r.bottom
		);
	};

	return (
		<dialog
			ref={dialogRef}
			className="kn-dialog"
			style={{ maxWidth: "min(96vw, 1180px)", width: "100%" }}
			aria-labelledby="ndv-inspector-title"
			data-testid="ndv-inspector-dialog"
			onCancel={(e) => {
				e.preventDefault();
				ws.setNdvOpen(false);
			}}
			onPointerDown={(e) => {
				pressedOutsideRef.current = isOutsideDialog(e);
			}}
			onPointerUp={(e) => {
				if (pressedOutsideRef.current && isOutsideDialog(e)) {
					ws.setNdvOpen(false);
				}
				pressedOutsideRef.current = false;
			}}
		>
			<div className="p-4 sm:p-5 flex flex-col gap-3 max-h-[86vh] overflow-hidden">
				<div className="flex items-center justify-between gap-3 border-b pb-3">
					<div className="flex items-center gap-2.5 min-w-0">
						<span
							className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
							style={{
								background: "var(--color-accent-soft)",
								color: "var(--color-accent-ink)",
							}}
						>
							<Layers size={17} />
						</span>
						<div className="min-w-0">
							<h1
								id="ndv-inspector-title"
								className="text-[15px] font-bold m-0 truncate"
							>
								{tr(ws.locale, "Chi tiết bước", "Step Inspector")} —{" "}
								{human?.title ?? ws.selectedNodeId}
							</h1>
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
						<X size={14} />
						{tr(ws.locale, "Đóng", "Close")}
					</button>
				</div>

				{!bundle ? (
					<div className="p-6 text-center text-[12.5px]">
						{tr(ws.locale, "Đang tải dữ liệu...", "Loading step data...")}
					</div>
				) : (
					<div className="grid grid-cols-1 lg:grid-cols-3 gap-3 flex-1 min-h-0 overflow-hidden">
						{/* Column 1: INPUT */}
						<div className="kn-card-muted p-3 flex flex-col gap-2 min-h-[260px]">
							<div className="flex items-center justify-between">
								<span className="kn-pill font-mono-code">
									INPUT ({bundle.inputRowCount.toLocaleString()})
								</span>
							</div>
							<DataGrid
								columns={bundle.inputColumns}
								rows={bundle.inputSampleRows}
								locale={ws.locale}
								maxHeight={340}
							/>
						</div>

						{/* Column 2: CONFIG & SQL + SPLIT QUARANTINE */}
						<div className="kn-card-muted p-3 flex flex-col gap-2.5 overflow-y-auto">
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
									className="p-2.5 rounded-lg border text-[11px] font-mono-code m-0 overflow-x-auto"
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
										<p>
											{rejectionReason(step, bundle.rejectedColumns, ws.locale)}
										</p>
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
										maxHeight={180}
									/>
								</div>
							) : (
								<div
									className="text-[12px] p-2.5 rounded-lg border"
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
						<div className="kn-card-muted p-3 flex flex-col gap-2 min-h-[260px]">
							<div className="flex items-center justify-between">
								<span className="kn-pill kn-pill-mint font-mono-code">
									OUTPUT ({bundle.outputRowCount.toLocaleString()})
								</span>
							</div>
							<DataGrid
								columns={bundle.outputColumns}
								rows={bundle.outputSampleRows}
								locale={ws.locale}
								maxHeight={340}
							/>
						</div>
					</div>
				)}
			</div>
		</dialog>
	);
}
