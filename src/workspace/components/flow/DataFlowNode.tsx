import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import {
	Activity,
	AlertTriangle,
	CheckCircle2,
	Copy,
	Database,
	Eye,
	Filter,
	Layers,
	Maximize2,
	Power,
	ShieldCheck,
	Sparkles,
	Trash2,
	Wand2,
} from "lucide-react";
import { memo } from "react";
import type { FlowNodeCategory } from "../../../domain/index.ts";

export interface NodeAssetCheckBadge {
	label: string;
	severity: "pass" | "warn" | "fail";
}

export interface DataFlowNodeData extends Record<string, unknown> {
	kind: "source" | "profiler" | "step" | "verifier";
	category: FlowNodeCategory;
	stepIndex?: number;
	stepId?: string;
	opLabel: string;
	title: string;
	subtitle: string;
	status: "idle" | "previewed" | "warning" | "disabled" | "verified";
	inputRows?: number;
	outputRows?: number;
	removedRows?: number;
	modifiedCells?: number;
	columnBadges: string[];
	assetChecks?: NodeAssetCheckBadge[];
	dimmed?: boolean;
	isInspected?: boolean;
	layoutDir: "LR" | "TB";
	onInspect?: () => void;
	onOpenNdv?: (initialRightTab?: "output" | "rejected") => void;
	onToggle?: () => void;
	onDuplicate?: () => void;
	onRemove?: () => void;
}

export type DataFlowCanvasNode = Node<DataFlowNodeData, "dataflow">;

const CATEGORY_META: Record<
	FlowNodeCategory,
	{ accent: string; softBg: string; tag: string; Icon: typeof Database }
> = {
	loader: {
		accent: "var(--info-text)",
		softBg: "var(--diff-new-bg)",
		tag: "DATA LOADER",
		Icon: Database,
	},
	profiler: {
		accent: "var(--accent-primary)",
		softBg: "var(--accent-soft)",
		tag: "PROFILER",
		Icon: Activity,
	},
	cleaner: {
		accent: "var(--status-ok)",
		softBg: "var(--status-ok-bg)",
		tag: "CLEANER",
		Icon: Sparkles,
	},
	transform: {
		accent: "var(--info-text)",
		softBg: "var(--diff-new-bg)",
		tag: "TRANSFORM",
		Icon: Wand2,
	},
	filter: {
		accent: "var(--status-warn)",
		softBg: "var(--status-warn-bg)",
		tag: "FILTER / ROUTER",
		Icon: Filter,
	},
	aggregate: {
		accent: "var(--accent-primary)",
		softBg: "var(--accent-soft)",
		tag: "AGGREGATE",
		Icon: Layers,
	},
	verifier: {
		accent: "var(--status-ok)",
		softBg: "var(--status-ok-bg)",
		tag: "VERIFIER & EXPORT",
		Icon: ShieldCheck,
	},
};

function statusDotColor(status: DataFlowNodeData["status"]): string {
	switch (status) {
		case "verified":
		case "previewed":
			return "var(--status-ok)";
		case "warning":
			return "var(--status-warn)";
		case "disabled":
			return "var(--text-muted)";
		case "idle":
			return "var(--accent-primary)";
	}
}

