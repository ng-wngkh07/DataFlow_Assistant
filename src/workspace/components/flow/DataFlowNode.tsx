import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import type { PlanStep } from "../../../domain/index.ts";
import { type Locale, tr } from "../../i18n.ts";
import { ArcaneIcon } from "../../vfx/ArcaneIcon.tsx";
import { ChibiGhostAvatar } from "../../vfx/ChibiGhostAvatar.tsx";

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
	reducedMotion: boolean;
	onInspect: (nodeId: string) => void;
	onOpenNdv: (nodeId: string) => void;
	onToggleEnabled?: (stepId: string) => void;
	onDuplicate?: (stepId: string) => void;
	onRemove?: (stepId: string) => void;
}

export type FlowNodeType = Node<DataFlowNodeData, "dataFlowNode">;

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
					? "0 0 0 2px var(--color-tertiary), 0 14px 28px -12px var(--color-glow)"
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
				{/* Top Kind Bar + Status Badge + Chibi Ghost Warning */}
				<div className="flex items-center justify-between gap-2 mb-1.5">
					<span
						className="text-[10px] font-extrabold tracking-wider uppercase px-2 py-0.5 rounded-full"
						style={{
							background: `color-mix(in srgb, ${kindAccent} 18%, transparent)`,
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
						{data.badge}
					</span>

					<div className="flex items-center gap-1">
						{hasWarn ? (
							<span
								className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10.5px] font-bold"
								data-testid={`node-ghost-warning-${data.nodeId}`}
								style={{
									background: "var(--color-error-aura)",
									color: "var(--color-error-ink)",
									border: "1px solid var(--color-error)",
								}}
								title={`${data.warningCount} ${tr(data.locale, "cảnh báo", "warnings")}`}
							>
								<ChibiGhostAvatar
									variant="spirit"
									size={16}
									reducedMotion={data.reducedMotion}
								/>
								{data.warningCount}
							</span>
						) : null}

						{data.rejectedDelta && data.rejectedDelta > 0 ? (
							<span
								className="kn-pill kn-pill-warn font-mono-code text-[10px]"
								data-testid={`node-rejected-badge-${data.nodeId}`}
							>
								-{data.rejectedDelta} rejected
							</span>
						) : null}
					</div>
				</div>

				{/* Primary Title + Human Description */}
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

			{/* Arcane Chibi Action Strip */}
			<div className="flex items-center justify-between gap-1 pt-2 mt-2 border-t nodrag">
				<div className="flex items-center gap-1">
					<button
						type="button"
						className="kn-btn kn-btn-sm"
						style={{ padding: "3px 6px" }}
						title={tr(data.locale, "Kiểm tra (Inspect)", "Inspect")}
						onClick={() => data.onInspect(data.nodeId)}
					>
						<ArcaneIcon name="all-seeing-eye" size={13} />
						<span className="text-[10.5px]">Inspect</span>
					</button>
					<button
						type="button"
						className="kn-btn kn-btn-sm kn-btn-mint"
						style={{ padding: "3px 6px" }}
						title="NDV (Input | Config | Output)"
						data-testid={`node-ndv-btn-${data.nodeId}`}
						onClick={() => data.onOpenNdv(data.nodeId)}
					>
						<ArcaneIcon name="crystal-eye" size={13} />
						<span className="text-[10.5px]">NDV</span>
					</button>
				</div>

				{data.step ? (
					<div className="flex items-center gap-1">
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							style={{ padding: "3px 5px" }}
							title={tr(data.locale, "Bật / tắt bước", "Toggle step")}
							aria-label={tr(data.locale, "Bật/tắt", "Toggle")}
							onClick={() => data.onToggleEnabled?.(data.step!.id)}
						>
							<ArcaneIcon name="power-lightning" size={12} />
						</button>
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							style={{ padding: "3px 5px" }}
							title={tr(data.locale, "Nhân bản bước", "Duplicate step")}
							aria-label={tr(data.locale, "Nhân bản", "Duplicate")}
							onClick={() => data.onDuplicate?.(data.step!.id)}
						>
							<ArcaneIcon name="solar-copy" size={12} />
						</button>
						<button
							type="button"
							className="kn-btn kn-btn-sm kn-btn-danger"
							style={{ padding: "3px 5px" }}
							title={tr(data.locale, "Xóa bước", "Delete step")}
							aria-label={tr(data.locale, "Xóa", "Delete")}
							onClick={() => data.onRemove?.(data.step!.id)}
						>
							<ArcaneIcon name="trash-can" size={12} />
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
