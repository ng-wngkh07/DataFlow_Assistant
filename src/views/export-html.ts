import {
	type CanonicalRow,
	canonicalCellDisplay,
	evaluateQualityGate,
	type VerifiedRunManifest,
} from "../domain/index.ts";
import type { DashboardChartSeries } from "./dashboard/series.ts";

export interface HtmlDashboardChartInput {
	title: string;
	reasonCode?: string;
	origin?: "primary" | "fallback" | "local_fallback" | "manual";
	series: DashboardChartSeries;
}

export interface HtmlExportArtifact {
	format: "html";
	html: string;
	bytes: Uint8Array;
	renderTimeMs: number;
}

const CHART_PALETTE = [
	"#2563eb",
	"#0d9488",
	"#d97706",
	"#7c3aed",
	"#db2777",
	"#059669",
	"#dc2626",
	"#4b5563",
];

function escapeHtmlText(input: string): string {
	return input
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function escapeJsonForScriptTag(obj: unknown): string {
	return JSON.stringify(obj)
		.replace(/</g, "\\u003c")
		.replace(/>/g, "\\u003e")
		.replace(/&/g, "\\u0026")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

function fmtNum(v: number): string {
	if (!Number.isFinite(v)) return "0";
	return Number.isInteger(v)
		? v.toLocaleString("en-US")
		: v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function renderOfflineChartCard(chart: HtmlDashboardChartInput): string {
	const s = chart.series;
	const attrBadge =
		s.genreAttribution && s.genreAttribution !== "none"
			? `<span class="badge">${escapeHtmlText(s.genreAttribution === "equal_split" ? "equal_split (0 duplicate revenue)" : "primary genre")}</span>`
			: "";
	const originBadge = chart.origin
		? `<span class="badge">${escapeHtmlText(chart.origin)}</span>`
		: "";
	const reasonLine = chart.reasonCode
		? `<div class="note">Rule: ${escapeHtmlText(chart.reasonCode)} · Valid rows: ${s.validObservations.toLocaleString("en-US")}</div>`
		: `<div class="note">Valid rows: ${s.validObservations.toLocaleString("en-US")}</div>`;

	let visualHtml = `<p class="note">No valid observations for this chart.</p>`;
	let tableHtml = "";

	if (s.family === "bar" && s.barOrLine && s.barOrLine.length > 0) {
		const maxVal = Math.max(1, ...s.barOrLine.map((d) => Math.max(0, d.value)));
		const rowHeight = 26;
		const svgHeight = Math.max(80, s.barOrLine.length * rowHeight + 24);
		const labelWidth = 170;
		const barAreaWidth = 340;
		const bars = s.barOrLine
			.map((d, idx) => {
				const y = 12 + idx * rowHeight;
				const w = Math.max(2, (Math.max(0, d.value) / maxVal) * barAreaWidth);
				const color = d.isOther
					? "#64748b"
					: (CHART_PALETTE[idx % CHART_PALETTE.length] ?? "#2563eb");
				const label = d.key.length > 22 ? `${d.key.slice(0, 21)}…` : d.key;
				return `<g><text x="${labelWidth - 8}" y="${y + 14}" text-anchor="end" font-size="11" fill="#1e293b">${escapeHtmlText(label)}</text><rect x="${labelWidth}" y="${y + 2}" width="${w.toFixed(1)}" height="16" rx="3" fill="${color}" /><text x="${(labelWidth + w + 6).toFixed(1)}" y="${y + 14}" font-size="11" fill="#334155">${escapeHtmlText(fmtNum(d.value))} (${d.count})</text></g>`;
			})
			.join("");
		visualHtml = `<svg viewBox="0 0 640 ${svgHeight}" width="100%" role="img" aria-label="${escapeHtmlText(chart.title)}">${bars}</svg>`;
		tableHtml = `<table><thead><tr><th>Category</th><th>Value</th><th>Films / Rows</th></tr></thead><tbody>${s.barOrLine
			.map(
				(d) =>
					`<tr><td>${escapeHtmlText(d.key)}</td><td>${escapeHtmlText(fmtNum(d.value))}</td><td>${d.count}</td></tr>`,
			)
			.join("")}</tbody></table>`;
	} else if (
		s.family === "line_area" &&
		s.barOrLine &&
		s.barOrLine.length > 0
	) {
		const pts = s.barOrLine;
		const vals = pts.map((d) => d.value);
		const minV = Math.min(...vals, 0);
		const maxV = Math.max(...vals, minV + 1);
		const span = Math.max(1e-9, maxV - minV);
		const plotW = 540;
		const plotH = 140;
		const x0 = 56;
		const y0 = 16;
		const coords = pts.map((d, idx) => {
			const x =
				pts.length === 1
					? x0 + plotW / 2
					: x0 + (idx / (pts.length - 1)) * plotW;
			const y = y0 + plotH - ((d.value - minV) / span) * plotH;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		});
		const dots = pts
			.map((d, idx) => {
				const x =
					pts.length === 1
						? x0 + plotW / 2
						: x0 + (idx / (pts.length - 1)) * plotW;
				const y = y0 + plotH - ((d.value - minV) / span) * plotH;
				return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#2563eb"><title>${escapeHtmlText(`${d.key}: ${fmtNum(d.value)}`)}</title></circle>`;
			})
			.join("");
		visualHtml = `<svg viewBox="0 0 640 200" width="100%" role="img" aria-label="${escapeHtmlText(chart.title)}"><line x1="${x0}" y1="${y0 + plotH}" x2="${x0 + plotW}" y2="${y0 + plotH}" stroke="#cbd5e1" /><line x1="${x0}" y1="${y0}" x2="${x0}" y2="${y0 + plotH}" stroke="#cbd5e1" /><polyline fill="none" stroke="#2563eb" stroke-width="2" points="${coords.join(" ")}" />${dots}<text x="${x0}" y="${y0 + plotH + 18}" font-size="10" fill="#475569">${escapeHtmlText(pts[0]?.key ?? "")}</text><text x="${x0 + plotW}" y="${y0 + plotH + 18}" text-anchor="end" font-size="10" fill="#475569">${escapeHtmlText(pts.at(-1)?.key ?? "")}</text></svg>`;
		tableHtml = `<table><thead><tr><th>Bucket</th><th>Value</th><th>Count</th></tr></thead><tbody>${pts
			.slice(0, 12)
			.map(
				(d) =>
					`<tr><td>${escapeHtmlText(d.key)}</td><td>${escapeHtmlText(fmtNum(d.value))}</td><td>${d.count}</td></tr>`,
			)
			.join("")}</tbody></table>`;
	} else if (s.family === "donut" && s.donut && s.donut.length > 0) {
		const cx = 100;
		const cy = 100;
		const r = 74;
		let startAngle = -Math.PI / 2;
		const paths = s.donut
			.map((slice, idx) => {
				const frac = Math.max(0, Math.min(1, slice.percentage / 100));
				const sweep = frac * Math.PI * 2;
				const color = slice.isOther
					? "#64748b"
					: (CHART_PALETTE[idx % CHART_PALETTE.length] ?? "#2563eb");
				if (frac >= 0.9999) {
					startAngle += sweep;
					return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />`;
				}
				const endAngle = startAngle + sweep;
				const x1 = cx + r * Math.cos(startAngle);
				const y1 = cy + r * Math.sin(startAngle);
				const x2 = cx + r * Math.cos(endAngle);
				const y2 = cy + r * Math.sin(endAngle);
				const largeArc = sweep > Math.PI ? 1 : 0;
				const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
				startAngle = endAngle;
				return `<path d="${d}" fill="${color}" stroke="#ffffff" stroke-width="1.5" />`;
			})
			.join("");
		const legend = s.donut
			.map(
				(slice, idx) =>
					`<li><span class="swatch" style="background:${slice.isOther ? "#64748b" : (CHART_PALETTE[idx % CHART_PALETTE.length] ?? "#2563eb")}"></span>${escapeHtmlText(slice.key)}: ${slice.percentage.toFixed(1)}% (${escapeHtmlText(fmtNum(slice.value))}, n=${slice.count})</li>`,
			)
			.join("");
		visualHtml = `<div class="donut-wrap"><svg viewBox="0 0 200 200" width="180" height="180" role="img" aria-label="${escapeHtmlText(chart.title)}">${paths}<circle cx="${cx}" cy="${cy}" r="36" fill="#ffffff" /></svg><ul class="legend">${legend}</ul></div>`;
	} else if (
		s.family === "grouped_stacked" &&
		s.groupedStacked &&
		s.groupedStacked.points.length > 0
	) {
		const pts = s.groupedStacked.points.slice(0, 12);
		const seriesKeys = s.groupedStacked.seriesKeys;
		const totals = pts.map((p) =>
			seriesKeys.reduce((acc, sk) => acc + Math.max(0, p.series[sk] ?? 0), 0),
		);
		const maxTotal = Math.max(1, ...totals);
		const rowHeight = 26;
		const svgHeight = Math.max(80, pts.length * rowHeight + 24);
		const labelWidth = 150;
		const barAreaWidth = 360;
		const bars = pts
			.map((p, idx) => {
				const y = 12 + idx * rowHeight;
				let offsetX = labelWidth;
				const segs = seriesKeys
					.map((sk, sIdx) => {
						const v = Math.max(0, p.series[sk] ?? 0);
						const w = (v / maxTotal) * barAreaWidth;
						if (w <= 0.1) return "";
						const color =
							CHART_PALETTE[sIdx % CHART_PALETTE.length] ?? "#2563eb";
						const rect = `<rect x="${offsetX.toFixed(1)}" y="${y + 2}" width="${w.toFixed(1)}" height="16" fill="${color}"><title>${escapeHtmlText(`${sk}: ${fmtNum(v)}`)}</title></rect>`;
						offsetX += w;
						return rect;
					})
					.join("");
				const label = p.key.length > 18 ? `${p.key.slice(0, 17)}…` : p.key;
				return `<g><text x="${labelWidth - 8}" y="${y + 14}" text-anchor="end" font-size="11" fill="#1e293b">${escapeHtmlText(label)}</text>${segs}</g>`;
			})
			.join("");
		visualHtml = `<svg viewBox="0 0 640 ${svgHeight}" width="100%" role="img" aria-label="${escapeHtmlText(chart.title)}">${bars}</svg>`;
	} else if (
		s.family === "histogram" &&
		s.histogram &&
		s.histogram.length > 0
	) {
		const bins = s.histogram;
		const maxC = Math.max(1, ...bins.map((b) => b.count));
		const plotW = 560;
		const plotH = 140;
		const x0 = 40;
		const y0 = 14;
		const bw = plotW / bins.length;
		const rects = bins
			.map((b, idx) => {
				const h = (b.count / maxC) * plotH;
				const x = x0 + idx * bw + 1;
				const y = y0 + plotH - h;
				return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="#0d9488"><title>${escapeHtmlText(`${b.label}: ${b.count}`)}</title></rect>`;
			})
			.join("");
		visualHtml = `<svg viewBox="0 0 640 190" width="100%" role="img" aria-label="${escapeHtmlText(chart.title)}">${rects}<text x="${x0}" y="${y0 + plotH + 18}" font-size="10" fill="#475569">${escapeHtmlText(bins[0]?.label ?? "")}</text><text x="${x0 + plotW}" y="${y0 + plotH + 18}" text-anchor="end" font-size="10" fill="#475569">${escapeHtmlText(bins.at(-1)?.label ?? "")}</text></svg>`;
		tableHtml = `<table><thead><tr><th>Range</th><th>Count</th></tr></thead><tbody>${bins
			.slice(0, 12)
			.map(
				(b) =>
					`<tr><td>${escapeHtmlText(b.label)}</td><td>${b.count}</td></tr>`,
			)
			.join("")}</tbody></table>`;
	} else if (
		s.family === "scatter" &&
		s.scatter &&
		s.scatter.points.length > 0
	) {
		const pts = s.scatter.points;
		const xs = pts.map((p) => p.x);
		const ys = pts.map((p) => p.y);
		const minX = Math.min(...xs);
		const maxX = Math.max(...xs, minX + 1);
		const minY = Math.min(...ys);
		const maxY = Math.max(...ys, minY + 1);
		const spanX = Math.max(1e-9, maxX - minX);
		const spanY = Math.max(1e-9, maxY - minY);
		const plotW = 540;
		const plotH = 150;
		const x0 = 56;
		const y0 = 12;
		const dots = pts
			.slice(0, 400)
			.map((p) => {
				const cx = x0 + ((p.x - minX) / spanX) * plotW;
				const cy = y0 + plotH - ((p.y - minY) / spanY) * plotH;
				return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.5" fill="#7c3aed" fill-opacity="0.7" />`;
			})
			.join("");
		visualHtml = `<svg viewBox="0 0 640 195" width="100%" role="img" aria-label="${escapeHtmlText(chart.title)}"><rect x="${x0}" y="${y0}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />${dots}</svg>`;
	}

	return `<article class="chart-card">
      <div class="chart-head">
        <h3>${escapeHtmlText(chart.title)}</h3>
        <div class="badges">${originBadge}${attrBadge}</div>
      </div>
      ${reasonLine}
      ${visualHtml}
      ${tableHtml}
    </article>`;
}

/**
 * Generates a standalone 100% offline HTML report (< 50ms template + escaped payload)
 * per docs/algorithms/export.md (T09, T14, F06).
 * Zero external scripts/fonts/CSS; all cell content and markup render strictly as literal text.
 */
export function exportVerifiedHtml(
	manifest: VerifiedRunManifest,
	rows: readonly CanonicalRow[],
	options?: {
		sampleLimit?: number;
		title?: string;
		charts?: readonly HtmlDashboardChartInput[];
	},
): { ok: true; artifact: HtmlExportArtifact } {
	const started =
		typeof performance !== "undefined" ? performance.now() : Date.now();
	const sampleLimit = Math.min(options?.sampleLimit ?? 100, 1_000);
	const title =
		options?.title ?? `KNdataflow Verified Report — ${manifest.runId}`;

	const sampleRows = rows.slice(0, sampleLimit);
	const headerCells = manifest.columns
		.map((c) => `<th>${escapeHtmlText(c.displayLabel)}</th>`)
		.join("");

	const bodyRows = sampleRows
		.map((row) => {
			const tds = manifest.columns
				.map(
					(c) =>
						`<td>${escapeHtmlText(canonicalCellDisplay(row.cells[c.columnId]))}</td>`,
				)
				.join("");
			return `<tr><td>${row.rid}</td>${tds}</tr>`;
		})
		.join("\n");

	const stepRows = manifest.stepEffects
		.map(
			(s) =>
				`<tr><td>${escapeHtmlText(s.stepId)}</td><td>${escapeHtmlText(s.op)}</td><td>${s.inputRowCount}</td><td>${s.outputRowCount}</td><td>${s.removedRowCount}</td><td>${s.modifiedCellCount}</td><td>${s.flaggedCellCount}</td></tr>`,
		)
		.join("\n");

	const rawScore =
		manifest.healthRaw.score !== null
			? manifest.healthRaw.score.toFixed(2)
			: "N/A";
	const afterScore =
		manifest.healthAfterRetained.score !== null
			? manifest.healthAfterRetained.score.toFixed(2)
			: "N/A";
	const qualityGate = evaluateQualityGate(manifest, null);
	const gateBadgeStyle =
		qualityGate.status === "PASS"
			? "background:#dcfce7;color:#166534;border-color:#86efac"
			: qualityGate.status === "WARN"
				? "background:#fef3c7;color:#92400e;border-color:#fcd34d"
				: "background:#fee2e2;color:#991b1b;border-color:#fca5a5";

	const chartCards = (options?.charts ?? [])
		.map(renderOfflineChartCard)
		.join("\n");
	const dashboardSection =
		chartCards.length > 0
			? `\n  <h2>Verified Analytics Dashboard</h2>\n  <section class="charts-grid">\n    ${chartCards}\n  </section>`
			: "";

	const safePayloadJson = escapeJsonForScriptTag({
		runId: manifest.runId,
		verifiedRowCount: manifest.verifiedRowCount,
		inputRowCount: manifest.inputRowCount,
		planDigest: manifest.planDigest,
		policyDigest: manifest.policyDigest,
		verifiedAtIso: manifest.verifiedAtIso,
		charts: (options?.charts ?? []).map((c) => ({
			title: c.title,
			family: c.series.family,
			origin: c.origin,
			reasonCode: c.reasonCode,
			genreAttribution: c.series.genreAttribution,
			validObservations: c.series.validObservations,
		})),
	});

	const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlText(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #08090a; background: #f7f7f8; }
    h1, h2, h3 { margin-top: 16px; }
    .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin: 16px 0; }
    .charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; margin: 16px 0; }
    .card, .chart-card { background: #ffffff; border: 1px solid #d0d0da; border-radius: 8px; padding: 12px; }
    .chart-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .chart-head h3 { margin: 0; font-size: 14px; }
    .badges { display: flex; gap: 6px; flex-wrap: wrap; }
    .badge { font-size: 11px; padding: 2px 6px; border-radius: 4px; background: #eef2ff; color: #1e3a8a; border: 1px solid #c7d2fe; }
    .donut-wrap { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-top: 8px; }
    .legend { list-style: none; padding: 0; margin: 0; font-size: 12px; display: flex; flex-direction: column; gap: 4px; }
    .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
    table { width: 100%; border-collapse: collapse; background: #ffffff; font-size: 13px; margin-top: 8px; }
    th, td { border: 1px solid #d0d0da; padding: 6px 8px; text-align: left; }
    th { background: #f7f7f8; }
    .note { color: #5f5f7c; font-size: 12px; }
  </style>
</head>
<body>
  <h1>${escapeHtmlText(title)}</h1>
  <p class="note">Standalone Offline Report · 0 external assets · Verified Run ID: <strong>${escapeHtmlText(manifest.runId)}</strong></p>

  <section class="meta">
    <div class="card"><strong>Input Rows</strong><div>${manifest.inputRowCount}</div></div>
    <div class="card"><strong>Verified Rows (Full Export)</strong><div>${manifest.verifiedRowCount.toLocaleString("en-US")}</div></div>
    <div class="card"><strong>Raw Health Score</strong><div>${rawScore}%</div></div>
    <div class="card"><strong>After Health Score (Retained)</strong><div>${afterScore}%</div></div>
    <div class="card"><strong>Quality Gate</strong><div><span class="badge" style="${gateBadgeStyle}">${escapeHtmlText(qualityGate.status)}</span></div></div>
  </section>
${dashboardSection}

  <h2>Audit Trail (Per-Step Effects)</h2>
  <table>
    <thead><tr><th>Step ID</th><th>Operation</th><th>In</th><th>Out</th><th>Removed</th><th>Modified</th><th>Flagged</th></tr></thead>
    <tbody>${stepRows || '<tr><td colspan="7">Identity plan (0 steps)</td></tr>'}</tbody>
  </table>

  <h2>Verified Sample Preview (${sampleRows.length.toLocaleString("en-US")} / ${manifest.verifiedRowCount.toLocaleString("en-US")} rows)</h2>
  <p class="note">This HTML report displays a bounded sample. Use CSV or XLSX export for all ${manifest.verifiedRowCount.toLocaleString("en-US")} verified rows.</p>
  <table>
    <thead><tr><th>rid</th>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>

  <script id="kndataflow-manifest" type="application/json">${safePayloadJson}</script>
</body>
</html>`;

	const ended =
		typeof performance !== "undefined" ? performance.now() : Date.now();
	return {
		ok: true,
		artifact: {
			format: "html",
			html,
			bytes: new TextEncoder().encode(html),
			renderTimeMs: Math.max(0, ended - started),
		},
	};
}
