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
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";

const PALETTE = [
	"#2563eb",
	"#0d9488",
	"#d97706",
	"#7c3aed",
	"#db2777",
	"#059669",
	"#dc2626",
	"#64748b",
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
					<Bar dataKey="value" fill="#2563eb" radius={[4, 4, 0, 0]} />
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
						stroke="#0d9488"
						fill="#0d948833"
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
					>
						{series.donut.map((entry, idx) => (
							<Cell
								key={entry.key}
								fill={PALETTE[idx % PALETTE.length] ?? "#2563eb"}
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
					<Bar dataKey="count" fill="#0d9488" radius={[4, 4, 0, 0]} />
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
					<Scatter data={series.scatter.points} fill="#7c3aed" />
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
							fill={PALETTE[idx % PALETTE.length] ?? "#2563eb"}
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

	const axisColor = ws.theme === "exorcist" ? "#A39EC2" : "#5F577D";
	const gridColor = ws.theme === "exorcist" ? "#2B2547" : "#DFD8F0";

	return (
		<section
			className="kn-card p-4 flex flex-col gap-3"
			data-testid="export-ai-dashboard-section"
		>
			<div className="flex items-center justify-between gap-3 flex-wrap">
				<div className="flex flex-col gap-1">
					<div className="flex items-center gap-2 flex-wrap">
						<ArcaneIcon name="sparkles" size={16} />
						<h2 className="text-[14.5px] font-extrabold m-0">
							{tr(
								ws.locale,
								"Dashboard Kiểm Chứng Sau Chạy (Consented AI + Cục Bộ)",
								"Verified Run Dashboard (Consented AI + Local Compute)",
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
							"Chỉ gửi bí danh p1..p40 & band thống kê nếu bạn duyệt; toàn bộ số liệu biểu đồ được tính tại Worker trên dữ liệu đã kiểm chứng và nhúng offline vào .HTML.",
							"Only p1..p40 aliases & metadata bands are sent when approved; all series are computed locally in Worker on verified rows and embedded into offline .HTML exports.",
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
						<ArcaneIcon name="sparkles" size={14} />
						{dash?.status === "pending"
							? tr(ws.locale, "Đang hỏi AI...", "Contacting AI...")
							: tr(ws.locale, "Hỏi AI Gợi Ý Dashboard", "Ask AI For Dashboard")}
					</button>
					<button
						type="button"
						className="kn-btn"
						data-testid="export-offline-dashboard-btn"
						disabled={dash?.status === "pending"}
						onClick={() => void ws.applyLocalFallbackExportDashboard()}
					>
						{tr(ws.locale, "Tính Cục Bộ (Offline)", "Compute Offline Fallback")}
					</button>
				</div>
			</div>

			{dash ? (
				<div
					className="text-[12px] p-2.5 rounded-xl border flex items-center justify-between gap-2 flex-wrap"
					style={{ background: "var(--color-surface)" }}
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
					className="p-3 rounded-xl border text-[12px]"
					style={{ background: "var(--color-surface)" }}
					data-testid="export-dashboard-empty"
				>
					{tr(
						ws.locale,
						"AI Gateway không trả về biểu đồ nào. Bạn có thể bấm 'Tính Cục Bộ (Offline)' để xem biểu đồ mặc định.",
						"AI Gateway returned 0 charts. Click 'Compute Offline Fallback' to render deterministic local charts.",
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
							className="p-3.5 rounded-xl border flex flex-col gap-2"
							style={{ background: "var(--color-surface)" }}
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
