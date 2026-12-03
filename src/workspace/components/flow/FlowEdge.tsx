import {
	BaseEdge,
	type Edge,
	EdgeLabelRenderer,
	type EdgeProps,
	getBezierPath,
} from "@xyflow/react";

interface FlowEdgeData extends Record<string, unknown> {
	rowCountLabel?: string;
	animatedEnergy?: boolean;
	onQuickInsert?: () => void;
}

export type ArcaneFlowEdgeType = Edge<FlowEdgeData, "arcaneEdge">;

export function FlowEdge({
	id,
	sourceX,
	sourceY,
	targetX,
	targetY,
	sourcePosition,
	targetPosition,
	data,
}: EdgeProps<ArcaneFlowEdgeType>) {
	const [edgePath, labelX, labelY] = getBezierPath({
		sourceX,
		sourceY,
		sourcePosition,
		targetX,
		targetY,
		targetPosition,
	});

	return (
		<>
			<BaseEdge
				id={id}
				path={edgePath}
				style={{
					stroke: "var(--color-accent)",
					strokeWidth: 2.2,
					opacity: 0.72,
				}}
			/>
			{data?.animatedEnergy ? (
				<path
					d={edgePath}
					fill="none"
					stroke="var(--color-secondary)"
					strokeWidth={2.5}
					className="kn-edge-energy"
					style={{ pointerEvents: "none" }}
				/>
			) : null}

			<EdgeLabelRenderer>
				<div
					style={{
						position: "absolute",
						transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
						pointerEvents: "all",
					}}
					className="nodrag nopan flex items-center gap-1"
				>
					{data?.rowCountLabel ? (
						<span
							className="kn-pill font-mono-code text-[10px]"
							style={{
								background: "var(--color-surface)",
								borderColor: "var(--color-border-hover)",
								padding: "1px 7px",
							}}
						>
							{data.rowCountLabel}
						</span>
					) : null}

					{data?.onQuickInsert ? (
						<button
							type="button"
							onClick={data.onQuickInsert}
							title="Chèn bước tại đây"
							className="w-5 h-5 rounded-full flex items-center justify-center text-[12px] font-bold border shadow-sm hover:scale-110 transition-transform"
							style={{
								background: "var(--color-surface)",
								borderColor: "var(--color-secondary)",
								color: "var(--color-secondary-ink)",
							}}
						>
							+
						</button>
					) : null}
				</div>
			</EdgeLabelRenderer>
		</>
	);
}
