import {
	Check,
	Code2,
	Copy,
	GitBranch,
	Maximize2,
	SlidersHorizontal,
	Table2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
	type ColumnDescriptor,
	computePlanLineage,
	describeStepHuman,
	describeStepSql,
	type PlanStep,
	type PreviewReport,
	type PreviewRowSample,
	type ProfileReport,
	type SnapshotDescriptor,
	type StepEffectSummary,
} from "../../domain/index.ts";
import type { Locale } from "../i18n.ts";
import { DataGrid } from "./DataGrid.tsx";
import { StepInspector } from "./StepInspector.tsx";

interface NodeInspectorDrawerProps {
	locale: Locale;
	selectedNodeId: string | null;
	steps: readonly PlanStep[];
	descriptor: SnapshotDescriptor | null;
	profile: ProfileReport | null;
	stepEffects: readonly StepEffectSummary[];
	nodePreview: PreviewReport | null;
	samples: readonly PreviewRowSample[];
	nodePreviewLoading: boolean;
	onUpdateStep: (step: PlanStep) => void;
	onRefreshNodePreview: (nodeId: string) => void;
	onOpenNdv?: (nodeId: string, initialRightTab?: "output" | "rejected") => void;
}

export function NodeInspectorDrawer({
	locale,
	selectedNodeId,
	steps,
	descriptor,
	profile,
	stepEffects,
	nodePreview,
	samples,
	nodePreviewLoading,
	onUpdateStep,
	onRefreshNodePreview,
	onOpenNdv,
}: NodeInspectorDrawerProps) {
	const [tab, setTab] = useState<"config" | "data" | "code" | "lineage">(
		"config",
	);
	const [dataPage, setDataPage] = useState(0);
	const [copiedKind, setCopiedKind] = useState<"sql" | "json" | null>(null);

	const columns: readonly ColumnDescriptor[] = descriptor?.columns ?? [];
	const selectedStep = useMemo(
		() => steps.find((s) => s.id === selectedNodeId) ?? null,
		[steps, selectedNodeId],
	);
	const selectedEffect = useMemo(
		() => stepEffects.find((e) => e.stepId === selectedNodeId) ?? null,
		[stepEffects, selectedNodeId],
	);
	const lineage = useMemo(
		() => computePlanLineage(steps, columns),
		[steps, columns],
	);
	const selectedLineage = useMemo(
		() => lineage.steps.find((s) => s.stepId === selectedNodeId) ?? null,
		[lineage.steps, selectedNodeId],
	);

	const sqlText = useMemo(() => {
		if (selectedStep) return describeStepSql(selectedStep, columns);
		if (selectedNodeId === "source_raw") {
			return `-- Immutable Raw Snapshot\nSELECT * FROM raw_table ORDER BY _rid;`;
		}
		if (selectedNodeId === "profiler_node") {
			return `-- Quality Profiler (Completeness 30% / Uniqueness 25% / Validity 30% / Consistency 15%)\nSELECT COUNT(*), COUNT(DISTINCT *) FROM raw_table;`;
		}
		return `-- Independent Verifier & Export Sink\nSELECT * FROM working_table ORDER BY _rid;`;
	}, [selectedStep, selectedNodeId, columns]);

	const jsonText = useMemo(
		() =>
			selectedStep
				? JSON.stringify(selectedStep, null, 2)
				: JSON.stringify(
						{
							node: selectedNodeId ?? "none",
							rows: descriptor?.rowCount ?? 0,
							columns: columns.length,
						},
						null,
						2,
					),
		[selectedStep, selectedNodeId, descriptor, columns.length],
	);

	const copyText = (kind: "sql" | "json", text: string) => {
		void navigator.clipboard?.writeText(text);
		setCopiedKind(kind);
		setTimeout(() => setCopiedKind(null), 1500);
	};

	const headerTitle = useMemo(() => {
		if (selectedStep) {
			return describeStepHuman(selectedStep, columns, locale).title;
		}
		if (selectedNodeId === "source_raw") {
			return locale === "vi" ? "Nguồn dữ liệu gốc" : "Raw Source Snapshot";
		}
		if (selectedNodeId === "profiler_node") {
			return locale === "vi" ? "Khối Khám & Chẩn đoán" : "Quality Profiler";
		}
		if (selectedNodeId === "verifier_sink") {
			return locale === "vi"
				? "Khối Kiểm chứng & Xuất"
				: "Verifier & Export Sink";
		}
		return locale === "vi" ? "Thanh tra Node" : "Node Inspector";
	}, [selectedStep, selectedNodeId, columns, locale]);

	const pageSize = 20;
	const nodeSampleRows = nodePreview?.sampleRows ?? [];
	const pagedNodeRows = useMemo(
		() => nodeSampleRows.slice(dataPage * pageSize, (dataPage + 1) * pageSize),
		[nodeSampleRows, dataPage],
	);

	return (
		<div
			className="df-card p-3.5 flex flex-col gap-3 h-full"
			data-testid="node-inspector-drawer"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="min-w-0">
					<div className="text-xs font-extrabold truncate">{headerTitle}</div>
					<div
						className="text-[10px] font-mono truncate"
						style={{ color: "var(--text-muted)" }}
					>
						node: {selectedNodeId ?? "—"}
					</div>
				</div>
				{selectedNodeId && (
					<div className="flex items-center gap-1 shrink-0">
						{onOpenNdv && (
							<button
								type="button"
								data-testid="open-ndv-btn"
								className="df-btn-primary px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
								onClick={() => onOpenNdv(selectedNodeId, "output")}
							>
								<Maximize2 className="w-3 h-3" />
								NDV 3 cột
							</button>
						)}
						<button
							type="button"
							className="df-btn-secondary px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer"
							onClick={() => {
								setTab("data");
								setDataPage(0);
								onRefreshNodePreview(selectedNodeId);
							}}
						>
							{locale === "vi" ? "Soi" : "Data"}
						</button>
					</div>
				)}
			</div>

			{/* 4 Inspector Tabs (Config / Data at Node / SQL & JSON / Lineage) */}
			<div
				className="grid grid-cols-4 gap-1 p-1 rounded-lg border"
				style={{
					backgroundColor: "var(--bg-muted)",
					borderColor: "var(--border-subtle)",
				}}
			>
				{(
					[
						[
							"config",
							locale === "vi" ? "Cấu hình" : "Config",
							SlidersHorizontal,
						],
						["data", locale === "vi" ? "Dữ liệu" : "Data", Table2],
						["code", "SQL/JSON", Code2],
						["lineage", "Lineage", GitBranch],
					] as const
				).map(([id, label, Icon]) => {
					const active = tab === id;
					return (
						<button
							key={id}
							type="button"
							data-testid={`inspector-tab-${id}`}
							className="px-2 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer inline-flex items-center justify-center gap-1 transition-all"
							style={{
								backgroundColor: active
									? "var(--accent-primary)"
									: "transparent",
								color: active
									? "var(--accent-contrast)"
									: "var(--text-primary)",
							}}
							onClick={() => {
								setTab(id);
								if (id === "data" && selectedNodeId) {
									setDataPage(0);
									onRefreshNodePreview(selectedNodeId);
								}
							}}
						>
							<Icon className="w-3 h-3 shrink-0" />
							<span className="truncate">{label}</span>
						</button>
					);
				})}
			</div>

			{/* TAB 1: CONFIG */}
			{tab === "config" && (
				<div className="flex flex-col gap-2">
					{selectedStep ? (
						<StepInspector
							step={selectedStep}
							samples={samples}
							columns={columns}
							onChange={onUpdateStep}
						/>
					) : selectedNodeId === "profiler_node" && profile ? (
						<div
							className="p-3 rounded-lg border text-xs flex flex-col gap-2"
							style={{
								borderColor: "var(--border-subtle)",
								backgroundColor: "var(--bg-canvas)",
							}}
						>
							<div className="font-bold">
								{locale === "vi"
									? `Điểm sức khỏe: ${profile.health.score?.toFixed(1) ?? "N/A"}%`
									: `Health Score: ${profile.health.score?.toFixed(1) ?? "N/A"}%`}
							</div>
							<p style={{ color: "var(--text-secondary)" }}>
								{locale === "vi"
									? `Đã kiểm tra ${profile.checkedCount.toLocaleString()} ô, phát hiện ${profile.diagnostics.length} mục chẩn đoán và ${profile.formulaAudits.length} công thức.`
									: `Checked ${profile.checkedCount.toLocaleString()} cells, found ${profile.diagnostics.length} diagnostic(s) and ${profile.formulaAudits.length} formula(s).`}
							</p>
						</div>
					) : (
						<div
							className="p-3 rounded-lg border text-xs"
							style={{
								borderColor: "var(--border-subtle)",
								backgroundColor: "var(--bg-canvas)",
								color: "var(--text-secondary)",
							}}
						>
							{locale === "vi"
								? "Chọn bất kỳ khối xử lý nào trên sơ đồ để chỉnh tham số, xem dữ liệu đầu ra tại đúng khối đó hoặc kiểm tra câu SQL biên dịch."
								: "Select any processing node on the canvas to edit parameters, inspect its intermediate data output, or view compiled SQL."}
						</div>
					)}
				</div>
			)}

			{/* TAB 2: INTERMEDIATE DATA AT THIS NODE (KNIME / n8n) */}
			{tab === "data" && (
				<div className="flex flex-col gap-2" data-testid="node-data-panel">
					{nodePreviewLoading ? (
						<div
							className="p-6 text-center text-xs"
							style={{ color: "var(--text-muted)" }}
						>
							{locale === "vi"
								? "Đang tính bảng trung gian tại node..."
								: "Computing intermediate snapshot at node..."}
						</div>
					) : nodePreview ? (
						<>
							<div
								className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-lg border"
								style={{
									backgroundColor: "var(--bg-muted)",
									borderColor: "var(--border-subtle)",
								}}
							>
								<span>
									{locale === "vi" ? "Đầu ra tại node:" : "Output at node:"}{" "}
									<strong>{nodePreview.outputRowCount.toLocaleString()}</strong>{" "}
									/ {nodePreview.inputRowCount.toLocaleString()}{" "}
									{locale === "vi" ? "dòng" : "rows"}
								</span>
								<span>
									<strong>{nodePreview.columns.length}</strong> cols
								</span>
							</div>
							<DataGrid
								columns={nodePreview.columns}
								rows={pagedNodeRows}
								totalRows={nodeSampleRows.length}
								page={dataPage}
								pageSize={pageSize}
								onPageChange={setDataPage}
								showDiffs
							/>
						</>
					) : (
						<div
							className="p-4 text-center text-xs rounded-lg border"
							style={{
								borderColor: "var(--border-subtle)",
								color: "var(--text-muted)",
							}}
						>
							{locale === "vi"
								? "Bấm 'Soi dữ liệu' để xem bảng sau bước này."
								: "Click 'Inspect Data' to view rows right after this node."}
						</div>
					)}
				</div>
			)}

			{/* TAB 3: SQL & JSON TRANSPARENCY (Mage.ai / dbt / n8n) */}
			{tab === "code" && (
				<div className="flex flex-col gap-3" data-testid="node-sql-panel">
					<div className="flex flex-col gap-1">
						<div className="flex items-center justify-between text-[11px] font-bold">
							<span>DuckDB SQL Preview</span>
							<button
								type="button"
								className="df-btn-secondary px-2 py-0.5 rounded text-[10px] inline-flex items-center gap-1 cursor-pointer"
								onClick={() => copyText("sql", sqlText)}
							>
								{copiedKind === "sql" ? (
									<Check className="w-3 h-3" />
								) : (
									<Copy className="w-3 h-3" />
								)}
								Copy SQL
							</button>
						</div>
						<pre
							className="p-2.5 rounded-lg border text-[11px] font-mono overflow-auto max-h-44 whitespace-pre-wrap"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-subtle)",
							}}
						>
							{sqlText}
						</pre>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex items-center justify-between text-[11px] font-bold">
							<span>PlanStep JSON Contract</span>
							<button
								type="button"
								className="df-btn-secondary px-2 py-0.5 rounded text-[10px] inline-flex items-center gap-1 cursor-pointer"
								onClick={() => copyText("json", jsonText)}
							>
								{copiedKind === "json" ? (
									<Check className="w-3 h-3" />
								) : (
									<Copy className="w-3 h-3" />
								)}
								Copy JSON
							</button>
						</div>
						<pre
							className="p-2.5 rounded-lg border text-[11px] font-mono overflow-auto max-h-44 whitespace-pre-wrap"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-subtle)",
							}}
						>
							{jsonText}
						</pre>
					</div>
				</div>
			)}

			{/* TAB 4: COLUMN LINEAGE & STEP EFFECTS (dbt Cloud) */}
			{tab === "lineage" && (
				<div className="flex flex-col gap-2.5 text-xs">
					{selectedLineage ? (
						<>
							<div
								className="p-2.5 rounded-lg border flex flex-col gap-1.5"
								style={{
									backgroundColor: "var(--bg-canvas)",
									borderColor: "var(--border-subtle)",
								}}
							>
								<div className="font-bold">
									{locale === "vi" ? "Cột đầu vào (Reads)" : "Reads Columns"}
								</div>
								<div className="flex flex-wrap gap-1">
									{selectedLineage.readsColumns.map((cid) => (
										<span
											key={cid}
											className="px-2 py-0.5 rounded font-mono text-[11px] border"
											style={{ borderColor: "var(--border-subtle)" }}
										>
											{columns.find((c) => c.columnId === cid)?.displayLabel ??
												cid}
										</span>
									))}
								</div>
							</div>

							<div
								className="p-2.5 rounded-lg border flex flex-col gap-1.5"
								style={{
									backgroundColor: "var(--bg-canvas)",
									borderColor: "var(--border-subtle)",
								}}
							>
								<div className="font-bold">
									{locale === "vi"
										? "Cột ghi / tạo mới (Writes & Creates)"
										: "Writes / Creates Columns"}
								</div>
								<div className="flex flex-wrap gap-1">
									{selectedLineage.writesColumns.length === 0 ? (
										<span style={{ color: "var(--text-muted)" }}>
											{locale === "vi"
												? "Chỉ lọc/gộp dòng (không sửa ô)"
												: "Rowset/Aggregate only"}
										</span>
									) : (
										selectedLineage.writesColumns.map((cid) => (
											<span
												key={cid}
												className="px-2 py-0.5 rounded font-mono text-[11px] font-semibold"
												style={{
													backgroundColor: "var(--accent-soft)",
													color: "var(--accent-primary)",
												}}
											>
												{columns.find((c) => c.columnId === cid)
													?.displayLabel ?? cid}
											</span>
										))
									)}
								</div>
							</div>

							{selectedEffect && (
								<div
									className="p-2.5 rounded-lg border grid grid-cols-2 gap-2"
									style={{
										backgroundColor: "var(--bg-muted)",
										borderColor: "var(--border-subtle)",
									}}
								>
									<div>
										<span
											className="text-[10px] block"
											style={{ color: "var(--text-muted)" }}
										>
											Input → Output
										</span>
										<strong>
											{selectedEffect.inputRowCount.toLocaleString()} →{" "}
											{selectedEffect.outputRowCount.toLocaleString()}
										</strong>
									</div>
									<div>
										<span
											className="text-[10px] block"
											style={{ color: "var(--text-muted)" }}
										>
											Cells Modified
										</span>
										<strong>
											{selectedEffect.modifiedCellCount.toLocaleString()}
										</strong>
									</div>
								</div>
							)}
						</>
					) : (
						<div
							className="p-3 rounded-lg border"
							style={{
								borderColor: "var(--border-subtle)",
								color: "var(--text-secondary)",
							}}
						>
							{locale === "vi"
								? `Bảng hiện có ${Object.keys(lineage.columns).length} cột trong đồ thị Lineage. Dùng bộ lọc "Lineage cột" phía trên Canvas để làm nổi bật đường đi của từng cột.`
								: `Table currently tracks ${Object.keys(lineage.columns).length} columns in the Lineage Graph. Use the "Column Lineage" filter above the Canvas to trace any column.`}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
