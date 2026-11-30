import {
	AlertTriangle,
	ArrowRight,
	Download,
	Pin,
	RefreshCw,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
	type ColumnDescriptor,
	describeStepHuman,
	describeStepSql,
	type PlanStep,
	type PreviewRowSample,
} from "../../domain/index.ts";
import type { NodeBundleData } from "../../worker/client.ts";
import type { Locale } from "../i18n.ts";
import { DataGrid } from "./DataGrid.tsx";
import { StepInspector } from "./StepInspector.tsx";

interface NodeDetailsModalProps {
	locale: Locale;
	open: boolean;
	nodeId: string | null;
	initialRightTab?: "output" | "rejected";
	step: PlanStep | null;
	columns: readonly ColumnDescriptor[];
	bundle: NodeBundleData | null;
	loading: boolean;
	onClose: () => void;
	onUpdateStep: (updated: PlanStep) => void;
	onRefresh: () => void;
}

function buildRejectedCsvBlob(
	columns: readonly ColumnDescriptor[],
	rows: readonly PreviewRowSample[],
): Blob {
	const esc = (v: string) => {
		const guarded = /^[=+\-@]/.test(v.trimStart()) ? `'${v}` : v;
		return guarded.includes(",") ||
			guarded.includes('"') ||
			guarded.includes("\n")
			? `"${guarded.replace(/"/g, '""')}"`
			: guarded;
	};
	const header = ["rid", ...columns.map((c) => c.displayLabel)]
		.map(esc)
		.join(",");
	const body = rows.map((r) =>
		[String(r.rid), ...columns.map((c) => r.values[c.columnId] ?? "")]
			.map(esc)
			.join(","),
	);
	return new Blob([`\uFEFF${[header, ...body].join("\r\n")}\r\n`], {
		type: "text/csv;charset=utf-8",
	});
}

