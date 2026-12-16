import {
	CheckCircle2,
	Download,
	FilterX,
	History,
	Play,
	ShieldCheck,
	Sparkles,
	Table2,
	TrendingUp,
} from "lucide-react";
import { describeStepHuman, evaluateQualityGate } from "../../domain/index.ts";
import { rejectionReason } from "../../domain/rejection.ts";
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
	const qualityGate = evaluateQualityGate(manifest, ws.profileReport);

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

				{/* Automated Data Quality Gate */}
				<section
					className="kn-surface p-3.5 flex flex-col gap-2.5"
					data-testid="quality-gate-panel"
				>
					<div className="flex items-center justify-between gap-2 flex-wrap">
						<div className="flex items-center gap-2">
							<ShieldCheck
								size={16}
								style={{
									color:
										qualityGate.status === "PASS"
											? "var(--color-success-ink)"
											: qualityGate.status === "WARN"
												? "var(--color-warning-ink)"
												: "var(--color-error-ink)",
								}}
							/>
							<h2 className="text-[13.5px] font-bold m-0">
								{tr(
									ws.locale,
									"Cổng kiểm định chất lượng & an toàn (Quality Gate)",
									"Data Quality & Security Gate",
								)}
							</h2>
						</div>
						<span
							className={`kn-pill font-mono-code ${
								qualityGate.status === "PASS"
									? "kn-pill-mint"
									: qualityGate.status === "WARN"
										? "kn-pill-warn"
										: "kn-pill-error"
							}`}
							data-testid="quality-gate-status"
						>
							{qualityGate.status}
						</span>
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
						{qualityGate.checks.map((chk) => (
							<div
								key={chk.id}
								className="kn-card-muted px-2.5 py-2 flex flex-col gap-0.5 text-[11.5px]"
							>
								<div className="flex items-center justify-between gap-1 font-semibold">
									<span className="truncate">
										{ws.locale === "vi" ? chk.labelVi : chk.labelEn}
									</span>
									<span
										className={`font-mono-code ${
											chk.passed ? "" : "kn-pill kn-pill-error"
										}`}
										style={
											chk.passed
												? { color: "var(--color-success-ink)" }
												: undefined
										}
									>
										{chk.passed ? "OK" : "FAIL"}
									</span>
								</div>
								<div
									className="font-mono-code text-[11px]"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{chk.actual} ({chk.threshold})
								</div>
							</div>
						))}
					</div>
				</section>

				{/* Analytics Dashboard */}
				<DashboardPanel
					ws={ws}
					runId={manifest.runId}
					columns={manifest.columns}
				/>

				{/* Step Verification Audit Trail */}
				{manifest.stepEffects.length > 0 ? (
					<details
						className="kn-surface p-3.5 results-audit-trail"
						data-testid="results-audit-trail"
					>
						<summary className="cursor-pointer font-bold text-[13px] flex items-center justify-between gap-2 select-none">
							<span className="flex items-center gap-2">
								<History
									size={15}
									style={{ color: "var(--color-accent-ink)" }}
								/>
								{tr(
									ws.locale,
									`Nhật ký kiểm chứng từng bước (${manifest.stepEffects.length} bước)`,
									`Step-by-step Verification Audit Trail (${manifest.stepEffects.length} steps)`,
								)}
							</span>
							<span
								className="text-[11px] font-mono-code font-normal"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Bấm để mở rộng / thu gọn",
									"Click to expand / collapse",
								)}
							</span>
						</summary>
						<div className="mt-3 flex flex-col gap-2">
							{manifest.stepEffects.map((eff, idx) => {
								const stepObj = ws.plan.steps.find((s) => s.id === eff.stepId);
								const human = stepObj
									? describeStepHuman(stepObj, manifest.columns, ws.locale)
									: { title: eff.op, subtitle: eff.stepId };
								return (
									<div
										key={eff.stepId}
										className="kn-card-muted p-2.5 flex items-center justify-between gap-2 flex-wrap text-[12px]"
									>
										<div className="min-w-0">
											<div className="font-semibold">
												{idx + 1}. {human.title}
											</div>
											<div
												className="text-[11px] font-mono-code"
												style={{ color: "var(--color-text-secondary)" }}
											>
												{human.subtitle}
											</div>
										</div>
										<div className="flex items-center gap-1.5 flex-wrap font-mono-code text-[11px]">
											<span className="kn-pill">
												{eff.inputRowCount.toLocaleString()} →{" "}
												{eff.outputRowCount.toLocaleString()}
											</span>
											{eff.modifiedCellCount > 0 ? (
												<span className="kn-pill kn-pill-mint">
													~{eff.modifiedCellCount.toLocaleString()}{" "}
													{tr(ws.locale, "ô sửa", "mod")}
												</span>
											) : null}
											{eff.removedRowCount > 0 ? (
												<span className="kn-pill kn-pill-warn">
													-{eff.removedRowCount.toLocaleString()}{" "}
													{tr(ws.locale, "dòng", "rm")}
												</span>
											) : null}
											{eff.flaggedCellCount > 0 || eff.warnings.length > 0 ? (
												<span className="kn-pill kn-pill-error">
													{eff.flaggedCellCount}{" "}
													{tr(ws.locale, "gắn cờ", "flagged")} ·{" "}
													{eff.warnings.length}{" "}
													{tr(ws.locale, "cảnh báo", "warn")}
												</span>
											) : null}
										</div>
									</div>
								);
							})}
						</div>
					</details>
				) : null}

				{/* Quarantine / Rejected Rows Inspector */}
				{manifest.stepEffects.some(
					(eff) => eff.removedRowCount > 0 || eff.flaggedCellCount > 0,
				) ? (
					<details
						className="kn-surface p-3.5"
						data-testid="quarantine-inspector-panel"
					>
						<summary className="cursor-pointer font-bold text-[13px] flex items-center justify-between gap-2 select-none">
							<span className="flex items-center gap-2">
								<FilterX
									size={15}
									style={{ color: "var(--color-warning-ink)" }}
								/>
								{tr(
									ws.locale,
									`Dòng bị loại / cách ly theo bước (-${removedTotal.toLocaleString()} dòng)`,
									`Quarantined / Rejected Rows by Step (-${removedTotal.toLocaleString()} rows)`,
								)}
							</span>
							<span
								className="text-[11px] font-mono-code font-normal"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Mở để tải CSV từng bước bị loại",
									"Expand to export rejected CSV",
								)}
							</span>
						</summary>
						<div className="mt-3 flex flex-col gap-2">
							{manifest.stepEffects
								.filter(
									(eff) => eff.removedRowCount > 0 || eff.flaggedCellCount > 0,
								)
								.map((eff) => {
									const stepObj = ws.plan.steps.find(
										(s) => s.id === eff.stepId,
									);
									const human = stepObj
										? describeStepHuman(stepObj, manifest.columns, ws.locale)
										: { title: eff.op, subtitle: eff.stepId };
									return (
										<div
											key={eff.stepId}
											className="kn-card-muted p-2.5 flex items-center justify-between gap-2 flex-wrap text-[12px]"
										>
											<div className="min-w-0">
												<div className="font-semibold">{human.title}</div>
												<div
													className="text-[11px] font-mono-code"
													style={{ color: "var(--color-text-secondary)" }}
												>
													-{eff.removedRowCount.toLocaleString()}{" "}
													{tr(ws.locale, "dòng bị loại", "removed")} ·{" "}
													{eff.removedRowCount > 0 && (
														<p>
															{rejectionReason(
																stepObj,
																manifest.columns,
																ws.locale,
															)}
														</p>
													)}
													{eff.flaggedCellCount.toLocaleString()}{" "}
													{tr(ws.locale, "ô gắn cờ", "flagged")}
												</div>
											</div>
											<div className="flex items-center gap-2">
												<button
													type="button"
													className="kn-btn kn-btn-sm"
													onClick={() => void ws.inspectNode(eff.stepId, true)}
												>
													{tr(ws.locale, "Xem chi tiết", "Inspect")}
												</button>
												<button
													type="button"
													className="kn-btn kn-btn-sm kn-btn-warn"
													onClick={() =>
														void ws.exportVerified("csv", eff.stepId)
													}
												>
													<Download size={13} />
													{tr(
														ws.locale,
														"Tải dòng bị loại (.csv)",
														"Export Rejected CSV",
													)}
												</button>
											</div>
										</div>
									);
								})}
						</div>
					</details>
				) : null}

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
						totalRowCount={ws.verifiedGrid.total}
						onServerSearch={ws.searchVerifiedRows}
						locale={ws.locale}
						maxHeight={320}
					/>
				</section>
			</div>
		</div>
	);
}
