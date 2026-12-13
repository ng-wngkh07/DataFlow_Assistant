import { BarChart3, Sparkles } from "lucide-react";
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
import type { VerifiedRunManifest } from "../../domain/index.ts";
import type { DashboardChartSeries } from "../../views/dashboard/series.ts";
import type { ExportDashboardChartView } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";

const PALETTE = [
	"#2563EB",
	"#0D9488",
	"#D97706",
	"#7C3AED",
	"#DB2777",
	"#059669",
	"#DC2626",
	"#64748B",
];

function ExportChartBody({
	series,
	axisColor,
	gridColor,
}: {
	series: DashboardChartSeries | null;
	axisColor: string;
	gridColor: string;
}) {
	if (!series || series.validObservations === 0) {
		return (
			<div
				className="h-[190px] flex items-center justify-center text-[12px]"
				style={{ color: "var(--color-text-secondary)" }}
			>
				No valid observations
			</div>
		);
	}

	if (series.family === "bar" && series.barOrLine) {
		return (
			<ResponsiveContainer width="100%" height={200}>
				<BarChart data={series.barOrLine}>
					<CartesianGrid stroke={gridColor} strokeDasharray="3 3" />
					<XAxis
						dataKey="key"
						tick={{ fill: axisColor, fontSize: 10 }}
						interval={0}
						angle={-15}
						height={44}
					/>
					<YAxis tick={{ fill: axisColor, fontSize: 10 }} />
					<Tooltip />
					<Bar
						dataKey="value"
						fill="#2563EB"
						radius={[4, 4, 0, 0]}
						isAnimationActive={false}
					/>
				</BarChart>
			</ResponsiveContainer>
		);
	}

	if (series.family === "line_area" && series.barOrLine) {
		return (
			<ResponsiveContainer width="100%" height={200}>
				<AreaChart data={series.barOrLine}>
					<CartesianGrid stroke={gridColor} strokeDasharray="3 3" />
					<XAxis dataKey="key" tick={{ fill: axisColor, fontSize: 10 }} />
					<YAxis tick={{ fill: axisColor, fontSize: 10 }} />
					<Tooltip />
					<Area
						type="monotone"
						dataKey="value"
						stroke="#0D9488"
						fill="#0D948833"
						isAnimationActive={false}
					/>
				</AreaChart>
			</ResponsiveContainer>
		);
	}

	if (series.family === "donut" && series.donut) {
		return (
			<ResponsiveContainer width="100%" height={200}>
				<PieChart>
					<Pie
						data={series.donut}
						dataKey="value"
						nameKey="key"
						innerRadius={42}
						outerRadius={72}
						paddingAngle={2}
						isAnimationActive={false}
					>
						{series.donut.map((entry, idx) => (
							<Cell
								key={entry.key}
								fill={PALETTE[idx % PALETTE.length] ?? "#2563EB"}
							/>
						))}
					</Pie>
					<Tooltip />
				</PieChart>
			</ResponsiveContainer>
		);
	}

	if (series.family === "histogram" && series.histogram) {
		return (
			<ResponsiveContainer width="100%" height={200}>
				<BarChart data={series.histogram}>
					<CartesianGrid stroke={gridColor} strokeDasharray="3 3" />
					<XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} />
					<YAxis tick={{ fill: axisColor, fontSize: 10 }} />
					<Tooltip />
					<Bar
						dataKey="count"
						fill="#0D9488"
						radius={[4, 4, 0, 0]}
						isAnimationActive={false}
					/>
				</BarChart>
			</ResponsiveContainer>
		);
	}

	if (series.family === "scatter" && series.scatter) {
		return (
			<ResponsiveContainer width="100%" height={200}>
				<ScatterChart>
					<CartesianGrid stroke={gridColor} strokeDasharray="3 3" />
					<XAxis
						type="number"
						dataKey="x"
						tick={{ fill: axisColor, fontSize: 10 }}
					/>
					<YAxis
						type="number"
						dataKey="y"
						tick={{ fill: axisColor, fontSize: 10 }}
					/>
					<Tooltip />
					<Scatter
						data={series.scatter.points}
						fill="#7C3AED"
						isAnimationActive={false}
					/>
				</ScatterChart>
			</ResponsiveContainer>
		);
	}

	if (series.family === "grouped_stacked" && series.groupedStacked) {
		const flat = series.groupedStacked.points.map((p) => ({
			key: p.key,
			...p.series,
		}));
		return (
			<ResponsiveContainer width="100%" height={200}>
				<BarChart data={flat}>
					<CartesianGrid stroke={gridColor} strokeDasharray="3 3" />
					<XAxis dataKey="key" tick={{ fill: axisColor, fontSize: 10 }} />
					<YAxis tick={{ fill: axisColor, fontSize: 10 }} />
					<Tooltip />
					{series.groupedStacked.seriesKeys.map((sk, idx) => (
						<Bar
							key={sk}
							dataKey={sk}
							stackId="a"
							fill={PALETTE[idx % PALETTE.length] ?? "#2563EB"}
							isAnimationActive={false}
						/>
					))}
				</BarChart>
			</ResponsiveContainer>
		);
	}

	return null;
}

