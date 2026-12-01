import { BarChart3, Filter, Table2 } from "lucide-react";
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
import {
	type BarOrLineDatum,
	type ChartFamily,
	type DashboardChartSeries,
	GROUPED_CHART_LIMITS,
	type GroupedStackedDatum,
	type HistogramBinDatum,
	type ViewFilterSpec,
} from "../../views/dashboard/series.ts";
import type { Locale } from "../i18n.ts";

const palette = Array.from(
	{ length: 10 },
	(_, index) => `var(--chart-series-${index + 1})`,
);

const families = [
	["bar", "Cột", "Bar"],
	["line_area", "Đường theo thời gian", "Time series"],
	["donut", "Vành khuyên", "Donut"],
	["grouped_stacked", "Cột theo nhóm", "Grouped bars"],
	["histogram", "Phân bố tần suất", "Histogram"],
	["scatter", "Phân tán", "Scatter"],
] as const;

export interface ChartRequest {
	family: ChartFamily;
	xColumnId: string;
	yColumnId?: string;
	seriesColumnId?: string;
	aggregation: "sum" | "mean" | "count";
	viewFilter?: ViewFilterSpec;
}

interface DashboardPanelProps {
	locale: Locale;
	columns: readonly ColumnDescriptor[];
	verifiedRowCount: number;
	rowLimit?: number;
	onLoadChart: (spec: ChartRequest) => Promise<DashboardChartSeries | null>;
}

function ColumnOptions({ columns }: { columns: readonly ColumnDescriptor[] }) {
	return columns.map(({ columnId, displayLabel }) => (
		<option key={columnId} value={columnId}>
			{displayLabel}
		</option>
	));
}

