import {
	CheckCircle2,
	Download,
	FilterX,
	Play,
	Sparkles,
	Table2,
	TrendingUp,
} from "lucide-react";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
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
				<span
					className="w-12 h-12 rounded-2xl flex items-center justify-center"
					style={{
						background: "var(--color-accent-soft)",
						color: "var(--color-accent-ink)",
					}}
				>
					<CheckCircle2 size={24} />
				</span>
				<h2 className="text-[16px] font-bold m-0">
					{tr(
						ws.locale,
						"Chưa có kết quả kiểm chứng",
						"No verified results yet",
					)}
				</h2>
				<p
					className="text-[13px] max-w-[440px] m-0"
					style={{ color: "var(--color-text-secondary)" }}
				>
					{tr(
						ws.locale,
						"Hãy chạy quy trình với nút Duyệt & Chạy kiểm chứng ở bước Làm sạch để xem biểu đồ phân tích và bảng dữ liệu sạch.",
						"Run Approve & Run on the Clean stage to inspect verified analytics charts and clean rows.",
					)}
				</p>
				<button
					type="button"
					className="kn-btn kn-btn-primary"
					onClick={() => ws.setStage("plan")}
				>
					<Play size={14} />
					{tr(ws.locale, "Đi tới Làm sạch", "Open Clean Stage")}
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
		<div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
			<div className="max-w-7xl mx-auto w-full flex flex-col gap-5">
				{/* KPI Summary Row */}
				<section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
					<div className="kn-card p-3.5">
						<div
							className="flex items-center gap-1.5 text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							<TrendingUp size={13} />
							{tr(ws.locale, "Sức khỏe trước → sau", "Health Before → After")}
						</div>
						<div
							className="text-[21px] font-bold font-mono-code mt-1"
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
							className="flex items-center gap-1.5 text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							<CheckCircle2 size={13} />
							{tr(ws.locale, "Dòng sạch kiểm chứng", "Verified Clean Rows")}
						</div>
						<div className="text-[21px] font-bold font-mono-code mt-1">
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
							className="flex items-center gap-1.5 text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							<FilterX size={13} />
							{tr(ws.locale, "Đã loại bỏ / Cách ly", "Removed / Quarantined")}
						</div>
						<div
							className="text-[21px] font-bold font-mono-code mt-1"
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
							className="flex items-center gap-1.5 text-[11.5px] font-semibold"
							style={{ color: "var(--color-text-secondary)" }}
						>
							<Sparkles size={13} />
							{tr(ws.locale, "Ô được chuẩn hóa", "Cells Transformed")}
						</div>
						<div
							className="text-[21px] font-bold font-mono-code mt-1"
							style={{ color: "var(--color-secondary-ink)" }}
						>
							{modifiedTotal.toLocaleString()}
						</div>
					</div>
				</section>

				{/* Analytics Dashboard */}
				<DashboardPanel
					ws={ws}
					runId={manifest.runId}
					columns={manifest.columns}
				/>

				{/* Verified Output Preview Table */}
				<section className="kn-surface p-4 flex flex-col gap-3">
					<div className="flex items-center justify-between gap-3 flex-wrap">
						<div className="flex items-center gap-2">
							<Table2 size={17} style={{ color: "var(--color-accent-ink)" }} />
							<h2 className="text-[14px] font-bold m-0">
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
							<Download size={14} />
							{tr(
								ws.locale,
								"Sang Xuất file (.XLSX / .CSV / .JSON / .HTML)",
								"Export (.XLSX / .CSV / .JSON / .HTML)",
							)}
						</button>
					</div>

					<DataGrid
						columns={manifest.columns}
						rows={ws.verifiedGrid.rows}
						diagnostics={manifest.remainingDiagnostics}
						locale={ws.locale}
						maxHeight={320}
					/>
				</section>
			</div>
		</div>
	);
}
