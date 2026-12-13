import {
	BaseEdge,
	type Edge,
	EdgeLabelRenderer,
	type EdgeProps,
	getBezierPath,
} from "@xyflow/react";

interface FlowEdgeData extends Record<string, unknown> {
	rowCountLabel?: string;
	onQuickInsert?: () => void;
}

export type FlowEdgeType = Edge<FlowEdgeData, "flowEdge">;

export function FlowEdge({
	id,
	sourceX,
	sourceY,
	targetX,
	targetY,
	sourcePosition,
	targetPosition,
	data,
}: EdgeProps<FlowEdgeType>) {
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
					stroke: "var(--color-border-hover)",
					strokeWidth: 2,
				}}
			/>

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
								borderColor: "var(--color-border)",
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
							className="w-5 h-5 rounded-full flex items-center justify-center text-[12px] font-bold border shadow-sm hover:scale-105 transition-transform"
							style={{
								background: "var(--color-surface)",
								borderColor: "var(--color-accent)",
								color: "var(--color-accent-ink)",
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
