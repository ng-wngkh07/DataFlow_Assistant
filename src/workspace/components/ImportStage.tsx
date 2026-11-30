import {
	AlertTriangle,
	CheckCircle2,
	Database,
	FileSpreadsheet,
	Filter,
	Info,
	Sparkles,
	Table2,
	UploadCloud,
	Wrench,
	X,
} from "lucide-react";
import { type DragEvent, useState } from "react";
import type {
	ColumnRole,
	DiagnosticRecord,
	PolicySnapshot,
	PreviewRowSample,
	ProfileReport,
	SnapshotDescriptor,
} from "../../domain/index.ts";
import { formatDiagnosticTitle, type Locale, t } from "../i18n.ts";
import { type ColumnQuickAction, DataGrid } from "./DataGrid.tsx";

export interface NeedsInputContext {
	format: "csv" | "xlsx" | "json";
	file?: File;
	bytes?: Uint8Array;
	availableSheets?: string[];
	candidateTables?: string[];
	csvCandidates?: {
		delimiters: ("," | ";" | "\t")[];
		singleColumn: boolean;
		sampleLines: string[];
	};
}

import { WelcomeBlueprint } from "./WelcomeBlueprint.tsx";

interface ImportStageProps {
	activeTab: "diagnostics" | "columns" | "raw";
	onTabChange: (tab: "diagnostics" | "columns" | "raw") => void;
	welcomeGoal: string;
	onWelcomeGoalChange: (goal: string) => void;
	onRunSampleRecipe: () => void;
	onLoadSampleCsv: (csv: string) => void;
	locale: Locale;
	descriptor: SnapshotDescriptor | null;
	profile: ProfileReport | null;
	policy: PolicySnapshot;
	needsInput: NeedsInputContext | null;
	rawRows: readonly PreviewRowSample[];
	rawTotal: number;
	rawPage: number;
	activeFilterLabel: string | null;
	onFileSelected: (file: File) => void;
	onLoadSampleF04: () => void;
	onLoadSampleF06: () => void;
	onResolveNeedsInput: (options: Record<string, unknown>) => void;
	onRawPageChange: (page: number) => void;
	onFilterByDiagnostic: (label: string, rids: number[] | undefined) => void;
	onClearFilter: () => void;
	onQuickFixDiagnostic: (diag: DiagnosticRecord) => void;
	onColumnQuickAction?: (columnId: string, action: ColumnQuickAction) => void;
	onPolicyChange: (nextPolicy: PolicySnapshot) => void;
	onGoToPlan: () => void;
}