export const DataFlowNode = memo(function DataFlowNode({
	data,
	selected,
}: NodeProps<DataFlowCanvasNode>) {
	const meta = CATEGORY_META[data.category];
	const Icon = meta.Icon;
	const targetPos = data.layoutDir === "LR" ? Position.Left : Position.Top;
	const sourcePos = data.layoutDir === "LR" ? Position.Right : Position.Bottom;
	const isDisabled = data.status === "disabled";

	return (
		<div
			className="df-flow-node group relative rounded-xl border transition-all select-none"
			data-testid={`flow-node-${data.stepId ?? data.kind}`}
			style={{
				width: 268,
				backgroundColor: "var(--bg-surface)",
				borderColor:
					selected || data.isInspected ? meta.accent : "var(--border-subtle)",
				borderWidth: selected || data.isInspected ? 2 : 1,
				boxShadow:
					selected || data.isInspected
						? `0 0 0 3px ${meta.softBg}, var(--shadow-md)`
						: "var(--shadow-sm)",
				opacity: data.dimmed ? 0.28 : isDisabled ? 0.58 : 1,
			}}
		>
			{data.kind !== "source" && (
				<Handle
					type="target"
					position={targetPos}
					style={{
						width: 11,
						height: 11,
						background: meta.accent,
						border: "2px solid var(--bg-surface)",
					}}
				/>
			)}

			{/* Colored category header strip (Mage.ai / KNIME / Dataiku style) */}
			<div
				className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-t-[10px] border-b"
				style={{
					backgroundColor: meta.softBg,
					borderColor: "var(--border-subtle)",
				}}
			>
				<div className="flex items-center gap-1.5 min-w-0">
					<Icon
						className="w-3.5 h-3.5 shrink-0"
						style={{ color: meta.accent }}
					/>
					<span
						className="text-[10px] font-extrabold tracking-wider truncate"
						style={{ color: meta.accent }}
					>
						{data.stepIndex !== undefined
							? `#${data.stepIndex + 1} · ${meta.tag}`
							: meta.tag}
					</span>
				</div>

				{/* Traffic-light execution indicator */}
				<div className="flex items-center gap-1.5 shrink-0">
					<span
						className="w-2.5 h-2.5 rounded-full inline-block"
						title={data.status}
						style={{
							backgroundColor: statusDotColor(data.status),
							boxShadow:
								data.status === "verified" || data.status === "previewed"
									? "0 0 6px var(--status-ok)"
									: undefined,
						}}
					/>
				</div>
			</div>

			{/* Main body */}
			<div className="px-3 py-2.5 flex flex-col gap-1.5">
				<div
					className="text-xs font-bold leading-snug line-clamp-2"
					style={{ color: "var(--text-primary)" }}
				>
					{data.title}
				</div>
				<div
					className="text-[11px] leading-snug line-clamp-2"
					style={{ color: "var(--text-secondary)" }}
				>
					{data.subtitle}
				</div>

				{/* Throughput & Diff badges */}
				{(data.outputRows !== undefined ||
					(data.modifiedCells !== undefined && data.modifiedCells > 0)) && (
					<div className="flex flex-wrap items-center gap-1.5 pt-1">
						{data.outputRows !== undefined && (
							<span
								className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold"
								style={{
									backgroundColor: "var(--bg-muted)",
									color: "var(--text-primary)",
								}}
							>
								{data.outputRows.toLocaleString()} rows
							</span>
						)}
						{data.removedRows !== undefined && data.removedRows > 0 && (
							<button
								type="button"
								title="Inspect quarantined / rejected rows"
								className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer hover:opacity-80"
								style={{
									backgroundColor: "var(--status-warn-bg)",
									color: "var(--status-warn)",
								}}
								onClick={(e) => {
									e.stopPropagation();
									data.onOpenNdv?.("rejected");
								}}
							>
								-{data.removedRows.toLocaleString()} rejected
							</button>
						)}
						{data.modifiedCells !== undefined && data.modifiedCells > 0 && (
							<span
								className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold"
								style={{
									backgroundColor: "var(--accent-soft)",
									color: "var(--accent-primary)",
								}}
							>
								~{data.modifiedCells.toLocaleString()} cells
							</span>
						)}
					</div>
				)}

				{/* Dagster-style Asset Checks Pills */}
				{data.assetChecks && data.assetChecks.length > 0 && (
					<div className="flex flex-wrap gap-1 pt-0.5">
						{data.assetChecks.slice(0, 4).map((chk) => {
							const isPass = chk.severity === "pass";
							const isFail = chk.severity === "fail";
							return (
								<span
									key={chk.label}
									className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold"
									style={{
										backgroundColor: isPass
											? "var(--status-ok-bg)"
											: isFail
												? "var(--status-err-bg)"
												: "var(--status-warn-bg)",
										color: isPass
											? "var(--status-ok)"
											: isFail
												? "var(--status-err)"
												: "var(--status-warn)",
									}}
								>
									{isPass ? (
										<CheckCircle2 className="w-2.5 h-2.5" />
									) : (
										<AlertTriangle className="w-2.5 h-2.5" />
									)}
									{chk.label}
								</span>
							);
						})}
					</div>
				)}

				{/* Column Lineage chips */}
				{data.columnBadges.length > 0 && (
					<div className="flex flex-wrap gap-1 pt-0.5">
						{data.columnBadges.slice(0, 3).map((col) => (
							<span
								key={col}
								className="px-1.5 py-0.5 rounded-md text-[10px] font-mono border truncate max-w-[100px]"
								style={{
									borderColor: "var(--border-subtle)",
									color: "var(--text-secondary)",
									backgroundColor: "var(--bg-canvas)",
								}}
							>
								{col}
							</span>
						))}
						{data.columnBadges.length > 3 && (
							<span
								className="text-[10px] px-1"
								style={{ color: "var(--text-muted)" }}
							>
								+{data.columnBadges.length - 3}
							</span>
						)}
					</div>
				)}
			</div>

			{/* Footer Quick-Action Toolbar (n8n / KNIME hover & selected bar) */}
			<div
				className="flex items-center justify-between px-2.5 py-1.5 border-t rounded-b-[10px] text-[10px]"
				style={{
					borderColor: "var(--border-subtle)",
					backgroundColor: "var(--bg-muted)",
				}}
			>
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						className="inline-flex items-center gap-1 font-semibold px-1.5 py-0.5 rounded hover:opacity-80 cursor-pointer"
						style={{ color: meta.accent }}
						onClick={(e) => {
							e.stopPropagation();
							data.onInspect?.();
						}}
					>
						<Eye className="w-3 h-3" />
						<span>Inspect</span>
					</button>
					{data.onOpenNdv && (
						<button
							type="button"
							title="Open 3-Column Node Details View (INPUT | CONFIG | OUTPUT)"
							className="inline-flex items-center gap-0.5 font-semibold px-1.5 py-0.5 rounded hover:opacity-80 cursor-pointer"
							style={{ color: "var(--text-secondary)" }}
							onClick={(e) => {
								e.stopPropagation();
								data.onOpenNdv?.("output");
							}}
						>
							<Maximize2 className="w-2.5 h-2.5" />
							<span>NDV</span>
						</button>
					)}
				</div>

				{data.kind === "step" && (
					<div className="flex items-center gap-1">
						<button
							type="button"
							title={isDisabled ? "Enable step" : "Disable step"}
							aria-label={isDisabled ? "Enable step" : "Disable step"}
							className="p-1 rounded hover:opacity-80 cursor-pointer"
							style={{
								color: isDisabled ? "var(--status-warn)" : "var(--text-muted)",
							}}
							onClick={(e) => {
								e.stopPropagation();
								data.onToggle?.();
							}}
						>
							<Power className="w-3 h-3" />
						</button>
						<button
							type="button"
							title="Duplicate step"
							aria-label="Duplicate step"
							className="p-1 rounded hover:opacity-80 cursor-pointer"
							style={{ color: "var(--text-muted)" }}
							onClick={(e) => {
								e.stopPropagation();
								data.onDuplicate?.();
							}}
						>
							<Copy className="w-3 h-3" />
						</button>
						<button
							type="button"
							title="Remove step"
							aria-label="Remove step"
							className="p-1 rounded hover:opacity-80 cursor-pointer"
							style={{ color: "var(--status-err)" }}
							onClick={(e) => {
								e.stopPropagation();
								data.onRemove?.();
							}}
						>
							<Trash2 className="w-3 h-3" />
						</button>
					</div>
				)}
			</div>

			{data.kind !== "verifier" && data.category !== "aggregate" && (
				<Handle
					type="source"
					position={sourcePos}
					style={{
						width: 11,
						height: 11,
						background: meta.accent,
						border: "2px solid var(--bg-surface)",
					}}
				/>
			)}
		</div>
	);
});
