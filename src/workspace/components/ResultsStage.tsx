import { useState } from "react";
import type { VerifiedRunManifest } from "../../domain/index.ts";
import type { DashboardChartSeries } from "../../views/dashboard/series.ts";
import type { VerifiedPageData } from "../../worker/client.ts";
import type { Locale } from "../i18n.ts";
import { type ChartRequest, DashboardPanel } from "./DashboardPanel.tsx";
import { DataGrid } from "./DataGrid.tsx";
import { type LoadSourceRows, StepDiagnostics } from "./StepDiagnostics.tsx";

export type ResultTab = "dashboard" | "audit" | "clean" | "aggregates";

interface ResultsStageProps {
	loadSourceRows: LoadSourceRows;
	locale: Locale;
	verifiedManifest: VerifiedRunManifest | null;
	verifyTab: ResultTab;
	verifiedPageData: VerifiedPageData | null;
	verifiedPage: number;
	rowLimit?: number;
	onTabChange: (tab: ResultTab) => void;
	onPageChange: (page: number) => void;
	onLoadChart: (spec: ChartRequest) => Promise<DashboardChartSeries | null>;
	onPlan: () => void;
	onExport: () => void;
}

export function ResultsStage({
	loadSourceRows,
	locale,
	verifiedManifest,
	verifyTab,
	verifiedPageData,
	verifiedPage,
	rowLimit,
	onTabChange,
	onPageChange,
	onLoadChart,
	onPlan,
	onExport,
}: ResultsStageProps) {
	const [auditStep, setAuditStep] = useState("");
	const stepEffects = verifiedManifest?.stepEffects ?? [];
	const matchingEffects = auditStep
		? stepEffects.filter((effect) => effect.stepId === auditStep)
		: stepEffects;

	return (
		<section className="flex flex-col gap-4">
			{verifiedManifest ? (
				<>
					<header className="df-card df-results">
						<div className="df-results-heading">
							<div>
								<h1>
									{locale === "vi"
										? "Kết quả đã kiểm chứng"
										: "Verified results"}
								</h1>
								<p>
									<span className="font-mono" data-testid="verified-run-id">
										{verifiedManifest.runId}
									</span>
								</p>
							</div>
							<button
								type="button"
								className="df-btn-primary df-action"
								onClick={() => onExport()}
							>
								{locale === "vi" ? "Tải kết quả" : "Download results"} →
							</button>
						</div>
						<dl className="df-run-metrics">
							<div>
								<dt>{locale === "vi" ? "Dòng giữ lại" : "Retained rows"}</dt>
								<dd>
									<span data-testid="verified-row-count">
										{verifiedManifest.verifiedRowCount}
									</span>{" "}
									/ {verifiedManifest.inputRowCount}
								</dd>
							</div>
							<div>
								<dt>{locale === "vi" ? "Dòng đã loại" : "Removed rows"}</dt>
								<dd>
									{verifiedManifest.inputRowCount -
										verifiedManifest.verifiedRowCount}
								</dd>
							</div>
							<div>
								<dt>
									{locale === "vi" ? "Chất lượng nguồn" : "Source quality"}
								</dt>
								<dd>
									{verifiedManifest.healthRaw.score == null
										? "—"
										: `${verifiedManifest.healthRaw.score.toFixed(1)}%`}
								</dd>
							</div>
							<div>
								<dt>
									{locale === "vi"
										? "Chất lượng trên dòng giữ lại"
										: "Quality of retained rows"}
								</dt>
								<dd>
									{verifiedManifest.healthAfterRetained.score == null
										? "—"
										: `${verifiedManifest.healthAfterRetained.score.toFixed(1)}%`}
								</dd>
							</div>
						</dl>
					</header>
					<fieldset
						className="df-tabstrip"
						aria-label={locale === "vi" ? "Xem kết quả" : "Result views"}
					>
						{(
							[
								["audit", "Nhật ký kiểm chứng", "Verification log"],
								["clean", "Bảng đã kiểm chứng", "Verified table"],
								["aggregates", "Bảng tổng hợp", "Aggregates"],
								["dashboard", "Biểu đồ", "Charts"],
							] as const
						).map(([id, vi, en]) => (
							<button
								key={id}
								type="button"
								aria-pressed={verifyTab === id}
								onClick={() => onTabChange(id)}
							>
								{locale === "vi" ? vi : en}
							</button>
						))}
					</fieldset>

					{verifyTab === "dashboard" && (
						<DashboardPanel
							key={verifiedManifest.runId}
							locale={locale}
							columns={verifiedManifest.columns}
							verifiedRowCount={verifiedManifest.verifiedRowCount}
							rowLimit={rowLimit}
							onLoadChart={onLoadChart}
						/>
					)}

					{verifyTab === "audit" && (
						<div className="df-card p-4 overflow-auto">
							{stepEffects.length === 0 ? (
								<p className="p-2 text-sm">
									{locale === "vi"
										? "Không có bước biến đổi trong lần chạy này."
										: "This run had no transformation steps."}
								</p>
							) : (
								<>
									<label className="df-audit-filter">
										<span>
											{locale === "vi" ? "Lọc theo bước" : "Filter by step"}
										</span>
										<select
											value={auditStep}
											onChange={(event) => setAuditStep(event.target.value)}
										>
											<option value="">
												{locale === "vi" ? "Tất cả các bước" : "All steps"}
											</option>
											{stepEffects.map((effect) => (
												<option key={effect.stepId} value={effect.stepId}>
													{effect.stepId} · {effect.op}
												</option>
											))}
										</select>
									</label>
									<StepDiagnostics
										effects={matchingEffects}
										locale={locale}
										load={loadSourceRows}
									/>
									<table className="w-full text-xs border-collapse">
										<thead style={{ backgroundColor: "var(--bg-muted)" }}>
											<tr>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Bước" : "Step"}
												</th>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Thao tác" : "Operation"}
												</th>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Đầu vào" : "In"}
												</th>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Đầu ra" : "Out"}
												</th>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Dòng loại" : "Removed"}
												</th>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Ô thay đổi" : "Modified"}
												</th>
												<th className="p-2 text-left border-b">
													{locale === "vi" ? "Ô gắn cờ" : "Flagged"}
												</th>
											</tr>
										</thead>
										<tbody>
											{matchingEffects.map((s) => (
												<tr key={s.stepId} className="border-b">
													<td className="p-2 font-mono">{s.stepId}</td>
													<td className="p-2 font-semibold">{s.op}</td>
													<td className="p-2">{s.inputRowCount}</td>
													<td className="p-2">{s.outputRowCount}</td>
													<td className="p-2">{s.removedRowCount}</td>
													<td className="p-2">{s.modifiedCellCount}</td>
													<td className="p-2">{s.flaggedCellCount}</td>
												</tr>
											))}
										</tbody>
									</table>
								</>
							)}
						</div>
					)}

					{verifyTab === "clean" && verifiedPageData && (
						<div className="df-card p-4">
							<DataGrid
								locale={locale}
								columns={verifiedManifest.columns}
								rows={verifiedPageData.rows}
								totalRows={verifiedPageData.total}
								page={verifiedPage}
								pageSize={50}
								onPageChange={onPageChange}
							/>
						</div>
					)}

					{verifyTab === "aggregates" && (
						<div className="flex flex-col gap-3">
							{Object.values(verifiedPageData?.aggregateViews ?? {}).length ===
							0 ? (
								<div
									className="df-card p-6 text-xs"
									style={{ color: "var(--text-muted)" }}
								>
									{locale === "vi"
										? "Lần chạy này chưa có bảng tổng hợp theo nhóm."
										: "No grouped aggregates in this run."}
								</div>
							) : (
								Object.values(verifiedPageData?.aggregateViews ?? {}).map(
									(v) => (
										<div key={v.stepId} className="df-card p-4 overflow-auto">
											<h3 className="text-xs font-bold mb-2">
												{locale === "vi" ? "Bảng tổng hợp" : "Aggregate view"} ·{" "}
												{v.stepId}
											</h3>
											<table className="w-full text-xs border-collapse">
												<thead style={{ backgroundColor: "var(--bg-muted)" }}>
													<tr>
														{v.columns.map((col) => (
															<th key={col} className="p-2 text-left border-b">
																{col}
															</th>
														))}
													</tr>
												</thead>
												<tbody>
													{v.rows.map((r) => (
														<tr
															key={`${v.stepId}-${v.columns.map((c) => String(r[c] ?? "")).join("|")}`}
															className="border-b"
														>
															{v.columns.map((col) => (
																<td key={col} className="p-2 font-mono">
																	{String(r[col] ?? "null")}
																</td>
															))}
														</tr>
													))}
												</tbody>
											</table>
										</div>
									),
								)
							)}
						</div>
					)}
				</>
			) : (
				<div
					className="df-card p-8 text-center text-sm"
					style={{ color: "var(--text-secondary)" }}
				>
					<h1>
						{locale === "vi"
							? "Chưa có kết quả kiểm chứng"
							: "No verified results yet"}
					</h1>
					<p>
						{locale === "vi"
							? "Xem trước, duyệt và chạy quy trình để xem kết quả tại đây."
							: "Preview, approve, and run a workflow to see results here."}
					</p>
					<button
						className="df-btn-primary df-action mt-3"
						type="button"
						onClick={onPlan}
					>
						{locale === "vi" ? "Mở quy trình" : "Open workflow"}
					</button>
				</div>
			)}
		</section>
	);
}