export function DashboardPanel({
	locale,
	columns,
	verifiedRowCount,
	rowLimit,
	onLoadChart,
}: DashboardPanelProps) {
	const vi = locale === "vi";
	const numeric = columns.filter(
		(column) =>
			["integer", "decimal"].includes(column.inferredType) &&
			column.inferredRole !== "id",
	);
	const temporal = columns.filter((column) =>
		["date", "timestamp"].includes(column.inferredType),
	);
	const [family, setFamily] = useState<ChartFamily>("bar");
	const [xChoice, setXChoice] = useState("");
	const [yChoice, setYChoice] = useState("");
	const [seriesChoice, setSeriesChoice] = useState("");
	const [agg, setAgg] = useState<ChartRequest["aggregation"]>("count");
	const [filterCol, setFilterCol] = useState("");
	const [filterInput, setFilterInput] = useState("");
	const [filter, setFilter] = useState<ViewFilterSpec>();
	const [result, setResult] = useState<{
		key: string;
		data: DashboardChartSeries | null;
	}>();

	const xOptions =
		family === "line_area"
			? temporal
			: family === "histogram" || family === "scatter"
				? numeric
				: columns;
	const xCol =
		xOptions.find((c) => c.columnId === xChoice) ??
		xOptions.find((c) => c.inferredRole === "category") ??
		xOptions[0];
	const yOptions =
		family === "scatter"
			? numeric.filter((c) => c.columnId !== xCol?.columnId)
			: numeric;
	const yCol = yOptions.find((c) => c.columnId === yChoice) ?? yOptions[0];
	const groupOptions = columns.filter((c) => c.columnId !== xCol?.columnId);
	const group =
		groupOptions.find((c) => c.columnId === seriesChoice) ?? groupOptions[0];
	const hasAggregation = family !== "histogram" && family !== "scatter";
	const hasMean = family !== "donut" && family !== "grouped_stacked";
	const aggregation =
		!hasAggregation || (agg === "mean" && !hasMean) || !yCol ? "count" : agg;
	const needsY =
		family === "scatter" || (hasAggregation && aggregation !== "count");
	const xColumnId = xCol?.columnId;
	const yColumnId = needsY ? yCol?.columnId : undefined;
	const seriesColumnId =
		family === "grouped_stacked" ? group?.columnId : undefined;
	const validBinding = Boolean(
		xColumnId &&
			(!needsY || yColumnId) &&
			(family !== "grouped_stacked" || seriesColumnId),
	);
	const key = JSON.stringify([
		family,
		xColumnId,
		yColumnId,
		seriesColumnId,
		aggregation,
		filter,
	]);
	const data = result?.key === key ? result.data : undefined;
	const formatCount = (value: number) => value.toLocaleString(locale);
	const measure =
		family === "histogram" || (aggregation === "count" && family !== "scatter")
			? vi
				? "Số dòng"
				: "Row count"
			: yCol?.displayLabel;

	useEffect(() => {
		if (!xColumnId || !validBinding) return;
		let current = true;
		void onLoadChart({
			family,
			xColumnId,
			yColumnId,
			seriesColumnId,
			aggregation,
			viewFilter: filter,
		})
			.then((next) => {
				if (current) setResult({ key, data: next });
			})
			.catch(() => {
				if (current) setResult({ key, data: null });
			});
		return () => {
			current = false;
		};
	}, [
		family,
		xColumnId,
		yColumnId,
		seriesColumnId,
		aggregation,
		filter,
		validBinding,
		key,
		onLoadChart,
	]);

	return (
		<section className="df-card df-chart">
			<header>
				<span className="df-upload-icon">
					<BarChart3 size={21} aria-hidden="true" />
				</span>
				<div>
					<h2>
						{vi ? "Phân tích dữ liệu đã kiểm chứng" : "Explore verified data"}
					</h2>
					<p>
						{vi
							? "Chọn cột và cách tổng hợp để so sánh dữ liệu."
							: "Choose columns and aggregation to compare the data."}
					</p>
				</div>
			</header>
			<div className="df-chart-controls">
				<label>
					{vi ? "Loại biểu đồ" : "Chart"}
					<select
						aria-label="Chart family"
						value={family}
						onChange={(e) => setFamily(e.target.value as ChartFamily)}
					>
						{families.map(([id, name, en]) => (
							<option key={id} value={id}>
								{vi ? name : en}
							</option>
						))}
					</select>
				</label>
				<label>
					{family === "histogram"
						? vi
							? "Cột phân bố"
							: "Distribution column"
						: vi
							? "Cột trục X"
							: "X column"}
					<select
						aria-label="X column"
						value={xColumnId ?? ""}
						disabled={!xOptions.length}
						onChange={(e) => setXChoice(e.target.value)}
					>
						{!xOptions.length && (
							<option value="">
								{vi ? "Không có cột phù hợp" : "No eligible column"}
							</option>
						)}
						<ColumnOptions columns={xOptions} />
					</select>
				</label>
				{hasAggregation && (
					<label>
						{vi ? "Phép tổng hợp" : "Aggregation"}
						<select
							aria-label="Aggregation"
							value={aggregation}
							onChange={(e) =>
								setAgg(e.target.value as ChartRequest["aggregation"])
							}
						>
							<option value="count">{vi ? "Đếm dòng" : "Count rows"}</option>
							<option value="sum" disabled={!yCol}>
								{vi ? "Tổng" : "Sum"}
							</option>
							{hasMean && (
								<option value="mean" disabled={!yCol}>
									{vi ? "Trung bình" : "Mean"}
								</option>
							)}
						</select>
					</label>
				)}
				{needsY && (
					<label>
						{vi ? "Cột trục Y" : "Y column"}
						<select
							aria-label="Y column"
							value={yColumnId ?? ""}
							disabled={!yOptions.length}
							onChange={(e) => setYChoice(e.target.value)}
						>
							{!yOptions.length && (
								<option value="">
									{vi ? "Cần thêm cột số" : "Another numeric column is needed"}
								</option>
							)}
							<ColumnOptions columns={yOptions} />
						</select>
					</label>
				)}
				{family === "grouped_stacked" && (
					<label>
						{vi ? "Cột phân nhóm" : "Series column"}
						<select
							aria-label="Series column"
							value={seriesColumnId ?? ""}
							disabled={!groupOptions.length}
							onChange={(e) => setSeriesChoice(e.target.value)}
						>
							{!groupOptions.length && (
								<option value="">
									{vi ? "Cần thêm một cột" : "Another column is needed"}
								</option>
							)}
							<ColumnOptions columns={groupOptions} />
						</select>
					</label>
				)}
			</div>
			<details className="df-chart-filter">
				<summary>
					<Filter size={15} aria-hidden="true" />
					{vi ? "Lọc biểu đồ" : "Filter chart"}
					{filter && (
						<span>
							·{" "}
							{
								columns.find((c) => c.columnId === filter.columnId)
									?.displayLabel
							}{" "}
							= {filter.equalsValue}
						</span>
					)}
				</summary>
				<form
					className="df-chart-controls"
					onSubmit={(event) => {
						event.preventDefault();
						if (filterCol && filterInput)
							setFilter({ columnId: filterCol, equalsValue: filterInput });
					}}
				>
					<label>
						{vi ? "Cột lọc" : "Filter column"}
						<select
							aria-label="View filter column"
							value={filterCol}
							onChange={(e) => setFilterCol(e.target.value)}
						>
							<option value="">{vi ? "Chọn cột" : "Choose column"}</option>
							<ColumnOptions columns={columns} />
						</select>
					</label>
					<label>
						{vi ? "Giá trị chính xác" : "Exact value"}
						<input
							aria-label="View filter value"
							value={filterInput}
							onChange={(e) => setFilterInput(e.target.value)}
						/>
					</label>
					<button
						className="df-control"
						type="submit"
						disabled={!filterCol || !filterInput}
					>
						{vi ? "Áp dụng" : "Apply"}
					</button>
					{filter && (
						<button
							className="df-control"
							type="button"
							onClick={() => {
								setFilter(undefined);
								setFilterInput("");
							}}
						>
							{vi ? "Bỏ lọc" : "Clear filter"}
						</button>
					)}
				</form>
			</details>
			{rowLimit !== undefined && verifiedRowCount > rowLimit && (
				<p className="df-chart-notice" role="note">
					{vi
						? `Biểu đồ và bộ lọc chỉ dùng ${formatCount(rowLimit)} dòng đầu theo thứ tự nguồn trong ${formatCount(verifiedRowCount)} dòng đã kiểm chứng.`
						: `The chart and its filter use the first ${formatCount(rowLimit)} of ${formatCount(verifiedRowCount)} verified rows in source order.`}
				</p>
			)}
			{!validBinding ? (
				<p className="df-chart-empty">
					{vi
						? "Các cột hiện có chưa đủ để vẽ biểu đồ này. Hãy chọn loại biểu đồ khác."
						: "This chart needs different columns. Choose another chart type."}
				</p>
			) : data === undefined ? (
				<p className="df-chart-empty" role="status">
					{vi ? "Đang tính biểu đồ…" : "Calculating chart…"}
				</p>
			) : !data ? (
				<p className="df-chart-empty" role="status">
					{vi
						? "Không đọc được kết quả biểu đồ."
						: "The chart data could not be read."}
				</p>
			) : (
				<ChartOutput
					key={key}
					locale={locale}
					data={data}
					xLabel={xCol?.displayLabel}
					yLabel={measure}
				/>
			)}
		</section>
	);
}

