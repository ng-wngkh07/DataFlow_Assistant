import {
	AlertTriangle,
	CheckCircle2,
	FileSpreadsheet,
	Filter,
	Info,
	Table2,
	UploadCloud,
	Wrench,
	X,
} from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import type {
	ColumnRole,
	DiagnosticRecord,
	PolicySnapshot,
	PreviewRowSample,
	ProfileReport,
	SnapshotDescriptor,
} from "../../domain/index.ts";
import { formatDiagnosticTitle, type Locale, t } from "../i18n.ts";
import { BoundRuleEditor } from "./BoundRuleEditor.tsx";
import { type ColumnQuickAction, DataGrid } from "./DataGrid.tsx";

export interface NeedsInputContext {
	format: "csv" | "xlsx" | "json";
	file?: File;
	bytes?: Uint8Array;
	availableSheets?: string[];
	headerChoice?: { sheetName: string; index: number };
	candidateTables?: string[];
	csvCandidates?: {
		delimiters: ("," | ";" | "\t")[];
		singleColumn: boolean;
		sampleLines: string[];
	};
}

import { WelcomeBlueprint } from "./WelcomeBlueprint.tsx";

interface ImportStageProps {
	busy: boolean;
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
	busy,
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
	const fileInput = useRef<HTMLInputElement>(null);
	const vi = locale === "vi";
	const [csvDelim, setCsvDelim] = useState<"," | ";" | "\t">(",");
	const [csvHeaderRow, setCsvHeaderRow] = useState(0);
	const [csvHasHeader, setCsvHasHeader] = useState(true);

	const handleDrop = (e: DragEvent<HTMLElement>) => {
		e.preventDefault();
		setDragging(false);
		const file = e.dataTransfer.files?.[0];
		if (file && !busy) onFileSelected(file);
	};

