import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import {
	AlertTriangle,
	Copy,
	Database,
	Eye,
	Power,
	ScanSearch,
	ShieldCheck,
	Trash2,
	Wand2,
} from "lucide-react";
import type { PlanStep } from "../../../domain/index.ts";
import { type Locale, tr } from "../../i18n.ts";

export interface DataFlowNodeData extends Record<string, unknown> {
	nodeKind: "loader" | "profiler" | "step" | "verifier";
	nodeId: string;
	badge: string;
	title: string;
	subtitle: string;
	statusText?: string;
	rejectedDelta?: number;
	warningCount?: number;
	step?: PlanStep;
	selected: boolean;
	highlightedByLineage: boolean;
	dimmedByLineage: boolean;
	isHorizontal: boolean;
	locale: Locale;
	onInspect: (nodeId: string) => void;
	onOpenNdv: (nodeId: string) => void;
	onToggleEnabled?: (stepId: string) => void;
	onDuplicate?: (stepId: string) => void;
	onRemove?: (stepId: string) => void;
}

export type FlowNodeType = Node<DataFlowNodeData, "dataFlowNode">;

function KindIcon({ kind }: { kind: DataFlowNodeData["nodeKind"] }) {
	if (kind === "loader") return <Database size={12} />;
	if (kind === "profiler") return <ScanSearch size={12} />;
	if (kind === "verifier") return <ShieldCheck size={12} />;
	return <Wand2 size={12} />;
}

export function DataFlowNode({ data }: NodeProps<FlowNodeType>) {
	const disabled = data.step?.enabled === false;
	const hasWarn = (data.warningCount ?? 0) > 0;
	const targetPos = data.isHorizontal ? Position.Left : Position.Top;
	const sourcePos = data.isHorizontal ? Position.Right : Position.Bottom;

	const kindAccent =
		data.nodeKind === "loader"
			? "var(--color-secondary)"
			: data.nodeKind === "profiler"
				? "var(--color-warning)"
				: data.nodeKind === "verifier"
					? "var(--color-success)"
					: "var(--color-accent)";

	return (
		<div
			data-testid={`flow-node-${data.nodeId}`}
			className={[
				"kn-flow-node",
				data.selected ? "is-selected" : "",
				disabled ? "is-disabled" : "",
				hasWarn ? "has-warning" : "",
			]
				.filter(Boolean)
				.join(" ")}
			style={{
				opacity: data.dimmedByLineage ? 0.36 : undefined,
				boxShadow: data.highlightedByLineage
					? "0 0 0 2px var(--color-accent), 0 10px 24px -10px var(--color-shadow)"
					: undefined,
			}}
		>
			{data.nodeKind !== "loader" ? (
				<Handle
					type="target"
					position={targetPos}
					style={{
						width: 10,
						height: 10,
						background: kindAccent,
						border: "2px solid var(--color-surface)",
					}}
				/>
			) : null}

			<button
				type="button"
				onClick={() => data.onInspect(data.nodeId)}
				className="w-full text-left bg-transparent border-0 p-0 cursor-pointer block"
			>
				<div className="flex items-center justify-between gap-2 mb-1.5">
					<span
						className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full"
						style={{
							background: `color-mix(in srgb, ${kindAccent} 16%, transparent)`,
							color:
								data.nodeKind === "loader"
									? "var(--color-secondary-ink)"
									: data.nodeKind === "profiler"
										? "var(--color-warning-ink)"
										: data.nodeKind === "verifier"
											? "var(--color-success-ink)"
											: "var(--color-accent-ink)",
						}}
					>
						<KindIcon kind={data.nodeKind} />
						{data.badge}
					</span>

					<div className="flex items-center gap-1">
						{hasWarn ? (
							<span
								className="kn-pill kn-pill-warn text-[10.5px] py-0 px-1.5"
								data-testid={`node-ghost-warning-${data.nodeId}`}
								title={`${data.warningCount} ${tr(data.locale, "cảnh báo", "warnings")}`}
							>
								<AlertTriangle size={11} />
								{data.warningCount}
							</span>
						) : null}

						{data.rejectedDelta && data.rejectedDelta > 0 ? (
							<span
								className="kn-pill kn-pill-warn font-mono-code text-[10px]"
								data-testid={`node-rejected-badge-${data.nodeId}`}
							>
								-{data.rejectedDelta}
							</span>
						) : null}
					</div>
				</div>

				<div className="font-bold text-[12.5px] leading-snug truncate">
					{data.title}
				</div>
				<div
					className="text-[11px] mt-0.5 line-clamp-2"
					style={{ color: "var(--color-text-secondary)" }}
				>
					{data.subtitle}
				</div>

				{data.statusText ? (
					<div className="mt-2">
						<span className="kn-pill font-mono-code text-[10.5px]">
							{data.statusText}
						</span>
					</div>
				) : null}
			</button>

			<div
				className="flex items-center justify-between gap-1 pt-2 mt-2 border-t nodrag nopan"
				onPointerDown={(e) => e.stopPropagation()}
			>
				<div className="flex items-center gap-1">
					<button
						type="button"
						className="kn-btn kn-btn-sm kn-btn-mint nodrag nopan"
						style={{ padding: "3px 8px", minHeight: 26 }}
						title={tr(
							data.locale,
							"Xem dữ liệu vào/ra (NDV)",
							"Inspect Input & Output (NDV)",
						)}
						data-testid={`node-ndv-btn-${data.nodeId}`}
						onPointerDown={(e) => e.stopPropagation()}
						onClick={(e) => {
							e.stopPropagation();
							data.onOpenNdv(data.nodeId);
						}}
					>
						<Eye size={12} />
						<span className="text-[11px]">
							{tr(data.locale, "Chi tiết", "NDV")}
						</span>
					</button>
				</div>

				{data.step ? (
					<div className="flex items-center gap-1">
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							style={{ padding: "3px 6px", minHeight: 26 }}
							title={tr(data.locale, "Bật / tắt bước", "Toggle step")}
							aria-label={tr(data.locale, "Bật/tắt", "Toggle")}
							onClick={() => data.onToggleEnabled?.(data.step!.id)}
						>
							<Power size={12} />
						</button>
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							style={{ padding: "3px 6px", minHeight: 26 }}
							title={tr(data.locale, "Nhân bản bước", "Duplicate step")}
							aria-label={tr(data.locale, "Nhân bản", "Duplicate")}
							onClick={() => data.onDuplicate?.(data.step!.id)}
						>
							<Copy size={12} />
						</button>
						<button
							type="button"
							className="kn-btn kn-btn-sm kn-btn-danger"
							style={{ padding: "3px 6px", minHeight: 26 }}
							title={tr(data.locale, "Xóa bước", "Delete step")}
							aria-label={tr(data.locale, "Xóa", "Delete")}
							onClick={() => data.onRemove?.(data.step!.id)}
						>
							<Trash2 size={12} />
						</button>
					</div>
				) : null}
			</div>

			{data.nodeKind !== "verifier" ? (
				<Handle
					type="source"
					position={sourcePos}
					style={{
						width: 10,
						height: 10,
						background: kindAccent,
						border: "2px solid var(--color-surface)",
					}}
				/>
			) : null}
		</div>
	);
}