function ChartOutput({
	locale,
	data,
	xLabel,
	yLabel,
}: {
	locale: Locale;
	data: DashboardChartSeries;
	xLabel?: string;
	yLabel?: string;
}) {
	const vi = locale === "vi";
	const [showValues, setShowValues] = useState(false);
	const {
		family,
		barOrLine,
		donut,
		groupedStacked: groups,
		histogram,
		scatter,
	} = data;
	const ticks = { fill: "var(--text-secondary)", fontSize: 11 };
	const tooltip = {
		contentStyle: {
			background: "var(--bg-surface)",
			borderColor: "var(--border-strong)",
			color: "var(--text-primary)",
		},
	};
	const displayCount = (n: number) => n.toLocaleString(locale);
	const capped = (barOrLine?.length ?? 0) > 240;
	const points = capped ? barOrLine?.slice(0, 240) : barOrLine;
	const rows =
		points?.map((p) => [p.key, p.value, p.count]) ??
		donut?.map((p) => [p.key, p.value, p.percentage.toFixed(2)]) ??
		histogram?.map((p) => [p.start, p.end, p.count]) ??
		scatter?.points.map((p) => [p.rid, p.x, p.y]) ??
		groups?.points.flatMap((p) =>
			groups.seriesKeys.map((series) => [p.key, series, p.series[series] ?? 0]),
		) ??
		[];
	const fields = histogram
		? [vi ? "Cận dưới" : "Lower bound", vi ? "Cận trên" : "Upper bound", yLabel]
		: scatter
			? ["RID", xLabel, yLabel]
			: groups
				? [xLabel, vi ? "Nhóm" : "Series", yLabel]
				: [xLabel, yLabel, donut ? "%" : vi ? "Số quan sát" : "Observations"];

	return (
		<>
			<div className="df-chart-scope" aria-live="polite">
				<span>
					<strong>{displayCount(data.validObservations)}</strong> /{" "}
					{displayCount(data.totalRowsInView)}{" "}
					{vi ? "dòng hợp lệ" : "valid rows"}
				</span>
				<span>
					{displayCount(data.excludedObservations)}{" "}
					{vi ? "dòng bị loại" : "excluded"}
				</span>
				{data.unit && (
					<span>
						{vi ? "Đơn vị" : "Unit"} · {data.unit}
					</span>
				)}
				{scatter?.sampled && (
					<span>
						{displayCount(scatter.renderedCount)}{" "}
						{vi ? "điểm được vẽ" : "plotted points"}
					</span>
				)}
				{data.methodNote && <span>{data.methodNote.replaceAll("_", " ")}</span>}
			</div>
			{capped && (
				<p className="df-chart-notice">
					{vi
						? "Hiển thị 240 mốc đầu. Dùng bộ lọc để thu hẹp phạm vi."
						: "Showing the first 240 periods. Use the filter to narrow the scope."}
				</p>
			)}
			{rows.length === 0 ? (
				<p className="df-chart-empty">
					{data.groupedLimitExceeded
						? vi
							? `Biểu đồ vượt ${GROUPED_CHART_LIMITS.categories} danh mục hoặc ${GROUPED_CHART_LIMITS.series} nhóm. Hãy dùng bộ lọc.`
							: `This chart exceeds ${GROUPED_CHART_LIMITS.categories} categories or ${GROUPED_CHART_LIMITS.series} series. Apply a filter.`
						: vi
							? "Không có dữ liệu phù hợp với cách vẽ hiện tại."
							: "No observations fit this chart."}
				</p>
			) : (
				<>
					<div className="df-chart-axis-labels">
						<span>X · {xLabel}</span>
						<span>
							{family === "donut" ? "" : "Y · "}
							{yLabel}
						</span>
					</div>
					<div className="df-chart-plot">
						<ResponsiveContainer width="100%" height="100%" minWidth={0}>
							{family === "line_area" && points ? (
								<AreaChart data={points}>
									<CartesianGrid
										vertical={false}
										stroke="var(--border-subtle)"
									/>
									<XAxis dataKey="key" tick={ticks} minTickGap={20} />
									<YAxis tick={ticks} width={65} />
									<Tooltip {...tooltip} />
									<Area
										type="linear"
										dataKey="value"
										name={yLabel}
										stroke={palette[0]}
										fill={palette[0]}
										fillOpacity={0.22}
										dot={points.length === 1}
										isAnimationActive={false}
									/>
								</AreaChart>
							) : donut ? (
								<PieChart>
									<Pie
										data={donut}
										dataKey="value"
										nameKey="key"
										innerRadius="55%"
										outerRadius="77%"
										isAnimationActive={false}
									>
										{donut.map((item, index) => (
											<Cell
												key={item.key}
												fill={palette[index % palette.length]}
											/>
										))}
									</Pie>
									<Tooltip {...tooltip} />
									<Legend />
								</PieChart>
							) : scatter ? (
								<ScatterChart margin={{ right: 18 }}>
									<CartesianGrid stroke="var(--border-subtle)" />
									<XAxis
										type="number"
										dataKey="x"
										name={xLabel}
										domain={["dataMin", "dataMax"]}
										tick={ticks}
									/>
									<YAxis
										type="number"
										dataKey="y"
										name={yLabel}
										domain={["dataMin", "dataMax"]}
										tick={ticks}
										width={65}
									/>
									<Tooltip {...tooltip} />
									<Scatter
										data={scatter.points}
										fill={palette[0]}
										isAnimationActive={false}
									/>
								</ScatterChart>
							) : (
								<BarChart<
									BarOrLineDatum | GroupedStackedDatum | HistogramBinDatum
								>
									data={groups?.points ?? histogram ?? points}
									barCategoryGap={histogram ? 0 : "20%"}
									stackOffset="sign"
								>
									<CartesianGrid
										vertical={false}
										stroke="var(--border-subtle)"
									/>
									<XAxis
										dataKey={histogram ? "label" : "key"}
										tick={ticks}
										minTickGap={16}
									/>
									<YAxis tick={ticks} width={65} allowDecimals={!histogram} />
									<Tooltip {...tooltip} />
									{groups ? (
										groups.seriesKeys.map((series, index) => (
											<Bar
												key={series}
												name={series}
												dataKey={(entry: { series: Record<string, number> }) =>
													entry.series[series]
												}
												fill={palette[index % palette.length]}
												isAnimationActive={false}
											/>
										))
									) : (
										<Bar
											dataKey={histogram ? "count" : "value"}
											name={yLabel}
											fill={palette[0]}
											isAnimationActive={false}
										/>
									)}
									{groups && <Legend />}
								</BarChart>
							)}
						</ResponsiveContainer>
					</div>
					<details
						className="df-chart-filter"
						onToggle={(event) => setShowValues(event.currentTarget.open)}
					>
						<summary>
							<Table2 size={15} aria-hidden="true" />
							{vi ? "Số liệu biểu đồ" : "Chart values"} ·{" "}
							{displayCount(rows.length)}
						</summary>
						{showValues && (
							<div className="df-chart-table">
								<table>
									<thead>
										<tr>
											{[
												["x", fields[0]],
												["y", fields[1]],
												["detail", fields[2]],
											].map(([fieldId, field]) => (
												<th key={fieldId} scope="col">
													{field}
												</th>
											))}
										</tr>
									</thead>
									<tbody>
										{rows.map(([first, second, third]) => (
											<tr key={JSON.stringify([first, second, third])}>
												<td>{first}</td>
												<td>{second}</td>
												<td>{third}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}
					</details>
				</>
			)}
		</>
	);
}
