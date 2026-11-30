import { useEffect, useState } from "react";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	Legend,
	Pie,
	PieChart,
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import type { ColumnDescriptor } from "../../domain/index.ts";
import type {
	ChartFamily,
	DashboardChartSeries,
	ViewFilterSpec,
} from "../../views/dashboard/series.ts";

const PALETTE = [
	"#2563eb",
	"#10b981",
	"#f59e0b",
	"#ef4444",
	"#8b5cf6",
	"#06b6d4",
	"#ec4899",
	"#64748b",
];

interface DashboardPanelProps {
	columns: readonly ColumnDescriptor[];
	onLoadChart: (spec: {
		family: ChartFamily;
		xColumnId: string;
		yColumnId?: string;
		seriesColumnId?: string;
		aggregation: "sum" | "mean" | "count";
		viewFilter?: ViewFilterSpec;
	}) => Promise<DashboardChartSeries | null>;
}

export function DashboardPanel({ columns, onLoadChart }: DashboardPanelProps) {
	const numericCols = columns.filter(
		(c) => c.inferredType === "integer" || c.inferredType === "decimal",
	);
	const firstCol = columns[0]?.columnId ?? "c1";
	const firstNum = numericCols[0]?.columnId ?? firstCol;
	const secondNum = numericCols[1]?.columnId ?? firstNum;

	const [family, setFamily] = useState<ChartFamily>("bar");
	const [xCol, setXCol] = useState(firstCol);
	const [yCol, setYCol] = useState(firstNum);
	const [seriesCol, setSeriesCol] = useState(columns[1]?.columnId ?? firstCol);
	const [agg, setAgg] = useState<"sum" | "mean" | "count">("sum");
	const [filterCol, setFilterCol] = useState("");
	const [filterVal, setFilterVal] = useState("");
	const [chartData, setChartData] = useState<DashboardChartSeries | null>(null);

	useEffect(() => {
		let active = true;
		const targetY = family === "scatter" ? secondNum : yCol;
		onLoadChart({
			family,
			xColumnId: family === "histogram" ? firstNum : xCol,
			yColumnId: targetY,
			seriesColumnId: family === "grouped_stacked" ? seriesCol : undefined,
			aggregation: agg,
			viewFilter:
				filterCol && filterVal
					? { columnId: filterCol, equalsValue: filterVal }
					: undefined,
		}).then((res) => {
			if (active) setChartData(res);
		});
		return () => {
			active = false;
		};
	}, [
		family,
		xCol,
		yCol,
		seriesCol,
		agg,
		filterCol,
		filterVal,
		firstNum,
		secondNum,
		onLoadChart,
	]);

	return (
		<div
			className="rounded border p-4 flex flex-col gap-3"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-subtle)",
			}}
		>
			<div className="flex flex-wrap items-center gap-2 text-xs">
				<label className="flex items-center gap-1">
					Chart:
					<select
						aria-label="Chart family"
						value={family}
						onChange={(e) => setFamily(e.target.value as ChartFamily)}
						className="px-2 py-1 rounded border"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<option value="line_area">Line / Area</option>
						<option value="bar">Bar</option>
						<option value="donut">Donut / Pie</option>
						<option value="grouped_stacked">Grouped / Stacked</option>
						<option value="histogram">Histogram</option>
						<option value="scatter">Scatter</option>
					</select>
				</label>

				<label className="flex items-center gap-1">
					X:
					<select
						aria-label="X column"
						value={xCol}
						onChange={(e) => setXCol(e.target.value)}
						className="px-2 py-1 rounded border"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						{columns.map((c) => (
							<option key={c.columnId} value={c.columnId}>
								{c.displayLabel}
							</option>
						))}
					</select>
				</label>

				{family !== "histogram" && (
					<label className="flex items-center gap-1">
						Y:
						<select
							aria-label="Y column"
							value={yCol}
							onChange={(e) => setYCol(e.target.value)}
							className="px-2 py-1 rounded border"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-subtle)",
							}}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
				)}

				{family === "grouped_stacked" && (
					<label className="flex items-center gap-1">
						Series:
						<select
							aria-label="Series column"
							value={seriesCol}
							onChange={(e) => setSeriesCol(e.target.value)}
							className="px-2 py-1 rounded border"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-subtle)",
							}}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
				)}

				<label className="flex items-center gap-1">
					Agg:
					<select
						aria-label="Aggregation"
						value={agg}
						onChange={(e) => setAgg(e.target.value as "sum" | "mean" | "count")}
						className="px-2 py-1 rounded border"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<option value="sum">SUM</option>
						<option value="mean">MEAN</option>
						<option value="count">COUNT</option>
					</select>
				</label>

				{/* Independent View Filter (never mutates verified run or export!) */}
				<label className="flex items-center gap-1">
					View Filter:
					<select
						aria-label="View filter column"
						value={filterCol}
						onChange={(e) => setFilterCol(e.target.value)}
						className="px-2 py-1 rounded border"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					>
						<option value="">(None)</option>
						{columns.map((c) => (
							<option key={c.columnId} value={c.columnId}>
								{c.displayLabel}
							</option>
						))}
					</select>
				</label>
				{filterCol && (
					<input
						aria-label="View filter value"
						value={filterVal}
						onChange={(e) => setFilterVal(e.target.value)}
						placeholder="Exact value..."
						className="px-2 py-1 rounded border w-28"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-subtle)",
						}}
					/>
				)}
			</div>

			{chartData && (
				<div className="text-xs" style={{ color: "var(--text-secondary)" }}>
					Scope: <strong>{chartData.validObservations}</strong> valid /{" "}
					<strong>{chartData.totalRowsInView}</strong> rows in view (
					{chartData.excludedObservations} excluded)
					{chartData.methodNote ? ` · Method: ${chartData.methodNote}` : ""}
					{chartData.scatter?.sampled
						? ` · Sampled ${chartData.scatter.renderedCount}/${chartData.validObservations}`
						: ""}
				</div>
			)}

			<div className="w-full h-64">
				<ResponsiveContainer width="100%" height="100%">
					{family === "line_area" && chartData?.barOrLine ? (
						<AreaChart data={chartData.barOrLine}>
							<CartesianGrid strokeDasharray="3 3" />
							<XAxis dataKey="key" />
							<YAxis />
							<Tooltip />
							<Area
								type="monotone"
								dataKey="value"
								stroke="#2563eb"
								fill="#93c5fd"
							/>
						</AreaChart>
					) : family === "bar" && chartData?.barOrLine ? (
						<BarChart data={chartData.barOrLine}>
							<CartesianGrid strokeDasharray="3 3" />
							<XAxis dataKey="key" />
							<YAxis />
							<Tooltip />
							<Bar dataKey="value" fill="#2563eb" />
						</BarChart>
					) : family === "donut" && chartData?.donut ? (
						<PieChart>
							<Pie
								data={chartData.donut}
								dataKey="value"
								nameKey="key"
								innerRadius={50}
								outerRadius={85}
								label
							>
								{chartData.donut.map((d, idx) => (
									<Cell key={d.key} fill={PALETTE[idx % PALETTE.length]} />
								))}
							</Pie>
							<Tooltip />
							<Legend />
						</PieChart>
					) : family === "grouped_stacked" && chartData?.groupedStacked ? (
						<BarChart
							data={chartData.groupedStacked.points.map((p) => ({
								key: p.key,
								...p.series,
							}))}
						>
							<CartesianGrid strokeDasharray="3 3" />
							<XAxis dataKey="key" />
							<YAxis />
							<Tooltip />
							<Legend />
							{chartData.groupedStacked.seriesKeys.map((sk, idx) => (
								<Bar
									key={sk}
									dataKey={sk}
									stackId="a"
									fill={PALETTE[idx % PALETTE.length]}
								/>
							))}
						</BarChart>
					) : family === "histogram" && chartData?.histogram ? (
						<BarChart data={chartData.histogram}>
							<CartesianGrid strokeDasharray="3 3" />
							<XAxis dataKey="label" />
							<YAxis />
							<Tooltip />
							<Bar dataKey="count" fill="#10b981" />
						</BarChart>
					) : (
						<ScatterChart>
							<CartesianGrid />
							<XAxis type="number" dataKey="x" name="X" />
							<YAxis type="number" dataKey="y" name="Y" />
							<Tooltip />
							<Scatter data={chartData?.scatter?.points ?? []} fill="#8b5cf6" />
						</ScatterChart>
					)}
				</ResponsiveContainer>
			</div>
		</div>
	);
}
