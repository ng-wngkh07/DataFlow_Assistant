import { useEffect, useMemo, useState } from "react";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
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
	COLUMNAR_CHART_ROW_LIMIT,
	type DashboardChartSeries,
} from "../../views/dashboard/series.ts";
import {
	queryDashboardSeries,
	type WorkspaceController,
} from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";

const CHART_PALETTES = {
	exorcist: ["#A855F7", "#2DD4BF", "#FBBF24", "#F472B6", "#38BDF8", "#A3E635"],
	daylight: ["#7C3AED", "#0D9488", "#D97706", "#DB2777", "#0284C7", "#65A30D"],
} as const;

export interface DashboardPanelProps {
	ws: WorkspaceController;
	runId: string;
	columns: readonly ColumnDescriptor[];
}

export function DashboardPanel({ ws, runId, columns }: DashboardPanelProps) {
	const palette = CHART_PALETTES[ws.theme];
	const axisTickColor = ws.theme === "exorcist" ? "#A39EC2" : "#5F577D";
	const gridStrokeColor = ws.theme === "exorcist" ? "#2B2547" : "#DFD8F0";

	const catColumns = useMemo(
		() =>
			columns.filter(
				(c) =>
					(c.inferredType === "text" ||
						c.inferredType === "date" ||
						c.inferredRole === "category") &&
					c.inferredRole !== "id" &&
					!/^(id|seq)$/i.test(c.displayLabel),
			),
		[columns],
	);
	const numericColumns = useMemo(
		() =>
			columns.filter(
				(c) => c.inferredType === "decimal" || c.inferredType === "integer",
			),
		[columns],
	);

	const [xColId, setXColId] = useState<string>(
		() =>
			catColumns.find((c) => /region|status/i.test(c.displayLabel))?.columnId ??
			catColumns[0]?.columnId ??
			columns[0]?.columnId ??
			"c1",
	);
	const [yColId, setYColId] = useState<string>(
		() => numericColumns[0]?.columnId ?? "",
	);
	const [agg, setAgg] = useState<"sum" | "mean" | "count">(
		numericColumns.length > 0 ? "sum" : "count",
	);
	const [genreAttr, setGenreAttr] = useState<
		"auto" | "equal_split" | "primary" | "none"
	>("auto");
	const [customBar, setCustomBar] = useState<DashboardChartSeries | null>(null);
	const [customLine, setCustomLine] = useState<DashboardChartSeries | null>(
		null,
	);
	const [customDonut, setCustomDonut] = useState<DashboardChartSeries | null>(
		null,
	);
	const [customHist, setCustomHist] = useState<DashboardChartSeries | null>(
		null,
	);
	const [customScatter, setCustomScatter] =
		useState<DashboardChartSeries | null>(null);

	useEffect(() => {
		const fallbackX = catColumns[0]?.columnId ?? columns[0]?.columnId ?? "c1";
		if (!columns.some((c) => c.columnId === xColId)) {
			setXColId(fallbackX);
		}
		if (yColId && !columns.some((c) => c.columnId === yColId)) {
			setYColId(numericColumns[0]?.columnId ?? "");
		}
	}, [columns, catColumns, numericColumns, xColId, yColId]);

	const refreshCustomCharts = async (
		nextX = xColId,
		nextY = yColId,
		nextAgg = agg,
		nextAttr = genreAttr,
	) => {
		const yId = nextAgg === "count" ? undefined : nextY || undefined;
		const col = columns.find((c) => c.columnId === nextX);
		const isMultiGenreCol =
			ws.plan.steps.some(
				(s) =>
					s.enabled &&
					s.op === "extract_code_pattern" &&
					s.targetColumnId === nextX &&
					s.strategy.kind === "json_dict_array" &&
					s.strategy.outputMode !== "primary",
			) || Boolean(col && /genre|the_loai/i.test(col.displayLabel));
		const resolvedAttr: "none" | "equal_split" | "primary" =
			nextAttr === "auto"
				? isMultiGenreCol
					? "equal_split"
					: "none"
				: nextAttr;
		const [b, l, d, h, s] = await Promise.all([
			queryDashboardSeries(ws.client, {
				runId,
				family: "bar",
				xColumnId: nextX,
				yColumnId: yId,
				aggregation: nextAgg,
				genreAttribution: resolvedAttr,
			}),
			queryDashboardSeries(ws.client, {
				runId,
				family: "line_area",
				xColumnId: nextX,
				yColumnId: yId,
				aggregation: nextAgg,
			}),
			queryDashboardSeries(ws.client, {
				runId,
				family: "donut",
				xColumnId: nextX,
				yColumnId: yId,
				aggregation: nextAgg,
				genreAttribution: resolvedAttr,
			}),
			yId
				? queryDashboardSeries(ws.client, {
						runId,
						family: "histogram",
						xColumnId: yId,
					})
				: Promise.resolve(null),
			numericColumns.length >= 2 && numericColumns[0] && numericColumns[1]
				? queryDashboardSeries(ws.client, {
						runId,
						family: "scatter",
						xColumnId: numericColumns[0].columnId,
						yColumnId: numericColumns[1].columnId,
					})
				: Promise.resolve(null),
		]);
		setCustomBar(b);
		setCustomLine(l);
		setCustomDonut(d);
		setCustomHist(h);
		setCustomScatter(s);
	};

	const barSeries = customBar ?? ws.activeChartSeries.bar;
	const lineSeries = customLine ?? ws.activeChartSeries.line;
	const donutSeries = customDonut ?? ws.activeChartSeries.donut;
	const histSeries = customHist ?? ws.activeChartSeries.histogram;
	const scatterSeries = customScatter ?? ws.activeChartSeries.scatter;

	const tooltipStyle = {
		backgroundColor: "var(--color-surface)",
		borderColor: "var(--color-border-hover)",
		borderRadius: 10,
		color: "var(--color-text)",
		fontSize: 12,
	};

	return (
		<section
			className="flex flex-col gap-4"
			data-testid="results-dashboard-panel"
		>
			{/* Chart Dimension Controls */}
			<div className="kn-card p-3.5 flex items-center justify-between gap-3 flex-wrap">
				<div className="flex items-center gap-2 flex-wrap">
					<label className="flex items-center gap-1.5 text-[12px] font-semibold">
						<span style={{ color: "var(--color-text-secondary)" }}>
							{tr(ws.locale, "Nhóm / Trục X:", "Group / X:")}
						</span>
						<select
							value={xColId}
							data-testid="chart-x-select"
							onChange={(e) => {
								const nextX = e.target.value;
								setXColId(nextX);
								void refreshCustomCharts(nextX, yColId, agg);
							}}
							className="px-2.5 py-1 rounded-lg border text-[12px]"
							style={{ background: "var(--color-surface)" }}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel} ({c.inferredType})
								</option>
							))}
						</select>
					</label>

					<label className="flex items-center gap-1.5 text-[12px] font-semibold">
						<span style={{ color: "var(--color-text-secondary)" }}>
							{tr(ws.locale, "Giá trị Y:", "Value Y:")}
						</span>
						<select
							value={yColId}
							data-testid="chart-y-select"
							onChange={(e) => {
								const nextY = e.target.value;
								setYColId(nextY);
								void refreshCustomCharts(xColId, nextY, agg);
							}}
							className="px-2.5 py-1 rounded-lg border text-[12px]"
							style={{ background: "var(--color-surface)" }}
						>
							<option value="">{tr(ws.locale, "Đếm dòng", "Row count")}</option>
							{numericColumns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>

					<label className="flex items-center gap-1.5 text-[12px] font-semibold">
						<span style={{ color: "var(--color-text-secondary)" }}>
							{tr(ws.locale, "Tổng hợp:", "Aggregate:")}
						</span>
						<select
							value={agg}
							data-testid="chart-agg-select"
							onChange={(e) => {
								const nextAgg = e.target.value as "sum" | "mean" | "count";
								setAgg(nextAgg);
								void refreshCustomCharts(xColId, yColId, nextAgg, genreAttr);
							}}
							className="px-2.5 py-1 rounded-lg border text-[12px]"
							style={{ background: "var(--color-surface)" }}
						>
							<option value="sum">SUM</option>
							<option value="mean">AVG</option>
							<option value="count">COUNT</option>
						</select>
					</label>

					<label className="flex items-center gap-1.5 text-[12px] font-semibold">
						<span style={{ color: "var(--color-text-secondary)" }}>
							{tr(ws.locale, "Phân bổ thể loại:", "Genre Attribution:")}
						</span>
						<select
							value={genreAttr}
							data-testid="chart-genre-attr-select"
							onChange={(e) => {
								const nextAttr = e.target.value as
									| "auto"
									| "equal_split"
									| "primary"
									| "none";
								setGenreAttr(nextAttr);
								void refreshCustomCharts(xColId, yColId, agg, nextAttr);
							}}
							className="px-2.5 py-1 rounded-lg border text-[12px]"
							style={{ background: "var(--color-surface)" }}
						>
							<option value="auto">Auto</option>
							<option value="equal_split">
								{tr(ws.locale, "Chia đều (equal_split)", "Equal split")}
							</option>
							<option value="primary">
								{tr(ws.locale, "Thể loại chính (primary)", "Primary genre")}
							</option>
							<option value="none">
								{tr(ws.locale, "Thô (none)", "None")}
							</option>
						</select>
					</label>
				</div>

				<div className="flex items-center gap-1.5 flex-wrap">
					{palette.map((swatch, idx) => (
						<span
							key={swatch}
							className="inline-block w-3 h-3 rounded-full border"
							style={{ backgroundColor: swatch }}
							title={`Series ${idx + 1}: ${swatch}`}
						/>
					))}
					<span
						className="text-[11px] font-mono-code ml-1"
						style={{ color: "var(--color-text-secondary)" }}
					>
						Cap {COLUMNAR_CHART_ROW_LIMIT.toLocaleString()}
					</span>
				</div>
			</div>

			{/* 4-Chart Arcane Grid */}
			<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
				{/* 1. Bar Breakdown */}
				<div
					className="kn-card p-4 flex flex-col gap-2"
					data-testid="chart-card-bar"
				>
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-[13px] font-bold m-0">
							{tr(
								ws.locale,
								"Phân bổ theo danh mục (Bar)",
								"Category Breakdown (Bar)",
							)}
						</h3>
						{barSeries ? (
							<div className="flex items-center gap-1.5">
								{barSeries.genreAttribution &&
								barSeries.genreAttribution !== "none" ? (
									<span className="kn-pill kn-pill-mint font-mono-code">
										{barSeries.genreAttribution}
									</span>
								) : null}
								<span className="kn-pill font-mono-code">
									n={barSeries.validObservations.toLocaleString()}
								</span>
							</div>
						) : null}
					</div>
					<div className="h-[220px] w-full">
						{barSeries?.barOrLine && barSeries.barOrLine.length > 0 ? (
							<ResponsiveContainer width="100%" height={220}>
								<BarChart data={barSeries.barOrLine}>
									<CartesianGrid
										stroke={gridStrokeColor}
										strokeDasharray="3 3"
									/>
									<XAxis
										dataKey="key"
										tick={{ fill: axisTickColor, fontSize: 11 }}
									/>
									<YAxis tick={{ fill: axisTickColor, fontSize: 11 }} />
									<Tooltip contentStyle={tooltipStyle} />
									<Bar
										dataKey="value"
										radius={[6, 6, 0, 0]}
										isAnimationActive={false}
									>
										{barSeries.barOrLine.map((entry, idx) => (
											<Cell
												key={entry.key}
												fill={palette[idx % palette.length]}
											/>
										))}
									</Bar>
								</BarChart>
							</ResponsiveContainer>
						) : (
							<div
								className="h-full flex items-center justify-center text-[12px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Chưa đủ dữ liệu hợp lệ cho biểu đồ cột.",
									"No valid data for bar chart.",
								)}
							</div>
						)}
					</div>
				</div>

				{/* 2. Trend Area Chart */}
				<div
					className="kn-card p-4 flex flex-col gap-2"
					data-testid="chart-card-area"
				>
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-[13px] font-bold m-0">
							{tr(ws.locale, "Xu hướng giá trị (Area)", "Value Trend (Area)")}
						</h3>
						{lineSeries ? (
							<span className="kn-pill font-mono-code">
								n={lineSeries.validObservations.toLocaleString()}
							</span>
						) : null}
					</div>
					<div className="h-[220px] w-full">
						{lineSeries?.barOrLine && lineSeries.barOrLine.length > 0 ? (
							<ResponsiveContainer width="100%" height={220}>
								<AreaChart data={lineSeries.barOrLine}>
									<defs>
										<linearGradient
											id="knArcaneAreaGrad"
											x1="0"
											y1="0"
											x2="0"
											y2="1"
										>
											<stop
												offset="5%"
												stopColor={palette[1]}
												stopOpacity={0.52}
											/>
											<stop
												offset="95%"
												stopColor={palette[0]}
												stopOpacity={0.04}
											/>
										</linearGradient>
									</defs>
									<CartesianGrid
										stroke={gridStrokeColor}
										strokeDasharray="3 3"
									/>
									<XAxis
										dataKey="key"
										tick={{ fill: axisTickColor, fontSize: 11 }}
									/>
									<YAxis tick={{ fill: axisTickColor, fontSize: 11 }} />
									<Tooltip contentStyle={tooltipStyle} />
									<Area
										type="monotone"
										dataKey="value"
										stroke={palette[1]}
										strokeWidth={2.4}
										fill="url(#knArcaneAreaGrad)"
										isAnimationActive={false}
									/>
								</AreaChart>
							</ResponsiveContainer>
						) : (
							<div
								className="h-full flex items-center justify-center text-[12px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Chưa đủ điểm dữ liệu xu hướng.",
									"No trend series available.",
								)}
							</div>
						)}
					</div>
				</div>

				{/* 3. Donut Composition */}
				<div
					className="kn-card p-4 flex flex-col gap-2"
					data-testid="chart-card-donut"
				>
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-[13px] font-bold m-0">
							{tr(
								ws.locale,
								"Tỷ trọng phân nhóm (Donut)",
								"Share Composition (Donut)",
							)}
						</h3>
						{donutSeries ? (
							<span className="kn-pill font-mono-code">
								{donutSeries.donut?.length ?? 0} slices
							</span>
						) : null}
					</div>
					<div className="h-[220px] w-full flex flex-col">
						{donutSeries?.donut && donutSeries.donut.length > 0 ? (
							<>
								<div className="flex-1 min-h-0">
									<ResponsiveContainer width="100%" height="100%">
										<PieChart>
											<Tooltip contentStyle={tooltipStyle} />
											<Pie
												data={donutSeries.donut}
												dataKey="value"
												nameKey="key"
												cx="50%"
												cy="50%"
												innerRadius={48}
												outerRadius={78}
												paddingAngle={3}
												isAnimationActive={false}
											>
												{donutSeries.donut.map((entry, idx) => (
													<Cell
														key={entry.key}
														fill={palette[idx % palette.length]}
													/>
												))}
											</Pie>
										</PieChart>
									</ResponsiveContainer>
								</div>
								<div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] pt-1">
									{(() => {
										const sum = donutSeries.donut.reduce(
											(acc, s) => acc + Math.max(0, s.value),
											0,
										);
										return donutSeries.donut.map((entry, idx) => (
											<span
												key={entry.key}
												className="inline-flex items-center gap-1.5 font-semibold"
											>
												<span
													className="w-2.5 h-2.5 rounded-full inline-block"
													style={{
														background: palette[idx % palette.length],
													}}
												/>
												<span>{entry.key}</span>
												<span
													className="font-mono-code"
													style={{ color: "var(--color-text-secondary)" }}
												>
													{sum > 0
														? `${Math.round((entry.value / sum) * 100)}%`
														: "0%"}
												</span>
											</span>
										));
									})()}
								</div>
							</>
						) : (
							<div
								className="h-full flex items-center justify-center text-[12px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Không có phân nhóm hợp lệ.",
									"No donut slices available.",
								)}
							</div>
						)}
					</div>
				</div>

				{/* 4. Histogram OR Scatter */}
				<div
					className="kn-card p-4 flex flex-col gap-2"
					data-testid="chart-card-distribution"
				>
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-[13px] font-bold m-0">
							{histSeries?.histogram?.length
								? tr(
										ws.locale,
										"Phân phối tần suất (Histogram)",
										"Value Distribution (Histogram)",
									)
								: tr(
										ws.locale,
										"Tương quan phân tán (Scatter)",
										"Numeric Scatter",
									)}
						</h3>
						<span className="kn-pill font-mono-code">
							{histSeries
								? `n=${histSeries.validObservations.toLocaleString()}`
								: scatterSeries
									? `n=${scatterSeries.validObservations.toLocaleString()}`
									: "—"}
						</span>
					</div>
					<div className="h-[220px] w-full">
						{histSeries?.histogram && histSeries.histogram.length > 0 ? (
							<ResponsiveContainer width="100%" height={220}>
								<BarChart data={histSeries.histogram}>
									<CartesianGrid
										stroke={gridStrokeColor}
										strokeDasharray="3 3"
									/>
									<XAxis
										dataKey="label"
										tick={{ fill: axisTickColor, fontSize: 10.5 }}
									/>
									<YAxis tick={{ fill: axisTickColor, fontSize: 11 }} />
									<Tooltip contentStyle={tooltipStyle} />
									<Bar
										dataKey="count"
										fill={palette[3]}
										radius={[6, 6, 0, 0]}
										isAnimationActive={false}
									/>
								</BarChart>
							</ResponsiveContainer>
						) : scatterSeries?.scatter?.points &&
							scatterSeries.scatter.points.length > 0 ? (
							<ResponsiveContainer width="100%" height={220}>
								<ScatterChart>
									<CartesianGrid
										stroke={gridStrokeColor}
										strokeDasharray="3 3"
									/>
									<XAxis
										dataKey="x"
										type="number"
										tick={{ fill: axisTickColor, fontSize: 11 }}
									/>
									<YAxis
										dataKey="y"
										type="number"
										tick={{ fill: axisTickColor, fontSize: 11 }}
									/>
									<Tooltip contentStyle={tooltipStyle} />
									<Scatter
										data={scatterSeries.scatter.points}
										fill={palette[4]}
										isAnimationActive={false}
									/>
								</ScatterChart>
							</ResponsiveContainer>
						) : (
							<div
								className="h-full flex items-center justify-center text-[12px]"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"Cần ít nhất 1 cột số để dựng phân phối.",
									"Select a numeric column to inspect distribution.",
								)}
							</div>
						)}
					</div>
				</div>
			</div>
		</section>
	);
}
