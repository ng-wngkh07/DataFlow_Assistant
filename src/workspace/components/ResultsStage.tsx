import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";
import { DashboardPanel } from "./DashboardPanel.tsx";
import { DataGrid } from "./DataGrid.tsx";

export interface ResultsStageProps {
	ws: WorkspaceController;
}

export function ResultsStage({ ws }: ResultsStageProps) {
	const manifest = ws.manifest;

	if (!manifest) {
		return (
			<div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
				<ChibiGhostAvatar
					variant="spirit"
					size={64}
					reducedMotion={ws.reducedMotion}
				/>
				<h2 className="text-[16px] font-bold m-0">
					{tr(
						ws.locale,
						"Chưa có kết quả kiểm chứng",
						"No verified results yet",
					)}
				</h2>
				<p
					className="text-[12.5px] max-w-[440px] m-0"
					style={{ color: "var(--color-text-secondary)" }}
				>
					{tr(
						ws.locale,
						"Hãy chạy quy trình với nút Duyệt & Chạy kiểm chứng để xem biểu đồ phân tích và bảng sạch.",
						"Run Approve & Run on the Pipeline stage to inspect verified analytics charts and clean rows.",
					)}
				</p>
				<button
					type="button"
					className="kn-btn kn-btn-primary"
					onClick={() => ws.setStage("plan")}
				>
					{tr(ws.locale, "Đi tới Quy trình", "Open Pipeline")}
				</button>
			</div>
		);
	}

	const removedTotal = manifest.stepEffects.reduce(
		(acc, eff) => acc + eff.removedRowCount,
		0,
	);
	const modifiedTotal = manifest.stepEffects.reduce(
		(acc, eff) => acc + eff.modifiedCellCount,
		0,
	);

	return (
		<div className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col gap-5">
			{/* Verification KPI Strip */}
			<section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
				<div className="kn-card p-3.5">
					<div
						className="text-[11.5px] font-semibold"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(ws.locale, "Sức khỏe trước → sau", "Health Before → After")}
					</div>
					<div
						className="text-[20px] font-extrabold font-mono-code mt-1"
						style={{ color: "var(--color-success-ink)" }}
					>
						{ws.profileReport?.health.score !== null &&
						ws.profileReport?.health.score !== undefined
							? Math.round(ws.profileReport.health.score)
							: "—"}{" "}
						→{" "}
						{manifest.healthAfterRetained.score !== null
							? Math.round(manifest.healthAfterRetained.score)
							: "—"}
					</div>
				</div>

				<div className="kn-card p-3.5">
					<div
						className="text-[11.5px] font-semibold"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(ws.locale, "Dòng sạch kiểm chứng", "Verified Clean Rows")}
					</div>
					<div className="text-[20px] font-extrabold font-mono-code mt-1">
						{manifest.verifiedRowCount.toLocaleString()} /{" "}
						<span className="text-[14px] opacity-70">
							{(
								ws.descriptor?.rowCount ?? manifest.verifiedRowCount
							).toLocaleString()}
						</span>
					</div>
				</div>

				<div className="kn-card p-3.5">
					<div
						className="text-[11.5px] font-semibold"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(ws.locale, "Đã loại bỏ / Cách ly", "Removed / Quarantined")}
					</div>
					<div
						className="text-[20px] font-extrabold font-mono-code mt-1"
						style={{
							color:
								removedTotal > 0
									? "var(--color-warning-ink)"
									: "var(--color-text)",
						}}
					>
						-{removedTotal.toLocaleString()}
					</div>
				</div>

				<div className="kn-card p-3.5">
					<div
						className="text-[11.5px] font-semibold"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(ws.locale, "Ô được chuẩn hóa", "Cells Transformed")}
					</div>
					<div
						className="text-[20px] font-extrabold font-mono-code mt-1"
						style={{ color: "var(--color-secondary-ink)" }}
					>
						{modifiedTotal.toLocaleString()}
					</div>
				</div>
			</section>

			{/* Synchronized 6-Color Analytics Charts */}
			<DashboardPanel
				ws={ws}
				runId={manifest.runId}
				columns={manifest.columns}
			/>

			{/* Verification Audit Trail + Quick Export CTA */}
			<section className="kn-surface p-4 flex flex-col gap-3">
				<div className="flex items-center justify-between gap-3 flex-wrap">
					<div className="flex items-center gap-2">
						<ArcaneIcon
							name="crystal-ball"
							size={18}
							style={{ color: "var(--color-accent-ink)" }}
						/>
						<h2 className="text-[13.5px] font-bold m-0">
							{tr(
								ws.locale,
								"Dữ Liệu Sạch Sau Kiểm Chứng",
								"Verified Output Preview",
							)}
						</h2>
						<span className="kn-pill kn-pill-mint font-mono-code">
							{ws.verifiedGrid.rows.length.toLocaleString()} /{" "}
							{ws.verifiedGrid.total.toLocaleString()} rows
						</span>
					</div>

					<button
						type="button"
						className="kn-btn kn-btn-primary"
						onClick={() => ws.setStage("export")}
						data-testid="results-to-export-btn"
					>
						<ArcaneIcon name="magic-potion" size={14} />
						{tr(
							ws.locale,
							"Mở trang Xuất (.XLSX / .CSV / .JSON / .HTML)",
							"Export (.XLSX / .CSV / .JSON / .HTML)",
						)}
					</button>
				</div>

				<DataGrid
					columns={manifest.columns}
					rows={ws.verifiedGrid.rows}
					diagnostics={manifest.remainingDiagnostics}
					locale={ws.locale}
					reducedMotion={ws.reducedMotion}
					maxHeight={300}
				/>
			</section>
		</div>
	);
}