export function ImportStage({
	activeTab,
	onTabChange,
	welcomeGoal,
	onWelcomeGoalChange,
	onRunSampleRecipe,
	onLoadSampleCsv,
	locale,
	descriptor,
	profile,
	policy,
	needsInput,
	rawRows,
	rawTotal,
	rawPage,
	activeFilterLabel,
	onFileSelected,
	onLoadSampleF04,
	onLoadSampleF06,
	onResolveNeedsInput,
	onRawPageChange,
	onFilterByDiagnostic,
	onClearFilter,
	onQuickFixDiagnostic,
	onColumnQuickAction,
	onPolicyChange,
	onGoToPlan,
}: ImportStageProps) {
	const [dragging, setDragging] = useState(false);
	const [csvDelim, setCsvDelim] = useState<"," | ";" | "\t">(",");
	const [csvHeaderRow, setCsvHeaderRow] = useState(0);
	const [csvHasHeader, setCsvHasHeader] = useState(true);

	const handleDrop = (e: DragEvent<HTMLElement>) => {
		e.preventDefault();
		setDragging(false);
		const file = e.dataTransfer.files?.[0];
		if (file) onFileSelected(file);
	};

	return (
		<section className="flex flex-col gap-5">
			{/* Drag & Drop Ingestion Zone */}
			<section
				aria-label={t(locale, "stageImport")}
				onDragOver={(e) => {
					e.preventDefault();
					setDragging(true);
				}}
				onDragLeave={() => setDragging(false)}
				onDrop={handleDrop}
				className="df-card p-6 border-2 border-dashed transition-all flex flex-col md:flex-row items-center justify-between gap-4"
				style={{
					borderColor: dragging
						? "var(--accent-primary)"
						: "var(--border-strong)",
					backgroundColor: dragging
						? "var(--accent-soft)"
						: "var(--bg-surface)",
				}}
			>
				<div className="flex items-start gap-4">
					<div
						className="p-3 rounded-xl shrink-0"
						style={{
							backgroundColor: "var(--accent-soft)",
							color: "var(--accent-primary)",
						}}
					>
						<UploadCloud className="w-7 h-7" />
					</div>
					<div className="flex flex-col gap-1">
						<h2 className="text-base font-bold">{t(locale, "dropTitle")}</h2>
						<p className="text-xs" style={{ color: "var(--text-secondary)" }}>
							{t(locale, "dropSub")}
						</p>
						<div className="flex flex-wrap gap-2 mt-2">
							<label className="df-btn-primary px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
								<FileSpreadsheet className="w-4 h-4" />
								{t(locale, "chooseFileBtn")}
								<input
									type="file"
									accept=".csv,.xlsx,.json"
									data-testid="file-input"
									className="hidden"
									onChange={(e) => {
										const f = e.target.files?.[0];
										if (f) onFileSelected(f);
									}}
								/>
							</label>
							<button
								type="button"
								data-testid="load-sample-f04"
								className="df-btn-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1.5"
								onClick={onLoadSampleF04}
							>
								<Sparkles
									className="w-3.5 h-3.5"
									style={{ color: "var(--accent-primary)" }}
								/>
								{t(locale, "loadSampleBtn")}
							</button>
							<button
								type="button"
								data-testid="load-sample-f06"
								className="df-btn-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1.5"
								onClick={onLoadSampleF06}
							>
								<Database className="w-3.5 h-3.5" />
								{t(locale, "loadSampleLargeBtn")}
							</button>
							<button
								type="button"
								className="df-btn-secondary px-3 py-2 rounded-lg text-xs"
								data-testid="load-sample-retail"
								onClick={() =>
									onLoadSampleCsv(
										"product,price,quantity\nBook,9.99,2\nPen,1.5,3\nBook,9.99,2",
									)
								}
							>
								{locale === "vi" ? "Mẫu bán lẻ" : "Retail sample"}
							</button>
							<button
								type="button"
								className="df-btn-secondary px-3 py-2 rounded-lg text-xs"
								data-testid="load-sample-hotel"
								onClick={() =>
									onLoadSampleCsv(
										"booking,room,nights\n0001,Single,2\n0002,Double,4\n0003,Double,1",
									)
								}
							>
								{locale === "vi" ? "Mẫu khách sạn" : "Hotel sample"}
							</button>
						</div>
					</div>
				</div>

				{descriptor && (
					<div
						className="rounded-lg border px-4 py-3 text-xs flex flex-col gap-1 min-w-[220px]"
						style={{
							backgroundColor: "var(--bg-muted)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<div className="flex items-center justify-between font-semibold">
							<span>{descriptor.format.toUpperCase()}</span>
							<span
								className="px-2 py-0.5 rounded-full text-[10px]"
								style={{
									backgroundColor: "var(--status-ok-bg)",
									color: "var(--status-ok)",
								}}
							>
								{profile?.engineMode === "duckdb_columnar"
									? "DuckDB Columnar"
									: "Canonical Exact"}
							</span>
						</div>
						<div>
							<strong>{descriptor.rowCount.toLocaleString()}</strong> rows ×{" "}
							<strong>{descriptor.columns.length}</strong> cols
						</div>
						<div style={{ color: "var(--text-secondary)" }}>
							Size: {(descriptor.fileByteLength / 1024).toFixed(1)} KiB ·
							Context: <strong>{descriptor.inferredContext}</strong>
						</div>
						<button
							type="button"
							className="df-btn-primary mt-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer"
							onClick={onGoToPlan}
						>
							{locale === "vi"
								? "Sang Lập kế hoạch →"
								: "Go to Plan & Preview →"}
						</button>
					</div>
				)}
			</section>

			{!descriptor && (
				<>
					<label className="df-card p-4 flex flex-col gap-2 text-sm">
						{locale === "vi"
							? "Mục tiêu xử lý dữ liệu"
							: "Data processing goal"}
						<input
							type="text"
							data-testid="stage1-nl-input"
							value={welcomeGoal}
							onChange={(event) => onWelcomeGoalChange(event.target.value)}
							className="border rounded-md px-3 py-2 w-full"
							placeholder={
								locale === "vi" ? "Mô tả mục tiêu" : "Describe your goal"
							}
						/>
					</label>
					<WelcomeBlueprint locale={locale} onRun={onRunSampleRecipe} />
				</>
			)}

			{/* Complete NEEDS_INPUT Resolver for CSV / XLSX / JSON */}
			{needsInput && (
				<div
					className="df-card p-4 flex flex-col gap-3 border-l-4"
					style={{ borderLeftColor: "var(--status-warn)" }}
				>
					<div className="flex items-center gap-2 font-bold text-sm">
						<AlertTriangle
							className="w-4 h-4"
							style={{ color: "var(--status-warn)" }}
						/>
						<span>
							{locale === "vi"
								? "Cần xác nhận cấu trúc đọc file trước khi nạp"
								: "Layout confirmation required before import"}
						</span>
					</div>

					{needsInput.availableSheets && (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span>
								{locale === "vi"
									? "Chọn sheet hiển thị:"
									: "Choose visible sheet:"}
							</span>
							{needsInput.availableSheets.map((sheet) => (
								<button
									key={sheet}
									type="button"
									className="df-btn-primary px-3 py-1.5 rounded-md cursor-pointer"
									onClick={() => onResolveNeedsInput({ sheetName: sheet })}
								>
									{sheet}
								</button>
							))}
						</div>
					)}

					{needsInput.candidateTables && (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span>
								{locale === "vi"
									? "Chọn bảng JSON:"
									: "Choose JSON array property:"}
							</span>
							{needsInput.candidateTables.map((tbl) => (
								<button
									key={tbl}
									type="button"
									className="df-btn-primary px-3 py-1.5 rounded-md cursor-pointer"
									onClick={() => onResolveNeedsInput({ tablePath: tbl })}
								>
									{tbl}
								</button>
							))}
						</div>
					)}

					{needsInput.csvCandidates && (
						<div className="flex flex-col gap-3 text-xs">
							<div className="flex flex-wrap items-center gap-3">
								<label className="flex items-center gap-1.5">
									Delimiter:
									<select
										value={csvDelim}
										onChange={(e) =>
											setCsvDelim(e.target.value as "," | ";" | "\t")
										}
										className="px-2 py-1 rounded border"
										style={{
											backgroundColor: "var(--bg-canvas)",
											borderColor: "var(--border-subtle)",
										}}
									>
										<option value=",">Comma (,)</option>
										<option value=";">Semicolon (;)</option>
										<option value={"\t"}>Tab (\t)</option>
									</select>
								</label>
								<label className="flex items-center gap-1.5">
									Header row offset:
									<input
										type="number"
										min={0}
										max={20}
										value={csvHeaderRow}
										onChange={(e) =>
											setCsvHeaderRow(Math.max(0, Number(e.target.value)))
										}
										className="px-2 py-1 rounded border w-16"
										style={{
											backgroundColor: "var(--bg-canvas)",
											borderColor: "var(--border-subtle)",
										}}
									/>
								</label>
								<label className="flex items-center gap-1.5">
									<input
										type="checkbox"
										checked={csvHasHeader}
										onChange={(e) => setCsvHasHeader(e.target.checked)}
									/>
									First row is header
								</label>
								<button
									type="button"
									className="df-btn-primary px-3 py-1.5 rounded-md font-semibold cursor-pointer"
									onClick={() =>
										onResolveNeedsInput({
											delimiter: csvDelim,
											hasHeader: csvHasHeader,
											headerRowIndex: csvHeaderRow,
											confirmSingleColumn: true,
										})
									}
								>
									{locale === "vi" ? "Xác nhận & Nạp bảng" : "Confirm & Import"}
								</button>
							</div>
							{needsInput.csvCandidates.sampleLines.length > 0 && (
								<pre
									className="p-2.5 rounded border overflow-auto max-h-28 text-[11px]"
									style={{
										backgroundColor: "var(--bg-canvas)",
										borderColor: "var(--border-subtle)",
									}}
								>
									{needsInput.csvCandidates.sampleLines.join("\n")}
								</pre>
							)}
						</div>
					)}
				</div>
			)}

			{/* Health Score 4-Card KPI Breakdown */}
			{descriptor && profile && (
				<>
					<div className="df-card p-5 flex flex-col gap-4">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div>
								<h2 className="text-base font-bold">
									{t(locale, "healthTitle")}
								</h2>
								<p
									className="text-xs"
									style={{ color: "var(--text-secondary)" }}
								>
									{t(locale, "healthHint")}
								</p>
							</div>
							<div className="flex items-baseline gap-2">
								<span
									className="text-3xl font-extrabold tracking-tight"
									data-testid="health-score"
									style={{
										color:
											(profile.health.score ?? 0) >= 85
												? "var(--status-ok)"
												: (profile.health.score ?? 0) >= 60
													? "var(--status-warn)"
													: "var(--status-err)",
									}}
								>
									{profile.health.score !== null
										? `${profile.health.score.toFixed(1)}%`
										: t(locale, "unavailable")}
								</span>
							</div>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
							{(
								[
									[
										"completeness",
										t(locale, "completeness"),
										profile.health.completeness,
									],
									[
										"uniqueness",
										t(locale, "uniqueness"),
										profile.health.uniqueness,
									],
									["validity", t(locale, "validity"), profile.health.validity],
									[
										"consistency",
										t(locale, "consistency"),
										profile.health.consistency,
									],
								] as const
							).map(([key, label, comp]) => {
								const pct =
									comp.available && comp.ratio !== null
										? comp.ratio * 100
										: null;
								return (
									<div
										key={key}
										className="rounded-lg border p-3 flex flex-col gap-2"
										style={{
											backgroundColor: "var(--bg-muted)",
											borderColor: "var(--border-subtle)",
										}}
									>
										<div className="flex items-center justify-between text-xs font-semibold">
											<span>{label}</span>
											<span>{pct !== null ? `${pct.toFixed(1)}%` : "N/A"}</span>
										</div>
										<div
											className="w-full h-2 rounded-full overflow-hidden"
											style={{ backgroundColor: "var(--border-subtle)" }}
										>
											<div
												className="h-full rounded-full transition-all"
												style={{
													width: `${pct ?? 0}%`,
													backgroundColor:
														pct === null
															? "var(--text-muted)"
															: pct >= 90
																? "var(--status-ok)"
																: pct >= 70
																	? "var(--status-warn)"
																	: "var(--status-err)",
												}}
											/>
										</div>
										<div
											className="text-[11px]"
											style={{ color: "var(--text-muted)" }}
										>
											{comp.available
												? `${comp.numerator.toLocaleString()} / ${comp.denominator.toLocaleString()}`
												: t(locale, "unavailable")}
										</div>
									</div>
								);
							})}
						</div>
					</div>

					{/* Sub-Tabs: Diagnostics & Formulas | Column Profiles & Policy | Raw Data Grid */}
					<div className="df-card p-4 flex flex-col gap-4">
						<div
							className="flex flex-wrap items-center justify-between gap-2 border-b pb-3"
							style={{ borderColor: "var(--border-subtle)" }}
						>
							<div className="flex flex-wrap gap-2">
								{(
									[
										[
											"diagnostics",
											locale === "vi"
												? `Chẩn đoán & Công thức (${profile.diagnostics.length})`
												: `Diagnostics & Formulas (${profile.diagnostics.length})`,
										],
										[
											"columns",
											locale === "vi"
												? `Hồ sơ cột & Policy (${profile.columnProfiles.length})`
												: `Column Profiles & Policy (${profile.columnProfiles.length})`,
										],
										[
											"raw",
											locale === "vi"
												? `Bảng dữ liệu gốc (${rawTotal.toLocaleString()} dòng)`
												: `Raw Data Grid (${rawTotal.toLocaleString()} rows)`,
										],
									] as const
								).map(([tabId, tabLabel]) => (
									<button
										key={tabId}
										type="button"
										className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border"
										style={{
											backgroundColor:
												activeTab === tabId
													? "var(--accent-primary)"
													: "var(--bg-muted)",
											color:
												activeTab === tabId
													? "var(--accent-contrast)"
													: "var(--text-primary)",
											borderColor:
												activeTab === tabId
													? "var(--accent-primary)"
													: "var(--border-subtle)",
										}}
										onClick={() => onTabChange(tabId)}
									>
										{tabLabel}
									</button>
								))}
							</div>

							{activeFilterLabel && (
								<div
									className="flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium"
									style={{
										backgroundColor: "var(--status-warn-bg)",
										color: "var(--status-warn)",
									}}
								>
									<Filter className="w-3.5 h-3.5" />
									<span>{activeFilterLabel}</span>
									<button
										type="button"
										aria-label="Clear diagnostic row filter"
										className="cursor-pointer"
										onClick={onClearFilter}
									>
										<X className="w-3.5 h-3.5" />
									</button>
								</div>
							)}
						</div>

						{activeTab === "diagnostics" && (
							<div className="flex flex-col gap-2">
								{profile.diagnostics.length === 0 ? (
									<div
										className="p-6 text-center rounded-lg border flex flex-col items-center gap-2 text-sm"
										style={{
											borderColor: "var(--border-subtle)",
											color: "var(--status-ok)",
										}}
									>
										<CheckCircle2 className="w-6 h-6" />
										<span>
											{locale === "vi"
												? "Không phát hiện vấn đề chất lượng nào trong bảng."
												: "No quality issues detected in this table."}
										</span>
									</div>
								) : (
									profile.diagnostics.map((d) => {
										const sevColor =
											d.severity === "error"
												? "var(--status-err)"
												: d.severity === "warning"
													? "var(--status-warn)"
													: "var(--accent-primary)";
										const sevBg =
											d.severity === "error"
												? "var(--status-err-bg)"
												: d.severity === "warning"
													? "var(--status-warn-bg)"
													: "var(--accent-soft)";
										return (
											<div
												key={d.id}
												className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
												style={{
													borderColor: "var(--border-subtle)",
													backgroundColor: "var(--bg-muted)",
												}}
											>
												<div className="flex items-start gap-2.5">
													<span
														className="px-2 py-0.5 rounded font-mono font-bold shrink-0"
														style={{ backgroundColor: sevBg, color: sevColor }}
													>
														{d.family}
													</span>
													<div className="flex flex-col gap-0.5">
														<span className="font-semibold">
															{formatDiagnosticTitle(d, locale)}
														</span>
														<span style={{ color: "var(--text-muted)" }}>
															Scope: <code>{d.scope}</code> · Status:{" "}
															<code>{d.status}</code>
															{d.denominator
																? ` · ${d.count}/${d.denominator}`
																: ""}
														</span>
													</div>
												</div>

												<div className="flex items-center gap-2">
													{d.affectedRids && d.affectedRids.length > 0 && (
														<button
															type="button"
															className="df-btn-secondary px-2.5 py-1.5 rounded-md cursor-pointer inline-flex items-center gap-1"
															onClick={() => {
																onFilterByDiagnostic(
																	`${d.family} (${d.count})`,
																	d.affectedRids,
																);
																onTabChange("raw");
															}}
														>
															<Table2 className="w-3.5 h-3.5" />
															{locale === "vi"
																? "Xem dòng lỗi"
																: "Inspect Rows"}
														</button>
													)}
													{d.suggestedOp && (
														<button
															type="button"
															className="df-btn-primary px-2.5 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1"
															onClick={() => onQuickFixDiagnostic(d)}
														>
															<Wrench className="w-3.5 h-3.5" />
															{locale === "vi" ? "+ Sửa ngay" : "+ Quick Fix"}
														</button>
													)}
												</div>
											</div>
										);
									})
								)}

								{profile.formulaAudits.length > 0 && (
									<div className="mt-3 flex flex-col gap-2">
										<h3 className="text-xs font-bold flex items-center gap-1.5">
											<Info
												className="w-4 h-4"
												style={{ color: "var(--accent-primary)" }}
											/>
											Excel Formula Audits ({profile.formulaAudits.length})
										</h3>
										<div
											className="overflow-auto rounded-lg border"
											style={{ borderColor: "var(--border-subtle)" }}
										>
											<table className="w-full text-xs border-collapse">
												<thead style={{ backgroundColor: "var(--bg-muted)" }}>
													<tr>
														<th className="p-2 text-left border-b">Cell</th>
														<th className="p-2 text-left border-b">Formula</th>
														<th className="p-2 text-left border-b">Cache</th>
														<th className="p-2 text-left border-b">
															Eval Status
														</th>
														<th className="p-2 text-left border-b">
															Cached vs Expected
														</th>
													</tr>
												</thead>
												<tbody>
													{profile.formulaAudits.map((fa) => (
														<tr
															key={`${fa.sheetId}-${fa.address}`}
															className="border-b"
														>
															<td className="p-2 font-mono">{fa.address}</td>
															<td className="p-2 font-mono">{fa.formula}</td>
															<td className="p-2">{fa.cacheStatus}</td>
															<td className="p-2 font-semibold">
																{fa.evalStatus}
															</td>
															<td className="p-2 font-mono">
																{String(fa.cachedValue ?? "∅")} →{" "}
																{fa.expectedValue !== null
																	? fa.expectedValue
																	: "N/A"}
															</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									</div>
								)}
							</div>
						)}

						{activeTab === "columns" && (
							<div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
								{profile.columnProfiles.map((cp) => {
									const nonMissingPct =
										cp.totalRows > 0
											? ((cp.totalRows - cp.missingCount) / cp.totalRows) * 100
											: 0;
									const currentRole =
										policy.columnRoles[cp.columnId] ?? cp.inferredRole;
									const hasNaTokens =
										(policy.missingTokensByColumn[cp.columnId]?.length ?? 0) >
										0;

									return (
										<div
											key={cp.columnId}
											className="rounded-lg border p-3.5 flex flex-col gap-2 text-xs"
											style={{
												borderColor: "var(--border-subtle)",
												backgroundColor: "var(--bg-muted)",
											}}
										>
											<div className="flex items-center justify-between gap-2">
												<strong className="truncate">{cp.displayLabel}</strong>
												<span
													className="font-mono text-[10px] px-1.5 py-0.5 rounded"
													style={{
														backgroundColor: "var(--accent-soft)",
														color: "var(--accent-primary)",
													}}
												>
													{cp.columnId} · {cp.inferredType}
												</span>
											</div>

											<div
												className="flex items-center justify-between text-[11px]"
												style={{ color: "var(--text-secondary)" }}
											>
												<span>Filled: {nonMissingPct.toFixed(0)}%</span>
												<span>
													Distinct: {cp.distinctCount.toLocaleString()}
												</span>
												<span>Missing: {cp.missingCount.toLocaleString()}</span>
											</div>

											<div
												className="w-full h-1.5 rounded-full overflow-hidden"
												style={{ backgroundColor: "var(--border-subtle)" }}
											>
												<div
													className="h-full"
													style={{
														width: `${nonMissingPct}%`,
														backgroundColor: "var(--accent-primary)",
													}}
												/>
											</div>

											{cp.sampleValues.length > 0 && (
												<div className="flex flex-wrap gap-1">
													{cp.sampleValues.slice(0, 4).map((sv) => (
														<span
															key={sv}
															className="px-1.5 py-0.5 rounded border text-[10px] truncate max-w-[110px]"
															style={{
																backgroundColor: "var(--bg-surface)",
																borderColor: "var(--border-subtle)",
															}}
														>
															{sv}
														</span>
													))}
												</div>
											)}

											<div
												className="pt-2 mt-auto border-t flex flex-wrap items-center justify-between gap-2"
												style={{ borderColor: "var(--border-subtle)" }}
											>
												<select
													aria-label={`Role for ${cp.displayLabel}`}
													value={currentRole}
													className="px-1.5 py-1 rounded border text-[11px]"
													style={{
														backgroundColor: "var(--bg-surface)",
														borderColor: "var(--border-subtle)",
													}}
													onChange={(e) =>
														onPolicyChange({
															...policy,
															columnRoles: {
																...policy.columnRoles,
																[cp.columnId]: e.target.value as ColumnRole,
															},
														})
													}
												>
													<option value="id">ID / Key</option>
													<option value="date">Date</option>
													<option value="currency">Currency</option>
													<option value="metric">Metric</option>
													<option value="category">Category</option>
													<option value="text">Text</option>
													<option value="boolean">Boolean</option>
												</select>

												<label className="flex items-center gap-1 text-[11px] cursor-pointer">
													<input
														type="checkbox"
														checked={hasNaTokens}
														onChange={(e) => {
															const next = { ...policy.missingTokensByColumn };
															if (e.target.checked) {
																next[cp.columnId] = [
																	"N/A",
																	"null",
																	"-",
																	"none",
																];
															} else {
																delete next[cp.columnId];
															}
															onPolicyChange({
																...policy,
																missingTokensByColumn: next,
															});
														}}
													/>
													Treat N/A as missing
												</label>
											</div>
										</div>
									);
								})}
							</div>
						)}

						{activeTab === "raw" && (
							<DataGrid
								columns={descriptor.columns}
								rows={rawRows}
								totalRows={rawTotal}
								page={rawPage}
								pageSize={50}
								onPageChange={onRawPageChange}
								columnProfiles={profile.columnProfiles}
								locale={locale}
								onColumnQuickAction={onColumnQuickAction}
							/>
						)}
					</div>
				</>
			)}
		</section>
	);
}
