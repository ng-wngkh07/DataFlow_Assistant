import "@xyflow/react/dist/style.css";
import { Controls, MiniMap, ReactFlow, useReactFlow } from "@xyflow/react";
import dagre from "dagre";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { computePlanLineage, describeStepHuman } from "../../domain/index.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { NightSkyBackdrop } from "../vfx/NightSkyBackdrop.tsx";
import {
	DataFlowNode,
	type DataFlowNodeData,
	type FlowNodeType,
} from "./flow/DataFlowNode.tsx";
import { type ArcaneFlowEdgeType, FlowEdge } from "./flow/FlowEdge.tsx";

const nodeTypes = { dataFlowNode: DataFlowNode };
const edgeTypes = { arcaneEdge: FlowEdge };

function AutoFitFlowViewport({
	hostRef,
	nodeCount,
	isHorizontal,
}: {
	hostRef: RefObject<HTMLDivElement | null>;
	nodeCount: number;
	isHorizontal: boolean;
}) {
	const { fitView } = useReactFlow();

	useEffect(() => {
		const trigger = () => {
			window.requestAnimationFrame(() => {
				void fitView({
					padding: nodeCount > 4 ? 0.16 : 0.2,
					duration: isHorizontal ? 160 : 180,
				});
			});
		};
		trigger();
		const hostEl = hostRef.current;
		if (!hostEl || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(trigger);
		ro.observe(hostEl);
		return () => ro.disconnect();
	}, [fitView, hostRef, nodeCount, isHorizontal]);

	return null;
}

export interface PlanFlowCanvasProps {
	ws: WorkspaceController;
	onQuickAddStep: () => void;
	onClose?: () => void;
	flexStyle?: string;
}

export function PlanFlowCanvas({
	ws,
	onQuickAddStep,
	onClose,
	flexStyle,
}: PlanFlowCanvasProps) {
	const [isHorizontal, setIsHorizontal] = useState(true);
	const [showMiniMap, setShowMiniMap] = useState(true);
	const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
	const [lineageColumnId, setLineageColumnId] = useState<string>("");
	const reactFlowHostRef = useRef<HTMLDivElement | null>(null);

	const columns = ws.descriptor?.columns ?? [];
	const steps = ws.plan.steps;

	const lineage = useMemo(() => {
		if (!columns.length) return null;
		return computePlanLineage(ws.plan.steps, columns);
	}, [ws.plan.steps, columns]);

	const activeLineageSteps = useMemo(() => {
		if (!lineageColumnId || !lineage) return null;
		const matched = new Set<string>([
			"source_raw",
			"profiler_node",
			"verifier_sink",
		]);
		for (const item of lineage.steps) {
			if (
				item.readsColumns.includes(lineageColumnId) ||
				item.writesColumns.includes(lineageColumnId)
			) {
				matched.add(item.stepId);
			}
		}
		return matched;
	}, [lineageColumnId, lineage]);

	const effectByStepId = useMemo(
		() =>
			new Map(
				(ws.previewReport?.stepEffects ?? []).map((eff) => [eff.stepId, eff]),
			),
		[ws.previewReport],
	);

	const { nodes, edges } = useMemo(() => {
		const rawNodes: FlowNodeType[] = [];
		const rawEdges: ArcaneFlowEdgeType[] = [];

		const totalRows = ws.descriptor?.rowCount ?? 0;
		const profWarnings = ws.allDiagnostics.length;

		rawNodes.push({
			id: "source_raw",
			type: "dataFlowNode",
			position: { x: 0, y: 0 },
			data: {
				nodeKind: "loader",
				nodeId: "source_raw",
				badge: "DATA LOADER",
				title: ws.activeFileName || "Dataset",
				subtitle: `${totalRows.toLocaleString()} rows × ${columns.length} cols (${ws.engineMode})`,
				selected: ws.selectedNodeId === "source_raw",
				highlightedByLineage: Boolean(activeLineageSteps),
				dimmedByLineage: false,
				isHorizontal,
				locale: ws.locale,
				reducedMotion: ws.reducedMotion,
				onInspect: (id) => void ws.inspectNode(id, false),
				onOpenNdv: (id) => void ws.inspectNode(id, true),
			},
		});

		rawNodes.push({
			id: "profiler_node",
			type: "dataFlowNode",
			position: { x: 0, y: 0 },
			data: {
				nodeKind: "profiler",
				nodeId: "profiler_node",
				badge: "PROFILER",
				title: tr(ws.locale, "Kiểm toán & Sức khỏe", "Audit & Health"),
				subtitle: ws.profileReport
					? `Health ${Math.round(ws.profileReport.health.score ?? 0)}/100 · ${profWarnings} alerts`
					: tr(ws.locale, "Đang chờ Profiler...", "Profiling..."),
				warningCount: profWarnings,
				selected: ws.selectedNodeId === "profiler_node",
				highlightedByLineage: false,
				dimmedByLineage: false,
				isHorizontal,
				locale: ws.locale,
				reducedMotion: ws.reducedMotion,
				onInspect: (id) => void ws.inspectNode(id, false),
				onOpenNdv: (id) => void ws.inspectNode(id, true),
			},
		});

		const stepIds: string[] = [];
		for (const step of steps) {
			stepIds.push(step.id);
			const eff = effectByStepId.get(step.id);
			const isFilterOrDedup =
				step.op === "filter_rows" || step.op === "deduplicate";
			const badge = isFilterOrDedup
				? "FILTER / ROUTER"
				: step.op === "derive_formula_check"
					? "FORMULA"
					: "TRANSFORM";
			const desc = describeStepHuman(step, columns, ws.locale);
			const isMatch = activeLineageSteps
				? activeLineageSteps.has(step.id)
				: false;
			rawNodes.push({
				id: step.id,
				type: "dataFlowNode",
				position: { x: 0, y: 0 },
				data: {
					nodeKind: "step",
					nodeId: step.id,
					badge,
					title: desc.title,
					subtitle: desc.subtitle,
					rejectedDelta: eff?.removedRowCount ?? 0,
					warningCount: eff?.warnings.length ?? 0,
					step,
					selected: ws.selectedNodeId === step.id,
					highlightedByLineage: isMatch,
					dimmedByLineage: Boolean(activeLineageSteps && !isMatch),
					isHorizontal,
					locale: ws.locale,
					reducedMotion: ws.reducedMotion,
					onInspect: (id) => void ws.inspectNode(id, false),
					onOpenNdv: (id) => void ws.inspectNode(id, true),
					onToggleEnabled: (id) => void ws.toggleStepEnabled(id),
					onDuplicate: (id) => void ws.duplicateStep(id),
					onRemove: (id) => void ws.removeStep(id),
				},
			});
		}

		const verifierStatus = ws.manifest
			? "✓ Verified Run"
			: ws.previewReport
				? "GATE: APPROVE"
				: "Awaiting Run";

		rawNodes.push({
			id: "verifier_sink",
			type: "dataFlowNode",
			position: { x: 0, y: 0 },
			data: {
				nodeKind: "verifier",
				nodeId: "verifier_sink",
				badge: "VERIFIER & EXPORT",
				title: tr(ws.locale, "Kiểm chứng độc lập", "Independent Verifier"),
				subtitle: ws.manifest
					? `${ws.manifest.verifiedRowCount.toLocaleString()} verified rows`
					: ws.previewReport
						? `${ws.previewReport.outputRowCount.toLocaleString()} projected rows`
						: tr(ws.locale, "Sẵn sàng chạy kiểm chứng", "Ready for run gate"),
				statusText: verifierStatus,
				warningCount: ws.manifest?.remainingDiagnostics.length ?? 0,
				selected: ws.selectedNodeId === "verifier_sink",
				highlightedByLineage: false,
				dimmedByLineage: false,
				isHorizontal,
				locale: ws.locale,
				reducedMotion: ws.reducedMotion,
				onInspect: (id) => void ws.inspectNode(id, false),
				onOpenNdv: (id) => void ws.inspectNode(id, true),
			},
		});

		const chain = ["source_raw", "profiler_node", ...stepIds, "verifier_sink"];
		const energyActive =
			!ws.reducedMotion && (Boolean(ws.busyLabel) || Boolean(ws.previewReport));

		for (let i = 0; i < chain.length - 1; i += 1) {
			const src = chain[i]!;
			const tgt = chain[i + 1]!;
			const eff = effectByStepId.get(src);
			const nextEff = effectByStepId.get(tgt);
			const rowCount =
				eff?.outputRowCount ??
				nextEff?.inputRowCount ??
				(src === "source_raw" || src === "profiler_node"
					? totalRows
					: undefined);
			rawEdges.push({
				id: `e_${src}_${tgt}`,
				source: src,
				target: tgt,
				type: "arcaneEdge",
				data: {
					rowCountLabel:
						rowCount !== undefined ? rowCount.toLocaleString() : undefined,
					animatedEnergy: energyActive,
					onQuickInsert: tgt === "profiler_node" ? undefined : onQuickAddStep,
				},
			});
		}

		// Dagre auto-layout
		const g = new dagre.graphlib.Graph();
		g.setDefaultEdgeLabel(() => ({}));
		g.setGraph({
			rankdir: isHorizontal ? "LR" : "TB",
			nodesep: 42,
			ranksep: 88,
		});
		for (const n of rawNodes) {
			g.setNode(n.id, { width: 266, height: 138 });
		}
		for (const e of rawEdges) {
			g.setEdge(e.source, e.target);
		}
		dagre.layout(g);

		const positioned = rawNodes.map((n) => {
			const pos = g.node(n.id);
			return {
				...n,
				position: {
					x: (pos?.x ?? 0) - 133,
					y: (pos?.y ?? 0) - 69,
				},
			};
		});

		return { nodes: positioned, edges: rawEdges };
	}, [
		ws,
		columns,
		steps,
		effectByStepId,
		activeLineageSteps,
		isHorizontal,
		onQuickAddStep,
	]);

	return (
		<div
			className="flex-1 min-w-0 min-h-0 flex flex-col kn-dot-canvas rounded-2xl border overflow-hidden"
			style={flexStyle ? { flex: flexStyle } : undefined}
			data-testid="plan-flow-canvas-panel"
		>
			<NightSkyBackdrop theme={ws.theme} reducedMotion={ws.reducedMotion} />
			{/* Canvas Top Toolbar */}
			<div
				className="px-3 py-2 border-b flex items-center justify-between gap-2 flex-wrap z-10 relative"
				style={{
					background:
						"color-mix(in srgb, var(--color-surface) 92%, transparent)",
					backdropFilter: "blur(8px)",
				}}
			>
				<div className="flex items-center gap-2 flex-wrap">
					<span className="font-bold text-[13px]">
						{tr(ws.locale, "Sơ đồ quy trình", "Pipeline Graph")}
					</span>
					<span className="kn-pill font-mono-code">
						{steps.length} {tr(ws.locale, "bước", "steps")}
					</span>

					<label className="flex items-center gap-1.5 text-[11.5px] font-semibold">
						<span style={{ color: "var(--color-text-secondary)" }}>
							{tr(ws.locale, "Lineage cột:", "Column Lineage:")}
						</span>
						<select
							value={lineageColumnId}
							data-testid="lineage-column-select"
							onChange={(e) => setLineageColumnId(e.target.value)}
							className="px-2 py-1 rounded-lg border text-[11.5px]"
							style={{ background: "var(--color-card)" }}
						>
							<option value="">{tr(ws.locale, "Tất cả", "All")}</option>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
				</div>

				<div className="flex items-center gap-1.5 flex-wrap">
					<button
						type="button"
						className="kn-btn kn-btn-sm"
						onClick={() => setIsHorizontal((v) => !v)}
					>
						{isHorizontal
							? tr(ws.locale, "Luồng ngang", "Horizontal")
							: tr(ws.locale, "Luồng dọc", "Vertical")}
					</button>
					<button
						type="button"
						className={`kn-btn kn-btn-sm ${showMiniMap ? "kn-btn-mint" : ""}`}
						onClick={() => setShowMiniMap((v) => !v)}
					>
						MiniMap
					</button>
					<button
						type="button"
						className={`kn-btn kn-btn-sm ${viewMode === "list" ? "kn-btn-mint" : ""}`}
						data-testid="toggle-list-view-btn"
						onClick={() =>
							setViewMode((m) => (m === "graph" ? "list" : "graph"))
						}
					>
						{viewMode === "graph"
							? tr(ws.locale, "Danh sách", "List View")
							: tr(ws.locale, "Sơ đồ", "Graph View")}
					</button>
					<button
						type="button"
						className="kn-btn kn-btn-sm kn-btn-primary"
						onClick={onQuickAddStep}
						data-testid="canvas-add-step-btn"
					>
						+ {tr(ws.locale, "Thêm bước", "Add Step")}
					</button>
					{onClose ? (
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							onClick={onClose}
							data-testid="close-flow-canvas-btn"
							title={tr(ws.locale, "Ẩn sơ đồ quy trình", "Hide Pipeline Graph")}
						>
							{tr(ws.locale, "Ẩn", "Hide")}
						</button>
					) : null}
				</div>
			</div>

			{/* Graph OR Accessible List View */}
			{viewMode === "graph" ? (
				<div
					ref={reactFlowHostRef}
					className="flex-1 min-h-0 relative z-[1]"
					data-testid="plan-flow-reactflow"
				>
					<ReactFlow
						nodes={nodes}
						edges={edges}
						nodeTypes={nodeTypes}
						edgeTypes={edgeTypes}
						fitView
						fitViewOptions={{ padding: 0.2 }}
						minZoom={0.35}
						maxZoom={1.7}
						proOptions={{ hideAttribution: true }}
						style={{
							position: "relative",
							zIndex: 1,
							background: "transparent",
							backgroundColor: "transparent",
						}}
					>
						<AutoFitFlowViewport
							hostRef={reactFlowHostRef}
							nodeCount={nodes.length}
							isHorizontal={isHorizontal}
						/>
						<Controls showInteractive={false} />
						{showMiniMap ? (
							<MiniMap
								pannable
								zoomable
								nodeColor={(n) => {
									const d = n.data as DataFlowNodeData | undefined;
									if (d?.nodeKind === "loader") return "var(--color-secondary)";
									if (d?.nodeKind === "profiler") return "var(--color-warning)";
									if (d?.nodeKind === "verifier") return "var(--color-success)";
									return "var(--color-accent)";
								}}
							/>
						) : null}
					</ReactFlow>
				</div>
			) : (
				<div
					className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-2.5 relative z-[1]"
					data-testid="plan-list-view"
				>
					{steps.length === 0 ? (
						<div className="kn-card p-6 text-center text-[12.5px]">
							{tr(
								ws.locale,
								"Chưa có bước xử lý nào. Chọn gợi ý ở panel Trợ lý bên cạnh hoặc bấm + Thêm bước.",
								"No steps yet. Choose suggestions in the Advisor panel or click + Add Step.",
							)}
						</div>
					) : (
						steps.map((step, idx) => {
							const info = describeStepHuman(step, columns, ws.locale);
							const eff = effectByStepId.get(step.id);
							return (
								<div
									key={step.id}
									className="kn-card p-3 flex items-center justify-between gap-3"
								>
									<div className="min-w-0">
										<div className="flex items-center gap-2">
											<span className="kn-pill kn-pill-accent font-mono-code">
												#{idx + 1} · {step.op}
											</span>
											<strong className="text-[13px] truncate">
												{info.title}
											</strong>
											{eff && eff.removedRowCount > 0 ? (
												<span className="kn-pill kn-pill-warn font-mono-code">
													-{eff.removedRowCount} rejected
												</span>
											) : null}
										</div>
										<div
											className="text-[11.5px] mt-1"
											style={{ color: "var(--color-text-secondary)" }}
										>
											{info.subtitle}
										</div>
									</div>

									<div className="flex items-center gap-1.5 shrink-0">
										<button
											type="button"
											className="kn-btn kn-btn-sm"
											disabled={idx === 0}
											onClick={() => void ws.moveStep(step.id, -1)}
										>
											↑
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm"
											disabled={idx === steps.length - 1}
											onClick={() => void ws.moveStep(step.id, 1)}
										>
											↓
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-mint"
											onClick={() => void ws.inspectNode(step.id, true)}
										>
											<ArcaneIcon name="crystal-eye" size={13} />
											NDV
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-danger"
											onClick={() => void ws.removeStep(step.id)}
										>
											<ArcaneIcon name="trash-can" size={13} />
										</button>
									</div>
								</div>
							);
						})
					)}
				</div>
			)}
		</div>
	);
}