	return (
		<section className="flex flex-col gap-5">
			<input
				ref={fileInput}
				type="file"
				data-testid="file-input"
				hidden
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					event.currentTarget.value = "";
					if (file && !busy) onFileSelected(file);
				}}
			/>
			{!descriptor ? (
				<>
					<section className="df-intro">
						<div className="df-intro-copy">
							<h1>
								{vi ? "Bắt đầu với KNdataflow" : "Get started with KNdataflow"}
							</h1>
							<p>
								{vi
									? "Nhập dữ liệu hoặc chạy quy trình mẫu để xem một lần xử lý từ đầu đến cuối."
									: "Import your data or try a sample workflow from input to verified output."}
							</p>
						</div>
						<WelcomeBlueprint
							locale={locale}
							busy={busy}
							onRun={onRunSampleRecipe}
						/>
					</section>
					<div className="df-start-grid">
						<section
							className="df-card df-upload"
							aria-label={t(locale, "stageImport")}
							data-dragging={dragging}
							onDragOver={(event) => {
								event.preventDefault();
								setDragging(!busy);
							}}
							onDragLeave={() => setDragging(false)}
							onDrop={handleDrop}
						>
							<span className="df-upload-icon">
								<UploadCloud size={23} aria-hidden="true" />
							</span>
							<h2>{vi ? "Thêm bảng dữ liệu" : "Add a data table"}</h2>
							<p>{t(locale, "dropTitle")}</p>
							<p>{t(locale, "dropSub")}</p>
							<button
								type="button"
								className="df-btn-primary df-action"
								disabled={busy}
								onClick={() => fileInput.current?.click()}
							>
								{t(locale, "chooseFileBtn")}
							</button>
						</section>
						<section className="df-card df-start-options">
							<label>
								<strong>
									{vi ? "Mục tiêu xử lý" : "Processing goal"}{" "}
									<small>{vi ? "Tùy chọn" : "Optional"}</small>
								</strong>
								<input
									type="text"
									data-testid="stage1-nl-input"
									value={welcomeGoal}
									onChange={(event) => onWelcomeGoalChange(event.target.value)}
									placeholder={
										vi
											? "Ví dụ: Tạo cột doanh thu = giá × số lượng"
											: "Example: Create revenue = price × quantity"
									}
								/>
							</label>
							<div>
								<h2>{vi ? "Dữ liệu mẫu" : "Sample datasets"}</h2>
								<div className="df-sample-actions">
									<button
										type="button"
										className="df-control"
										data-testid="load-sample-f04"
										disabled={busy}
										onClick={onLoadSampleF04}
									>
										{t(locale, "loadSampleBtn")}
									</button>
									<button
										type="button"
										className="df-control"
										data-testid="load-sample-f06"
										disabled={busy}
										onClick={onLoadSampleF06}
									>
										{t(locale, "loadSampleLargeBtn")}
									</button>
									<button
										type="button"
										className="df-control"
										data-testid="load-sample-retail"
										disabled={busy}
										onClick={() =>
											onLoadSampleCsv(
												"product,price,quantity\nBook,9.99,2\nPen,1.5,3\nBook,9.99,2",
											)
										}
									>
										{vi ? "Bán lẻ" : "Retail"}
									</button>
									<button
										type="button"
										className="df-control"
										data-testid="load-sample-hotel"
										disabled={busy}
										onClick={() =>
											onLoadSampleCsv(
												"booking,room,nights\n0001,Single,2\n0002,Double,4\n0003,Double,1",
											)
										}
									>
										{vi ? "Khách sạn" : "Hotel"}
									</button>
								</div>
							</div>
						</section>
					</div>
				</>
			) : (
				<section className="df-card df-dataset">
					<span className="df-upload-icon">
						<FileSpreadsheet size={22} aria-hidden="true" />
					</span>
					<div>
						<h1>{vi ? "Khám phá dữ liệu nguồn" : "Explore source data"}</h1>
						<p>
							{descriptor.format.toUpperCase()} ·{" "}
							{descriptor.rowCount.toLocaleString(locale)}{" "}
							{vi ? "dòng" : "rows"} × {descriptor.columns.length}{" "}
							{vi ? "cột" : "columns"} ·{" "}
							{(descriptor.fileByteLength / 1024).toFixed(1)} KiB ·{" "}
							{descriptor.inferredContext} ·{" "}
							{profile?.engineMode === "duckdb_columnar"
								? "DuckDB"
								: "Canonical"}
						</p>
					</div>
					<div className="df-sample-actions">
						<button
							type="button"
							className="df-control"
							disabled={busy}
							onClick={() => fileInput.current?.click()}
						>
							{vi ? "Đổi file" : "Replace file"}
						</button>
						<button
							type="button"
							className="df-btn-primary df-action"
							disabled={busy}
							onClick={onGoToPlan}
						>
							{vi ? "Lập quy trình" : "Build workflow"} →
						</button>
					</div>
				</section>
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

					{needsInput.headerChoice && (
						<form
							onSubmit={(e) => {
								e.preventDefault();
								const form = new FormData(e.currentTarget);
								onResolveNeedsInput({
									sheetName: needsInput.headerChoice?.sheetName,
									headerRowIndex: Number(form.get("row")) - 1,
									hasHeader: form.has("header"),
								});
							}}
						>
							<label>
								Dòng đầu bảng{" "}
								<input
									name="row"
									type="number"
									min={1}
									required
									defaultValue={needsInput.headerChoice.index + 1}
								/>
							</label>
							<label>
								<input name="header" type="checkbox" defaultChecked /> Dòng đầu
								chứa tên cột
							</label>
							<button type="submit">Đọc bảng đã chọn</button>
						</form>
					)}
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

					<BoundRuleEditor
						columns={profile.columnProfiles}
						policy={policy}
						onChange={onPolicyChange}
					/>
					{profile.formulaAudits.length > 0 && (
						<label>
							<input
								type="checkbox"
								checked={policy.formulaComparison !== "undecided"}
								onChange={(e) =>
									onPolicyChange({
										...policy,
										formulaComparison: e.target.checked
											? "default"
											: "undecided",
									})
								}
							/>{" "}
							Dùng sai số đối chiếu công thức mặc định (10⁻⁹)
						</label>
					)}
					{/* Sub-Tabs: Diagnostics & Formulas | Column Profiles & Policy | Raw Data Grid */}
					<div className="df-card p-4 flex flex-col gap-4">
						<div
							className="flex flex-wrap items-center justify-between gap-2 border-b pb-3"
							style={{ borderColor: "var(--border-subtle)" }}
						>
							<div className="df-tabstrip">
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
										aria-pressed={activeTab === tabId}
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
												<label>
													<input
														type="checkbox"
														aria-label={`Required for ${cp.displayLabel}`}
														checked={policy.requiredColumns.includes(
															cp.columnId,
														)}
														disabled={
															!policy.requiredColumns.includes(cp.columnId) &&
															policy.requiredColumns.length >= 100
														}
														onChange={(e) =>
															onPolicyChange({
																...policy,
																requiredColumns: e.target.checked
																	? [...policy.requiredColumns, cp.columnId]
																	: policy.requiredColumns.filter(
																			(id) => id !== cp.columnId,
																		),
															})
														}
													/>
													{locale === "vi"
														? " Bắt buộc có giá trị"
														: " Required value"}
												</label>
												<label>
													{locale === "vi" ? "Kiểu đích " : "Target type "}
													<select
														aria-label={`Target type for ${cp.displayLabel}`}
														value={policy.columnTargetTypes[cp.columnId] ?? ""}
														onChange={(e) => {
															const types = { ...policy.columnTargetTypes };
															const value = e.target.value as
																| PolicySnapshot["columnTargetTypes"][string]
																| "";
															if (value) types[cp.columnId] = value;
															else delete types[cp.columnId];
															onPolicyChange({
																...policy,
																columnTargetTypes: types,
															});
														}}
													>
														<option value="">
															{locale === "vi"
																? "Chưa xác nhận"
																: "Unspecified"}
														</option>
														{Object.entries({
															text: ["Văn bản", "Text"],
															integer: ["Số nguyên", "Integer"],
															decimal: ["Số thập phân", "Decimal"],
															date: ["Ngày", "Date"],
															timestamp: ["Ngày giờ", "Timestamp"],
															boolean: ["Đúng/sai", "Boolean"],
														}).map(([type, labels]) => (
															<option key={type} value={type}>
																{labels[locale === "vi" ? 0 : 1]}
															</option>
														))}
													</select>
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