export function ExportDashboardPanel({
	ws,
	manifest,
}: {
	ws: WorkspaceController;
	manifest: VerifiedRunManifest;
}) {
	const dash =
		ws.exportDashboard &&
		ws.exportDashboard.runId === manifest.runId &&
		ws.exportDashboard.planDigest === manifest.planDigest
			? ws.exportDashboard
			: null;

	const axisColor = ws.theme === "exorcist" ? "#94A3B8" : "#64748B";
	const gridColor = ws.theme === "exorcist" ? "#334155" : "#E2E8F0";

	return (
		<section
			className="kn-card p-4 flex flex-col gap-3"
			data-testid="export-ai-dashboard-section"
		>
			<div className="flex items-center justify-between gap-3 flex-wrap">
				<div className="flex flex-col gap-1">
					<div className="flex items-center gap-2 flex-wrap">
						<BarChart3 size={17} style={{ color: "var(--color-accent-ink)" }} />
						<h2 className="text-[14.5px] font-bold m-0">
							{tr(
								ws.locale,
								"Biểu đồ đính kèm báo cáo (Cục bộ / AI)",
								"Report Charts (Local / Consented AI)",
							)}
						</h2>
						<span className="kn-pill kn-pill-mint font-mono-code">
							{manifest.runId}
						</span>
						{dash ? (
							<span className="kn-pill kn-pill-accent font-mono-code">
								{dash.status} · {dash.origin}
							</span>
						) : null}
					</div>
					<p
						className="text-[12px] m-0"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{tr(
							ws.locale,
							"Số liệu biểu đồ được tính tại máy trên dữ liệu đã kiểm chứng và tự động nhúng vào tệp báo cáo .HTML ngoại tuyến.",
							"All chart series are computed locally on verified rows and embedded into offline .HTML exports.",
						)}
					</p>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<button
						type="button"
						className="kn-btn kn-btn-mint"
						data-testid="export-ask-ai-dashboard-btn"
						disabled={dash?.status === "pending"}
						onClick={() => void ws.openDashboardAiConsent()}
					>
						<Sparkles size={14} />
						{dash?.status === "pending"
							? tr(ws.locale, "Đang hỏi AI...", "Asking AI...")
							: tr(ws.locale, "Gợi ý biểu đồ AI", "Ask AI for Charts")}
					</button>
					<button
						type="button"
						className="kn-btn"
						data-testid="export-offline-dashboard-btn"
						disabled={dash?.status === "pending"}
						onClick={() => void ws.applyLocalFallbackExportDashboard()}
					>
						<BarChart3 size={14} />
						{tr(ws.locale, "Tạo biểu đồ tại máy", "Build Local Charts")}
					</button>
				</div>
			</div>

			{dash ? (
				<div
					className="kn-card-muted text-[12px] p-2.5 flex items-center justify-between gap-2 flex-wrap"
					data-testid="export-dashboard-status-banner"
					data-dashboard-status={dash.status}
				>
					<span>{ws.locale === "vi" ? dash.noteVi : dash.noteEn}</span>
					{dash.errorCode ? (
						<span className="kn-pill kn-pill-warn font-mono-code">
							{dash.errorCode}
						</span>
					) : null}
				</div>
			) : null}

			{dash && dash.status === "empty" ? (
				<div
					className="kn-card-muted p-3 text-[12px]"
					data-testid="export-dashboard-empty"
				>
					{tr(
						ws.locale,
						"AI không trả về biểu đồ nào. Hãy bấm 'Tạo biểu đồ tại máy' để dựng bộ biểu đồ chuẩn.",
						"AI returned 0 charts. Click 'Build Local Charts' to render deterministic local charts.",
					)}
				</div>
			) : null}

			{dash && dash.charts.length > 0 ? (
				<div
					className="grid grid-cols-1 lg:grid-cols-2 gap-3.5"
					data-testid="export-dashboard-charts-grid"
				>
					{dash.charts.map((item: ExportDashboardChartView) => (
						<div
							key={item.spec.id}
							className="kn-card-muted p-3.5 flex flex-col gap-2"
							data-testid={`export-chart-${item.spec.id}`}
						>
							<div className="flex items-center justify-between gap-2 flex-wrap">
								<h3 className="text-[13px] font-bold m-0">
									{ws.locale === "vi" ? item.spec.titleVi : item.spec.titleEn}
								</h3>
								<div className="flex items-center gap-1.5 flex-wrap">
									<span className="kn-pill font-mono-code">
										{item.spec.family}
									</span>
									{item.spec.genreAttribution !== "none" ? (
										<span className="kn-pill kn-pill-mint font-mono-code">
											{item.spec.genreAttribution}
										</span>
									) : null}
									{item.series ? (
										<span className="kn-pill font-mono-code">
											n={item.series.validObservations.toLocaleString()}
										</span>
									) : null}
								</div>
							</div>
							<ExportChartBody
								series={item.series}
								axisColor={axisColor}
								gridColor={gridColor}
							/>
						</div>
					))}
				</div>
			) : null}
		</section>
	);
}