export function NodeDetailsModal({
	locale,
	open,
	nodeId,
	initialRightTab = "output",
	step,
	columns,
	bundle,
	loading,
	onClose,
	onUpdateStep,
	onRefresh,
}: NodeDetailsModalProps) {
	const [leftMode, setLeftMode] = useState<"schema" | "table" | "json">(
		"schema",
	);
	const [rightMode, setRightMode] = useState<"output" | "rejected" | "json">(
		initialRightTab,
	);
	const [inPage, setInPage] = useState(0);
	const [outPage, setOutPage] = useState(0);
	const [rejPage, setRejPage] = useState(0);

	useEffect(() => {
		setRightMode(initialRightTab);
	}, [initialRightTab]);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	const sqlText = useMemo(
		() => (step ? describeStepSql(step, columns) : ""),
		[step, columns],
	);

	if (!open || !nodeId) return null;

	const title = step
		? describeStepHuman(step, columns, locale).title
		: nodeId === "source_raw"
			? locale === "vi"
				? "Dữ liệu nguồn gốc"
				: "Raw Source Snapshot"
			: nodeId === "profiler_node"
				? locale === "vi"
					? "Khám & Chẩn đoán"
					: "Quality Profiler"
				: locale === "vi"
					? "Kiểm chứng & Xuất"
					: "Verifier & Export";

	const inputCols = bundle?.inputColumns ?? columns;
	const inputRows = bundle?.inputSampleRows ?? [];
	const outputCols = bundle?.outputColumns ?? columns;
	const outputRows = bundle?.outputSampleRows ?? [];
	const rejectedRows = bundle?.rejectedSampleRows ?? [];
	const rejectedCount = bundle?.rejectedTotalCount ?? 0;

	const bindColumnToStep = (colId: string) => {
		if (!step) return;
		if ("columnId" in step) {
			onUpdateStep({ ...step, columnId: colId });
		} else if (step.op === "extract_code_pattern") {
			onUpdateStep({ ...step, sourceColumnId: colId });
		} else if (step.op === "filter_rows" && step.predicate.kind === "compare") {
			onUpdateStep({
				...step,
				predicate: { ...step.predicate, columnId: colId },
			});
		}
	};

	const handleDownloadRejected = () => {
		if (rejectedRows.length === 0) return;
		const blob = buildRejectedCsvBlob(inputCols, rejectedRows);
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `kndataflow-rejected-${nodeId}.csv`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	};

	const pageSize = 20;

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={title}
			data-testid="ndv-3col-modal"
			className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6"
			style={{ backgroundColor: "rgba(2, 6, 23, 0.72)" }}
		>
			<div
				className="w-full max-w-[1520px] max-h-[92vh] rounded-2xl border flex flex-col overflow-hidden shadow-2xl"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-strong)",
				}}
			>
				{/* Modal Header */}
				<div
					className="px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3"
					style={{
						backgroundColor: "var(--bg-muted)",
						borderColor: "var(--border-subtle)",
					}}
				>
					<div className="flex flex-wrap items-center gap-2.5">
						<span className="text-sm font-extrabold">{title}</span>
						<span
							className="px-2 py-0.5 rounded font-mono text-[11px] border"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-subtle)",
							}}
						>
							{nodeId}
						</span>
						{bundle?.pinnedCacheHit && (
							<span
								className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold"
								style={{
									backgroundColor: "var(--status-ok-bg)",
									color: "var(--status-ok)",
								}}
							>
								<Pin className="w-3 h-3" />
								Pinned Cache HIT
							</span>
						)}
						{bundle && (
							<span
								className="text-xs font-mono"
								style={{ color: "var(--text-secondary)" }}
							>
								{bundle.inputRowCount.toLocaleString()} →{" "}
								<strong>{bundle.outputRowCount.toLocaleString()}</strong> rows
								{rejectedCount > 0 && (
									<span style={{ color: "var(--status-warn)" }}>
										{" "}
										(-{rejectedCount.toLocaleString()} rejected)
									</span>
								)}
							</span>
						)}
					</div>

					<div className="flex items-center gap-2">
						<button
							type="button"
							className="df-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1"
							onClick={onRefresh}
						>
							<RefreshCw
								className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
							/>
							{locale === "vi" ? "Chạy thử bước này" : "Test Step"}
						</button>
						<button
							type="button"
							data-testid="ndv-close-btn"
							aria-label="Close Node Details View"
							className="df-btn-secondary p-1.5 rounded-lg cursor-pointer"
							onClick={onClose}
						>
							<X className="w-4 h-4" />
						</button>
					</div>
				</div>

				{/* 3-Column n8n NDV Body: INPUT | CONFIG | OUTPUT & REJECTED */}
				<div className="flex-1 overflow-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
					{/* LEFT COLUMN: INPUT DATA (Schema / Table / JSON) */}
					<div
						className="lg:col-span-4 rounded-xl border p-3.5 flex flex-col gap-3"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-extrabold uppercase tracking-wider">
								1. INPUT ({bundle?.inputRowCount.toLocaleString() ?? 0})
							</span>
							<div className="flex gap-1">
								{(["schema", "table", "json"] as const).map((m) => (
									<button
										key={m}
										type="button"
										className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase cursor-pointer"
										style={{
											backgroundColor:
												leftMode === m
													? "var(--accent-primary)"
													: "var(--bg-surface)",
											color:
												leftMode === m
													? "var(--accent-contrast)"
													: "var(--text-secondary)",
										}}
										onClick={() => setLeftMode(m)}
									>
										{m}
									</button>
								))}
							</div>
						</div>

						{leftMode === "schema" && (
							<div className="flex flex-col gap-1.5 overflow-auto max-h-[60vh]">
								<p
									className="text-[11px]"
									style={{ color: "var(--text-muted)" }}
								>
									{locale === "vi"
										? "Bấm vào cột đầu vào để gán nhanh làm cột mục tiêu ở bảng Cấu hình bên cạnh."
										: "Click any input column below to bind it into the Config parameter."}
								</p>
								{inputCols.map((col) => {
									const sampleVal = inputRows[0]?.values[col.columnId] ?? "∅";
									return (
										<div
											key={col.columnId}
											className="p-2 rounded-lg border flex items-center justify-between gap-2 text-xs"
											style={{
												backgroundColor: "var(--bg-surface)",
												borderColor: "var(--border-subtle)",
											}}
										>
											<div className="min-w-0">
												<div className="flex items-center gap-1.5">
													<span className="font-bold truncate">
														{col.displayLabel}
													</span>
													<span
														className="text-[10px] font-mono px-1 rounded"
														style={{
															backgroundColor: "var(--accent-soft)",
															color: "var(--accent-primary)",
														}}
													>
														{col.inferredType}
													</span>
												</div>
												<div
													className="text-[10px] font-mono truncate mt-0.5"
													style={{ color: "var(--text-muted)" }}
												>
													{col.columnId} · sample: {sampleVal}
												</div>
											</div>
											{step && (
												<button
													type="button"
													className="df-btn-secondary px-2 py-1 rounded text-[10px] font-semibold cursor-pointer inline-flex items-center gap-0.5 shrink-0"
													onClick={() => bindColumnToStep(col.columnId)}
												>
													<span>{locale === "vi" ? "Gán" : "Map"}</span>
													<ArrowRight className="w-2.5 h-2.5" />
												</button>
											)}
										</div>
									);
								})}
							</div>
						)}

						{leftMode === "table" && (
							<DataGrid
								columns={inputCols}
								rows={inputRows.slice(
									inPage * pageSize,
									(inPage + 1) * pageSize,
								)}
								totalRows={inputRows.length}
								page={inPage}
								pageSize={pageSize}
								onPageChange={setInPage}
							/>
						)}

						{leftMode === "json" && (
							<pre
								className="p-2.5 rounded-lg border text-[11px] font-mono overflow-auto max-h-[60vh]"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-subtle)",
								}}
							>
								{JSON.stringify(
									inputRows.slice(0, 10).map((r) => ({
										rid: r.rid,
										...r.values,
									})),
									null,
									2,
								)}
							</pre>
						)}
					</div>

					{/* CENTER COLUMN: PARAMETERS & COMPILED SQL */}
					<div
						className="lg:col-span-4 rounded-xl border p-3.5 flex flex-col gap-3"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<span className="text-xs font-extrabold uppercase tracking-wider">
							2. {locale === "vi" ? "CẤU HÌNH & SQL" : "PARAMETERS & SQL"}
						</span>

						<StepInspector
							step={step}
							columns={inputCols}
							onChange={(updated) => {
								onUpdateStep(updated);
							}}
						/>

						{sqlText && (
							<div className="flex flex-col gap-1 mt-1">
								<span className="text-[11px] font-bold">
									Compiled DuckDB SQL
								</span>
								<pre
									className="p-2.5 rounded-lg border text-[11px] font-mono overflow-auto max-h-48 whitespace-pre-wrap"
									style={{
										backgroundColor: "var(--bg-surface)",
										borderColor: "var(--border-subtle)",
									}}
								>
									{sqlText}
								</pre>
							</div>
						)}
					</div>

					{/* RIGHT COLUMN: OUTPUT (LIVE DIFF) & SPLIT-QUARANTINE REJECTED ROWS */}
					<div
						className="lg:col-span-4 rounded-xl border p-3.5 flex flex-col gap-3"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-extrabold uppercase tracking-wider">
								3. OUTPUT ({bundle?.outputRowCount.toLocaleString() ?? 0})
							</span>
							<div className="flex gap-1">
								<button
									type="button"
									data-testid="ndv-tab-output"
									className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase cursor-pointer"
									style={{
										backgroundColor:
											rightMode === "output"
												? "var(--accent-primary)"
												: "var(--bg-surface)",
										color:
											rightMode === "output"
												? "var(--accent-contrast)"
												: "var(--text-secondary)",
									}}
									onClick={() => setRightMode("output")}
								>
									Diff
								</button>
								<button
									type="button"
									data-testid="ndv-tab-rejected"
									className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase cursor-pointer inline-flex items-center gap-1"
									style={{
										backgroundColor:
											rightMode === "rejected"
												? "var(--status-warn)"
												: "var(--bg-surface)",
										color:
											rightMode === "rejected"
												? "#ffffff"
												: rejectedCount > 0
													? "var(--status-warn)"
													: "var(--text-secondary)",
									}}
									onClick={() => setRightMode("rejected")}
								>
									<AlertTriangle className="w-2.5 h-2.5" />
									Rejected ({rejectedCount})
								</button>
								<button
									type="button"
									className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase cursor-pointer"
									style={{
										backgroundColor:
											rightMode === "json"
												? "var(--accent-primary)"
												: "var(--bg-surface)",
										color:
											rightMode === "json"
												? "var(--accent-contrast)"
												: "var(--text-secondary)",
									}}
									onClick={() => setRightMode("json")}
								>
									JSON
								</button>
							</div>
						</div>

						{loading ? (
							<div
								className="p-8 text-center text-xs"
								style={{ color: "var(--text-muted)" }}
							>
								{locale === "vi"
									? "Đang tính INPUT / OUTPUT / REJECTED tại node..."
									: "Computing INPUT / OUTPUT / REJECTED bundle..."}
							</div>
						) : rightMode === "output" ? (
							<DataGrid
								columns={outputCols}
								rows={outputRows.slice(
									outPage * pageSize,
									(outPage + 1) * pageSize,
								)}
								totalRows={outputRows.length}
								page={outPage}
								pageSize={pageSize}
								onPageChange={setOutPage}
								showDiffs
							/>
						) : rightMode === "rejected" ? (
							<div
								className="flex flex-col gap-2"
								data-testid="ndv-rejected-panel"
							>
								<div
									className="p-2.5 rounded-lg border flex items-center justify-between gap-2 text-xs"
									style={{
										backgroundColor:
											rejectedCount > 0
												? "var(--status-warn-bg)"
												: "var(--bg-surface)",
										borderColor:
											rejectedCount > 0
												? "var(--status-warn)"
												: "var(--border-subtle)",
									}}
								>
									<span>
										{rejectedCount === 0
											? locale === "vi"
												? "Bước này không loại bỏ dòng nào."
												: "No rows were dropped by this node."
											: locale === "vi"
												? `Tách nhánh ${rejectedCount.toLocaleString()} dòng bị loại (${bundle?.rejectedReason === "duplicate_removed" ? "trùng lặp" : "không đạt điều kiện lọc"}).`
												: `Quarantined ${rejectedCount.toLocaleString()} dropped row(s) (${bundle?.rejectedReason}).`}
									</span>
									{rejectedRows.length > 0 && (
										<button
											type="button"
											className="df-btn-secondary px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
											onClick={handleDownloadRejected}
										>
											<Download className="w-3 h-3" />
											CSV
										</button>
									)}
								</div>
								<DataGrid
									columns={inputCols}
									rows={rejectedRows.slice(
										rejPage * pageSize,
										(rejPage + 1) * pageSize,
									)}
									totalRows={rejectedRows.length}
									page={rejPage}
									pageSize={pageSize}
									onPageChange={setRejPage}
									emptyText={
										locale === "vi"
											? "0 dòng bị loại ở bước này."
											: "0 rejected rows at this step."
									}
								/>
							</div>
						) : (
							<pre
								className="p-2.5 rounded-lg border text-[11px] font-mono overflow-auto max-h-[60vh]"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-subtle)",
								}}
							>
								{JSON.stringify(
									outputRows.slice(0, 10).map((r) => ({
										rid: r.rid,
										...r.values,
									})),
									null,
									2,
								)}
							</pre>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
