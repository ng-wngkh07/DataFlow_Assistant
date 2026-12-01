import {
	type CanonicalRow,
	canonicalCellDisplay,
	type VerifiedRunManifest,
} from "../domain/index.ts";

export interface HtmlExportArtifact {
	format: "html";
	html: string;
	bytes: Uint8Array;
	renderTimeMs: number;
}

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

/**
 * Generates a standalone 100% offline HTML report (< 50ms template + escaped payload)
 * per docs/algorithms/export.md (T09, T14, F06).
 * Zero external scripts/fonts/CSS; all cell content and markup render strictly as literal text.
 */
export function exportVerifiedHtml(
	manifest: VerifiedRunManifest,
	rows: readonly CanonicalRow[],
	options?: { sampleLimit?: number; title?: string },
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

	const safePayloadJson = escapeJsonForScriptTag({
		runId: manifest.runId,
		verifiedRowCount: manifest.verifiedRowCount,
		inputRowCount: manifest.inputRowCount,
		planDigest: manifest.planDigest,
		policyDigest: manifest.policyDigest,
		verifiedAtIso: manifest.verifiedAtIso,
	});

	const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlText(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #08090a; background: #f7f7f8; }
    h1, h2 { margin-top: 20px; }
    .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin: 16px 0; }
    .card { background: #ffffff; border: 1px solid #d0d0da; border-radius: 8px; padding: 12px; }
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
  </section>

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
