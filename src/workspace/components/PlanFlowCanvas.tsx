import {
	Background,
	BackgroundVariant,
	Controls,
	MiniMap,
	ReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "dagre";
import {
	ArrowDownUp,
	ArrowLeftRight,
	GitBranch,
	ListOrdered,
	Map as MapIcon,
	Plus,
	X,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import {
	type ColumnDescriptor,
	computePlanLineage,
	describeStepHuman,
	type PlanStep,
	type ProfileReport,
	type SnapshotDescriptor,
	type StepEffectSummary,
	type VerifiedRunManifest,
} from "../../domain/index.ts";
import type { Locale } from "../i18n.ts";
import { type DataFlowCanvasNode, DataFlowNode } from "./flow/DataFlowNode.tsx";
import { type DataFlowCanvasEdge, FlowEdge } from "./flow/FlowEdge.tsx";

const NODE_TYPES = { dataflow: DataFlowNode } as const;
const EDGE_TYPES = { flowEdge: FlowEdge } as const;

const QUICK_INSERT_OPS: { op: PlanStep["op"]; vi: string; en: string }[] = [
	{ op: "trim_and_case", vi: "Chuẩn hóa chữ", en: "Trim & Case" },
	{ op: "deduplicate", vi: "Xóa trùng lặp", en: "Deduplicate" },
	{ op: "fill_missing", vi: "Điền ô trống", en: "Fill Missing" },
	{ op: "filter_rows", vi: "Lọc dòng", en: "Filter Rows" },
	{ op: "normalize_date", vi: "Chuẩn hóa ngày", en: "Normalize Date" },
	{ op: "parse_currency", vi: "Tách tiền tệ", en: "Parse Currency" },
	{ op: "extract_code_pattern", vi: "Tách mã", en: "Extract Code" },
	{ op: "derive_formula_check", vi: "Công thức", en: "Formula" },
	{ op: "aggregate_group", vi: "Tổng hợp nhóm", en: "Aggregate" },
	{ op: "rename_column", vi: "Đổi tên cột", en: "Rename Col" },
];

interface PlanFlowCanvasProps {
	locale?: Locale;
	descriptor?: SnapshotDescriptor | null;
	profile?: ProfileReport | null;
	verifiedManifest?: VerifiedRunManifest | null;
	steps: readonly PlanStep[];
	stepEffects: readonly StepEffectSummary[];
	selectedStepId: string | null;
	inspectedNodeId?: string | null;
	onSelectStep: (stepId: string) => void;
	onInspectNode?: (nodeId: string) => void;
	onOpenNdv?: (nodeId: string, initialRightTab?: "output" | "rejected") => void;
	onMoveStep: (index: number, direction: -1 | 1) => void;
	onToggleStep: (stepId: string) => void;
	onDuplicateStep?: (stepId: string) => void;
	onRemoveStep: (stepId: string) => void;
	onDropNewOp?: (op: PlanStep["op"], insertAfterIndex?: number) => void;
}

function layoutWithDagre(
	nodes: DataFlowCanvasNode[],
	edges: DataFlowCanvasEdge[],
	direction: "LR" | "TB",
): DataFlowCanvasNode[] {
	const g = new dagre.graphlib.Graph();
	g.setDefaultEdgeLabel(() => ({}));
	g.setGraph({
		rankdir: direction,
		nodesep: 55,
		ranksep: direction === "LR" ? 95 : 70,
		marginx: 24,
		marginy: 24,
	});

	for (const n of nodes) {
		g.setNode(n.id, { width: 274, height: 148 });
	}
	for (const e of edges) {
		g.setEdge(e.source, e.target);
	}
	dagre.layout(g);

	return nodes.map((n) => {
		const pos = g.node(n.id);
		return {
			...n,
			position: {
				x: (pos?.x ?? 140) - 137,
				y: (pos?.y ?? 74) - 74,
			},
		};
	});
}

export function PlanFlowCanvas({
	locale = "vi",
	descriptor = null,
	profile = null,
	verifiedManifest = null,
	steps,
	stepEffects,
	selectedStepId,
	inspectedNodeId = null,
	onSelectStep,
	onInspectNode,
	onOpenNdv,
	onMoveStep,
	onToggleStep,
	onDuplicateStep,
	onRemoveStep,
	onDropNewOp,
}: PlanFlowCanvasProps) {
	const [layoutDir, setLayoutDir] = useState<"LR" | "TB">("LR");
	const [showMiniMap, setShowMiniMap] = useState(false);
	const [showStepList, setShowStepList] = useState(false);
	const [lineageColumnId, setLineageColumnId] = useState<string>("");
	const [insertMenuAfterIdx, setInsertMenuAfterIdx] = useState<number | null>(
		null,
	);
	const [isDragOver, setIsDragOver] = useState(false);

	const columns: readonly ColumnDescriptor[] = descriptor?.columns ?? [];

	const effectById = useMemo(
		() => new Map(stepEffects.map((e) => [e.stepId, e])),
		[stepEffects],
	);

	const lineage = useMemo(
		() => computePlanLineage(steps, columns),
		[steps, columns],
	);

	const highlightedStepIds = useMemo(() => {
		if (!lineageColumnId) return null;
		const entry = lineage.columns[lineageColumnId];
		if (!entry) return null;
		const set = new Set<string>(entry.touchedByStepIds);
		set.add(entry.originStepId);
		return set;
	}, [lineage, lineageColumnId]);

	const handleQuickInsert = useCallback((afterIdx: number) => {
		setInsertMenuAfterIdx((prev) => (prev === afterIdx ? null : afterIdx));
	}, []);

	const { nodes, edges } = useMemo(() => {
		const rawNodes: DataFlowCanvasNode[] = [];
		const rawEdges: DataFlowCanvasEdge[] = [];
		const rawRowCount = descriptor?.rowCount ?? 0;

		// 1. Source Data Loader node
		rawNodes.push({
			id: "source_raw",
			type: "dataflow",
			position: { x: 0, y: 0 },
			selected: selectedStepId === "source_raw",
			data: {
				kind: "source",
				category: "loader",
				opLabel: "load_data",
				title: descriptor
					? `${descriptor.format.toUpperCase()} Snapshot`
					: locale === "vi"
						? "Dữ liệu gốc bất biến"
						: "Immutable Raw Source",
				subtitle: descriptor
					? `${descriptor.columns.length} cols · ${(descriptor.fileByteLength / 1024).toFixed(1)} KiB · ${descriptor.inferredContext}`
					: locale === "vi"
						? "Chưa nạp bảng"
						: "No table loaded",
				status: descriptor ? "verified" : "idle",
				outputRows: descriptor ? rawRowCount : undefined,
				columnBadges: columns.slice(0, 3).map((c) => c.displayLabel),
				dimmed: Boolean(
					highlightedStepIds && !highlightedStepIds.has("source_raw"),
				),
				isInspected: inspectedNodeId === "source_raw",
				layoutDir,
				onInspect: () => {
					onSelectStep("source_raw");
					onInspectNode?.("source_raw");
				},
			},
		});

		// 2. Profiler node with Dagster-style Asset Check Pills
		const diagCount = profile?.diagnostics.length ?? 0;
		const healthPct = profile?.health.score?.toFixed(1);
		const profilerChecks = profile
			? diagCount === 0
				? [{ label: "ALL CHECKS PASS", severity: "pass" as const }]
				: profile.diagnostics.slice(0, 3).map((d) => ({
						label: `${d.family}:${d.count}`,
						severity:
							d.severity === "error" ? ("fail" as const) : ("warn" as const),
					}))
			: [];
		rawNodes.push({
			id: "profiler_node",
			type: "dataflow",
			position: { x: 0, y: 0 },
			selected: selectedStepId === "profiler_node",
			data: {
				kind: "profiler",
				category: "profiler",
				opLabel: "profile_data",
				title:
					locale === "vi" ? "Khám & Chẩn đoán" : "Quality Profiler & Rules",
				subtitle: profile
					? locale === "vi"
						? `Sức khỏe ${healthPct ?? "N/A"}% · ${diagCount} phát hiện`
						: `Health ${healthPct ?? "N/A"}% · ${diagCount} finding(s)`
					: locale === "vi"
						? "Chờ nạp bảng"
						: "Awaiting data",
				status: profile ? (diagCount > 0 ? "warning" : "verified") : "idle",
				outputRows: descriptor ? rawRowCount : undefined,
				columnBadges: [],
				assetChecks: profilerChecks,
				dimmed: Boolean(highlightedStepIds),
				isInspected: inspectedNodeId === "profiler_node",
				layoutDir,
				onInspect: () => {
					onSelectStep("profiler_node");
					onInspectNode?.("profiler_node");
				},
				onOpenNdv: onOpenNdv
					? (tab) => onOpenNdv("profiler_node", tab)
					: undefined,
			},
		});

		rawEdges.push({
			id: "e-source-profiler",
			source: "source_raw",
			target: "profiler_node",
			type: "flowEdge",
			animated: Boolean(descriptor),
			data: {
				rowCount: descriptor ? rawRowCount : undefined,
				insertAfterIndex: -1,
				onQuickInsert: onDropNewOp ? handleQuickInsert : undefined,
				dimmed: Boolean(highlightedStepIds),
			},
		});

		// 3. Transform / Filter / Clean / Aggregate Step Nodes
		let mainChainPrevId = "profiler_node";
		let mainChainRows: number | undefined = descriptor
			? rawRowCount
			: undefined;

		steps.forEach((step, idx) => {
			const eff = effectById.get(step.id);
			const stepLin = lineage.steps[idx];
			const human = describeStepHuman(step, columns, locale);
			const isDisabled = step.enabled === false;
			const isBranchAgg = step.op === "aggregate_group";

			const colLabels = Array.from(
				new Set([
					...(stepLin?.readsColumns ?? []),
					...(stepLin?.createsColumns ?? []),
				]),
			).map(
				(cid) => columns.find((c) => c.columnId === cid)?.displayLabel ?? cid,
			);

			const status = isDisabled
				? "disabled"
				: eff
					? eff.removedRowCount > 0 || eff.flaggedCellCount > 0
						? "warning"
						: "previewed"
					: "idle";

			rawNodes.push({
				id: step.id,
				type: "dataflow",
				position: { x: 0, y: 0 },
				selected: step.id === selectedStepId,
				data: {
					kind: "step",
					category: stepLin?.category ?? "transform",
					stepIndex: idx,
					stepId: step.id,
					opLabel: step.op,
					title: human.title,
					subtitle: human.subtitle,
					status,
					inputRows: eff?.inputRowCount,
					outputRows: eff?.outputRowCount,
					removedRows: eff?.removedRowCount,
					modifiedCells: eff?.modifiedCellCount,
					columnBadges: colLabels,
					dimmed: Boolean(
						highlightedStepIds && !highlightedStepIds.has(step.id),
					),
					isInspected: inspectedNodeId === step.id,
					layoutDir,
					onInspect: () => {
						onSelectStep(step.id);
						onInspectNode?.(step.id);
					},
					onOpenNdv: onOpenNdv ? (tab) => onOpenNdv(step.id, tab) : undefined,
					onToggle: () => onToggleStep(step.id),
					onDuplicate: () => onDuplicateStep?.(step.id),
					onRemove: () => onRemoveStep(step.id),
				},
			});

			rawEdges.push({
				id: `e-${mainChainPrevId}-${step.id}`,
				source: mainChainPrevId,
				target: step.id,
				type: "flowEdge",
				animated: !isDisabled,
				data: {
					rowCount: eff?.inputRowCount ?? mainChainRows,
					insertAfterIndex: idx - 1,
					onQuickInsert: onDropNewOp ? handleQuickInsert : undefined,
					dimmed: Boolean(
						highlightedStepIds && !highlightedStepIds.has(step.id),
					),
				},
			});

			if (!isBranchAgg) {
				mainChainPrevId = step.id;
				if (eff && !isDisabled) {
					mainChainRows = eff.outputRowCount;
				}
			}
		});

		// 4. Independent Verifier & Export Sink Node
		rawNodes.push({
			id: "verifier_sink",
			type: "dataflow",
			position: { x: 0, y: 0 },
			selected: selectedStepId === "verifier_sink",
			data: {
				kind: "verifier",
				category: "verifier",
				opLabel: "verify_and_export",
				title:
					locale === "vi" ? "Kiểm chứng & Xuất kết quả" : "Verifier & Export",
				subtitle: verifiedManifest
					? locale === "vi"
						? `Đạt kiểm chứng · ${verifiedManifest.verifiedRowCount.toLocaleString()} dòng sạch`
						: `Verified · ${verifiedManifest.verifiedRowCount.toLocaleString()} clean rows`
					: locale === "vi"
						? "Xem trước → Phê duyệt → Thực thi độc lập"
						: "Preview → Approve → Independent Verify",
				status: verifiedManifest ? "verified" : "idle",
				outputRows: verifiedManifest?.verifiedRowCount ?? mainChainRows,
				columnBadges: verifiedManifest
					? ["CSV", "XLSX", "HTML"]
					: ["Awaiting Run"],
				assetChecks: verifiedManifest
					? [
							{ label: "VERIFIED PASS", severity: "pass" as const },
							{
								label: `IDs LOCKED`,
								severity: "pass" as const,
							},
						]
					: [{ label: "GATE: APPROVE", severity: "warn" as const }],
				dimmed: Boolean(highlightedStepIds),
				isInspected: inspectedNodeId === "verifier_sink",
				layoutDir,
				onInspect: () => {
					onSelectStep("verifier_sink");
					onInspectNode?.("verifier_sink");
				},
				onOpenNdv: onOpenNdv
					? (tab) => onOpenNdv("verifier_sink", tab)
					: undefined,
			},
		});

		rawEdges.push({
			id: `e-${mainChainPrevId}-verifier`,
			source: mainChainPrevId,
			target: "verifier_sink",
			type: "flowEdge",
			animated: Boolean(verifiedManifest),
			data: {
				rowCount: mainChainRows,
				insertAfterIndex: steps.length - 1,
				onQuickInsert: onDropNewOp ? handleQuickInsert : undefined,
				dimmed: Boolean(highlightedStepIds),
			},
		});

		return {
			nodes: layoutWithDagre(rawNodes, rawEdges, layoutDir),
			edges: rawEdges,
		};
	}, [
		columns,
		descriptor,
		effectById,
		handleQuickInsert,
		highlightedStepIds,
		inspectedNodeId,
		layoutDir,
		lineage.steps,
		locale,
		onDropNewOp,
		onDuplicateStep,
		onInspectNode,
		onOpenNdv,
		onRemoveStep,
		onSelectStep,
		onToggleStep,
		profile,
		selectedStepId,
		steps,
		verifiedManifest,
	]);

	const allLineageColumns = useMemo(
		() => Object.values(lineage.columns),
		[lineage.columns],
	);

	return (
		<div className="flex flex-col gap-2.5 h-full">
			{/* Canvas Control Bar: Column Lineage (dbt), Orientation (LR/TB), MiniMap, Keyboard List */}
			<div
				className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs"
				style={{
					backgroundColor: "var(--bg-muted)",
					borderColor: "var(--border-subtle)",
				}}
			>
				<div className="flex flex-wrap items-center gap-2">
					<div className="flex items-center gap-1.5">
						<GitBranch
							className="w-3.5 h-3.5"
							style={{ color: "var(--accent-primary)" }}
						/>
						<label htmlFor="lineage-col-select" className="font-semibold">
							{locale === "vi" ? "Lineage cột:" : "Column Lineage:"}
						</label>
						<select
							id="lineage-col-select"
							data-testid="lineage-column-select"
							value={lineageColumnId}
							onChange={(e) => setLineageColumnId(e.target.value)}
							className="px-2 py-1 rounded-md border text-xs"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-subtle)",
							}}
						>
							<option value="">
								{locale === "vi" ? "— Hiện toàn bộ luồng —" : "— Full Flow —"}
							</option>
							{allLineageColumns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel} ({c.touchedByStepIds.length}{" "}
									{locale === "vi" ? "bước" : "steps"})
								</option>
							))}
						</select>
						{lineageColumnId && (
							<button
								type="button"
								aria-label="Clear column lineage filter"
								className="p-1 rounded border cursor-pointer"
								style={{ borderColor: "var(--border-subtle)" }}
								onClick={() => setLineageColumnId("")}
							>
								<X className="w-3 h-3" />
							</button>
						)}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						className="df-btn-secondary px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
						aria-label={
							locale === "vi" ? "Xoay bố cục luồng" : "Toggle workflow layout"
						}
						onClick={() =>
							setLayoutDir((prev) => (prev === "LR" ? "TB" : "LR"))
						}
					>
						{layoutDir === "LR" ? (
							<ArrowLeftRight className="w-3 h-3" />
						) : (
							<ArrowDownUp className="w-3 h-3" />
						)}
						{layoutDir === "LR"
							? locale === "vi"
								? "Luồng ngang"
								: "Horizontal"
							: locale === "vi"
								? "Luồng dọc"
								: "Vertical"}
					</button>
					<button
						type="button"
						className="df-btn-secondary px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
						onClick={() => setShowMiniMap((v) => !v)}
					>
						<MapIcon className="w-3 h-3" />
						MiniMap
					</button>
					<button
						type="button"
						className="df-btn-secondary px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
						onClick={() => setShowStepList((v) => !v)}
					>
						<ListOrdered className="w-3 h-3" />
						{locale === "vi"
							? `Danh sách (${steps.length})`
							: `List (${steps.length})`}
					</button>
				</div>
			</div>

			{/* Quick-Insert Popover triggered by clicking "+" on any edge */}
			{insertMenuAfterIdx !== null && onDropNewOp && (
				<div
					className="p-2.5 rounded-xl border flex flex-wrap items-center gap-1.5 text-xs"
					style={{
						backgroundColor: "var(--accent-soft)",
						borderColor: "var(--accent-primary)",
					}}
				>
					<span
						className="font-bold mr-1 inline-flex items-center gap-1"
						style={{ color: "var(--accent-primary)" }}
					>
						<Plus className="w-3.5 h-3.5" />
						{locale === "vi"
							? `Chèn bước mới tại vị trí #${insertMenuAfterIdx + 2}:`
							: `Insert new step at position #${insertMenuAfterIdx + 2}:`}
					</span>
					{QUICK_INSERT_OPS.map((item) => (
						<button
							key={item.op}
							type="button"
							className="df-btn-secondary px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer"
							onClick={() => {
								onDropNewOp(item.op, insertMenuAfterIdx);
								setInsertMenuAfterIdx(null);
							}}
						>
							+ {locale === "vi" ? item.vi : item.en}
						</button>
					))}
					<button
						type="button"
						aria-label="Close insert menu"
						className="ml-auto p-1 rounded cursor-pointer"
						onClick={() => setInsertMenuAfterIdx(null)}
					>
						<X className="w-3.5 h-3.5" />
					</button>
				</div>
			)}

			{/* Main Visual Node-Based Flow Canvas (Drag-and-Drop Target) */}
			<section
				aria-label="Workflow DAG Canvas"
				className="w-full h-[400px] rounded-xl border overflow-hidden relative transition-all"
				style={{
					borderColor: isDragOver
						? "var(--accent-primary)"
						: "var(--border-subtle)",
					borderStyle: isDragOver ? "dashed" : "solid",
					backgroundColor: "var(--bg-canvas)",
				}}
				onDragOver={(e) => {
					if (e.dataTransfer.types.includes("application/x-kndataflow-op")) {
						e.preventDefault();
						e.dataTransfer.dropEffect = "copy";
						setIsDragOver(true);
					}
				}}
				onDragLeave={() => setIsDragOver(false)}
				onDrop={(e) => {
					setIsDragOver(false);
					const op = e.dataTransfer.getData("application/x-kndataflow-op") as
						| PlanStep["op"]
						| "";
					if (op && onDropNewOp) {
						e.preventDefault();
						onDropNewOp(op);
					}
				}}
			>
				<ReactFlow
					nodes={nodes}
					edges={edges}
					nodeTypes={NODE_TYPES}
					edgeTypes={EDGE_TYPES}
					onNodeClick={(_evt, node) => {
						onSelectStep(node.id);
						onInspectNode?.(node.id);
					}}
					onNodeDoubleClick={(_evt, node) => {
						onSelectStep(node.id);
						onOpenNdv?.(node.id, "output");
					}}
					fitView
					fitViewOptions={{ padding: 0.22 }}
					minZoom={0.35}
					maxZoom={1.6}
					proOptions={{ hideAttribution: true }}
				>
					<Background
						variant={BackgroundVariant.Dots}
						gap={18}
						size={1.2}
						color="var(--border-strong)"
					/>
					<Controls showInteractive={false} />
					{showMiniMap && (
						<MiniMap
							pannable
							zoomable
							nodeStrokeWidth={3}
							style={{
								backgroundColor: "var(--bg-surface)",
								border: "1px solid var(--border-subtle)",
								borderRadius: 8,
							}}
						/>
					)}
				</ReactFlow>

				{isDragOver && (
					<div
						className="absolute inset-0 pointer-events-none flex items-center justify-center text-sm font-bold"
						style={{
							backgroundColor: "var(--accent-soft)",
							color: "var(--accent-primary)",
						}}
					>
						{locale === "vi"
							? "Thả khối xử lý vào đây để nối vào cuối luồng"
							: "Drop node here to append to workflow"}
					</div>
				)}
			</section>

			{/* Collapsible Keyboard-Accessible Ordered Step List (DF-R12 / T05) */}
			{showStepList && (
				<div
					className="p-3 rounded-xl border flex flex-col gap-2"
					style={{
						backgroundColor: "var(--bg-muted)",
						borderColor: "var(--border-subtle)",
					}}
				>
					{steps.length === 0 ? (
						<p className="text-xs" style={{ color: "var(--text-secondary)" }}>
							{locale === "vi"
								? "Kế hoạch trống (0 bước). Kéo thả khối từ bên trái hoặc bấm dấu + trên đường nối."
								: "Identity plan (0 active steps). Drag nodes from the left palette or click + on any edge."}
						</p>
					) : (
						<ol
							className="flex flex-col gap-1.5 list-none p-0 m-0"
							aria-label="Ordered plan steps"
						>
							{steps.map((step, idx) => {
								const human = describeStepHuman(step, columns, locale);
								return (
									<li
										key={step.id}
										className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs"
										style={{
											borderColor:
												step.id === selectedStepId
													? "var(--accent-primary)"
													: "var(--border-subtle)",
											backgroundColor: "var(--bg-surface)",
										}}
									>
										<button
											type="button"
											className="font-semibold text-left cursor-pointer"
											onClick={() => {
												onSelectStep(step.id);
												onInspectNode?.(step.id);
											}}
										>
											{idx + 1}. {human.title}{" "}
											<span
												className="font-normal"
												style={{ color: "var(--text-muted)" }}
											>
												— {human.subtitle}
											</span>
										</button>
										<div className="flex items-center gap-1">
											<button
												type="button"
												aria-label={`Move ${step.id} up`}
												disabled={idx === 0}
												className="px-2 py-0.5 rounded border disabled:opacity-40 cursor-pointer"
												style={{ borderColor: "var(--border-subtle)" }}
												onClick={() => onMoveStep(idx, -1)}
											>
												↑
											</button>
											<button
												type="button"
												aria-label={`Move ${step.id} down`}
												disabled={idx === steps.length - 1}
												className="px-2 py-0.5 rounded border disabled:opacity-40 cursor-pointer"
												style={{ borderColor: "var(--border-subtle)" }}
												onClick={() => onMoveStep(idx, 1)}
											>
												↓
											</button>
											<button
												type="button"
												className="px-2 py-0.5 rounded border cursor-pointer"
												style={{ borderColor: "var(--border-subtle)" }}
												onClick={() => onToggleStep(step.id)}
											>
												{step.enabled === false ? "Enable" : "Disable"}
											</button>
											<button
												type="button"
												className="px-2 py-0.5 rounded border cursor-pointer"
												style={{
													borderColor: "var(--status-err)",
													color: "var(--status-err)",
												}}
												onClick={() => onRemoveStep(step.id)}
											>
												×
											</button>
										</div>
									</li>
								);
							})}
						</ol>
					)}
				</div>
			)}
		</div>
	);
}
