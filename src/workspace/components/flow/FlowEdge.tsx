import {
	BaseEdge,
	type Edge,
	EdgeLabelRenderer,
	type EdgeProps,
	getSmoothStepPath,
} from "@xyflow/react";
import { Plus } from "lucide-react";
import { memo } from "react";

export interface FlowEdgeData extends Record<string, unknown> {
	rowCount?: number;
	removedDelta?: number;
	insertAfterIndex?: number;
	dimmed?: boolean;
	onQuickInsert?: (afterIndex: number) => void;
}

export type DataFlowCanvasEdge = Edge<FlowEdgeData, "flowEdge">;

export const FlowEdge = memo(function FlowEdge({
	id,
	sourceX,
	sourceY,
	targetX,
	targetY,
	sourcePosition,
	targetPosition,
	data,
	animated,
}: EdgeProps<DataFlowCanvasEdge>) {
	const [edgePath, labelX, labelY] = getSmoothStepPath({
		sourceX,
		sourceY,
		sourcePosition,
		targetX,
		targetY,
		targetPosition,
		borderRadius: 14,
	});

	const hasRows = data?.rowCount !== undefined;
	const canInsert =
		data?.insertAfterIndex !== undefined &&
		typeof data.onQuickInsert === "function";

	return (
		<>
			<BaseEdge
				id={id}
				path={edgePath}
				style={{
					stroke: data?.dimmed
						? "var(--border-subtle)"
						: "var(--accent-primary)",
					strokeWidth: data?.dimmed ? 1.5 : 2.2,
					opacity: data?.dimmed ? 0.3 : 0.85,
					strokeDasharray: animated ? "6 4" : undefined,
				}}
			/>
			{(hasRows || canInsert) && (
				<EdgeLabelRenderer>
					<div
						className="nodrag nopan flex items-center gap-1"
						style={{
							position: "absolute",
							transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
							pointerEvents: "all",
							opacity: data?.dimmed ? 0.3 : 1,
						}}
					>
						{hasRows && (
							<span
								className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold border shadow-xs"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-subtle)",
									color: "var(--text-secondary)",
								}}
							>
								{data?.rowCount?.toLocaleString()}
							</span>
						)}
						{canInsert && (
							<button
								type="button"
								title="Insert step here"
								aria-label="Insert step on connection"
								className="w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer transition-transform hover:scale-110"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--accent-primary)",
									color: "var(--accent-primary)",
								}}
								onClick={(e) => {
									e.stopPropagation();
									if (data?.insertAfterIndex !== undefined) {
										data.onQuickInsert?.(data.insertAfterIndex);
									}
								}}
							>
								<Plus className="w-3 h-3" />
							</button>
						)}
					</div>
				</EdgeLabelRenderer>
			)}
		</>
	);
});
