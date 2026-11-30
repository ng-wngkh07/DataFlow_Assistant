import type { StageState } from "../compiler/transforms.ts";
import {
	BUDGET_LIMITS,
	buildConsentPlanPayload,
	type CanonicalRow,
	canonicalCellDisplay,
	canonicalCellToNumber,
	canonicalDigestHex,
	canonicalJsonStringify,
	createFault,
	DEFAULT_PUBLIC_STATUS_CATALOG,
	type Plan,
	type PolicySnapshot,
	type PreviewRowSample,
	type RegisteredPublicCatalog,
	summarizeOutliers,
	type VerifiedRunManifest,
} from "../domain/index.ts";
import {
	buildNodeBundleReport,
	buildPreviewReport,
} from "../planner/planner.ts";
import {
	buildDashboardSeries,
	type ChartFamily,
	type ViewFilterSpec,
} from "../views/dashboard/series.ts";
import { exportVerifiedHtml } from "../views/export-html.ts";
import { exportVerifiedXlsx } from "../views/export-xlsx.ts";
import { DuckDbColumnarSession } from "./duckdb-columnar.ts";
import { createDataFlowScheduler } from "./engine.ts";

let generation = 1;
let scheduler = createDataFlowScheduler({ generation });
let columnarSession: DuckDbColumnarSession | null = null;
let columnarMode = false;
let columnarRunCount = 0;
let columnarVerifiedManifest: VerifiedRunManifest | null = null;
let columnarAggregateViews: Record<
	string,
	{
		stepId: string;
		columns: string[];
		rows: Record<string, string | number | null>[];
	}
> = {};
let columnarLastPlan: Plan | null = null;
let columnarLastPolicy: PolicySnapshot | null = null;
// Prefix Checkpoint Cache (n8n Data Pinning inside Worker, scoped strictly to current epoch/revision)
const pinnedPrefixCache = new Map<string, StageState>();

function rowsToSamples(
	rows: readonly CanonicalRow[],
	columnIds: readonly string[],
): PreviewRowSample[] {
	return rows.map((r) => {
		const values: Record<string, string> = {};
		const tags: Record<string, CanonicalRow["cells"][string]["tag"]> = {};
		for (const cid of columnIds) {
			const cell = r.cells[cid];
			values[cid] = canonicalCellDisplay(cell);
			tags[cid] = cell?.tag ?? "missing";
		}
		return {
			rid: r.rid,
			locator: r.locator,
			values,
			tags,
			diffs: {},
		};
	});
}

self.onmessage = async (event: MessageEvent) => {
	const msg = event.data as Record<string, unknown> | null;
	if (!msg || typeof msg !== "object") return;

	if (msg.type === "INIT_GENERATION") {
		generation = Number(msg.generation ?? 1);
		scheduler = createDataFlowScheduler({ generation });
		if (columnarSession) {
			await columnarSession.reset();
		}
		columnarMode = false;
		columnarVerifiedManifest = null;
		columnarAggregateViews = {};
		pinnedPrefixCache.clear();
		self.postMessage({ type: "READY", generation });
		return;
	}

	// Raw data page viewer with optional click-to-filter rids (Stage 1)
	if (msg.type === "RAW_PAGE") {
		const requestId = String(msg.requestId ?? "");
		const offset = Math.max(0, Number(msg.offset ?? 0));
		const limit = Math.min(200, Math.max(1, Number(msg.limit ?? 50)));
		const filterRids = Array.isArray(msg.filterRids)
			? new Set((msg.filterRids as number[]).map(Number))
			: null;

		if (columnarMode && columnarSession) {
			const page = await columnarSession.getPagedRawRows(
				offset,
				limit,
				filterRids ? Array.from(filterRids) : null,
			);
			self.postMessage({
				type: "RAW_PAGE_RESULT",
				requestId,
				generation,
				data: page,
			});
			return;
		}

		const snap = scheduler.getSnapshot();
		if (!snap) {
			self.postMessage({
				type: "RAW_PAGE_RESULT",
				requestId,
				generation,
				data: { total: 0, rows: [] },
			});
			return;
		}
		const sourceRows = filterRids
			? snap.rows.filter((r) => filterRids.has(r.rid))
			: snap.rows;
		const colIds = snap.descriptor.columns.map((c) => c.columnId);
		const slice = sourceRows.slice(offset, offset + limit);
		self.postMessage({
			type: "RAW_PAGE_RESULT",
			requestId,
			generation,
			data: { total: sourceRows.length, rows: rowsToSamples(slice, colIds) },
		});
		return;
	}

	// Verified clean rows & aggregate views (Stage 3)
	if (msg.type === "VERIFIED_PAGE") {
		const requestId = String(msg.requestId ?? "");
		const runId = String(msg.runId ?? "");
		const offset = Math.max(0, Number(msg.offset ?? 0));
		const limit = Math.min(200, Math.max(1, Number(msg.limit ?? 50)));

		if (columnarMode && columnarSession) {
			const cols =
				columnarVerifiedManifest?.columns ??
				columnarSession.getDescriptor()?.columns ??
				[];
			const page = await columnarSession.getPagedWorkingRows(
				offset,
				limit,
				cols,
			);
			self.postMessage({
				type: "VERIFIED_PAGE_RESULT",
				requestId,
				generation,
				data: {
					total: page.total,
					rows: page.rows,
					aggregateViews: columnarAggregateViews,
				},
			});
			return;
		}

		const run = scheduler.getVerifiedRun(runId);
		if (!run) {
			self.postMessage({
				type: "VERIFIED_PAGE_RESULT",
				requestId,
				generation,
				data: { total: 0, rows: [], aggregateViews: {} },
			});
			return;
		}
		const colIds = run.manifest.columns.map((c) => c.columnId);
		self.postMessage({
			type: "VERIFIED_PAGE_RESULT",
			requestId,
			generation,
			data: {
				total: run.rows.length,
				rows: rowsToSamples(run.rows.slice(offset, offset + limit), colIds),
				aggregateViews: run.aggregateViews,
			},
		});
		return;
	}

	// n8n 3-Column NDV Bundle: INPUT | CONFIG | OUTPUT + Split-Quarantine REJECTED + Prefix Pinning
	if (msg.type === "PREVIEW_NODE_BUNDLE") {
		const requestId = String(msg.requestId ?? "");
		const fullPlan = msg.plan as Plan | undefined;
		const policy = msg.policy as PolicySnapshot | undefined;
		const targetNodeId =
			typeof msg.targetNodeId === "string" ? msg.targetNodeId : "source_raw";

		if (!fullPlan || !policy) {
			self.postMessage({
				type: "PREVIEW_NODE_BUNDLE_RESULT",
				requestId,
				generation,
				data: null,
			});
			return;
		}

		if (columnarMode && columnarSession) {
			const idx = fullPlan.steps.findIndex((s) => s.id === targetNodeId);
			const beforeSteps =
				targetNodeId === "source_raw" || targetNodeId === "profiler_node"
					? []
					: idx >= 0
						? fullPlan.steps.slice(0, idx)
						: fullPlan.steps;
			const afterSteps =
				targetNodeId === "source_raw" || targetNodeId === "profiler_node"
					? []
					: idx >= 0
						? fullPlan.steps.slice(0, idx + 1)
						: fullPlan.steps;

			const beforeExec = await columnarSession.executePlanSql(
				{ schemaVersion: 1, steps: beforeSteps },
				policy,
				0,
			);
			const afterExec = await columnarSession.executePlanSql(
				{ schemaVersion: 1, steps: afterSteps },
				policy,
				0,
			);
			const keptRids = new Set(afterExec.report.sampleRows.map((r) => r.rid));
			const rejectedSamples = beforeExec.report.sampleRows.filter(
				(r) => !keptRids.has(r.rid),
			);
			const rejectedTotalCount = Math.max(
				0,
				beforeExec.report.outputRowCount - afterExec.report.outputRowCount,
			);
			const targetStep = idx >= 0 ? fullPlan.steps[idx] : undefined;

			self.postMessage({
				type: "PREVIEW_NODE_BUNDLE_RESULT",
				requestId,
				generation,
				data: {
					targetNodeId,
					inputColumns: beforeExec.report.columns,
					inputRowCount: beforeExec.report.outputRowCount,
					inputSampleRows: beforeExec.report.sampleRows,
					outputColumns: afterExec.report.columns,
					outputRowCount: afterExec.report.outputRowCount,
					outputSampleRows: afterExec.report.sampleRows,
					rejectedColumns: beforeExec.report.columns,
					rejectedTotalCount,
					rejectedSampleRows: rejectedSamples,
					rejectedReason:
						rejectedTotalCount === 0
							? "none"
							: targetStep?.op === "deduplicate"
								? "duplicate_removed"
								: "filtered_out",
					stepEffect: afterExec.stepEffects[afterExec.stepEffects.length - 1],
					pinnedCacheHit: false,
				},
			});
			return;
		}

		const snap = scheduler.getSnapshot();
		if (!snap) {
			self.postMessage({
				type: "PREVIEW_NODE_BUNDLE_RESULT",
				requestId,
				generation,
				data: null,
			});
			return;
		}

		// Exact O(1) lookup in pinned prefix cache for instant NDV switching on downstream steps
		const activeSteps = fullPlan.steps.filter((s) => s.enabled !== false);
		const targetIdx =
			targetNodeId === "verifier_sink"
				? activeSteps.length - 1
				: activeSteps.findIndex((s) => s.id === targetNodeId);
		let pinnedEntry: { prefixDigest: string; state: StageState } | null = null;
		if (targetIdx > 0) {
			const policyDigest = canonicalDigestHex(canonicalJsonStringify(policy));
			const beforeDigest = canonicalDigestHex(
				canonicalJsonStringify({
					policyDigest,
					steps: activeSteps.slice(0, targetIdx),
				}),
			);
			const hit = pinnedPrefixCache.get(beforeDigest);
			if (hit) {
				pinnedEntry = { prefixDigest: beforeDigest, state: hit };
			}
		}

		const res = buildNodeBundleReport(
			snap,
			fullPlan,
			policy,
			targetNodeId,
			pinnedEntry,
		);
		if (res.ok) {
			if (pinnedPrefixCache.size >= 16) {
				const oldest = pinnedPrefixCache.keys().next().value;
				if (oldest) pinnedPrefixCache.delete(oldest);
			}
			pinnedPrefixCache.set(res.outputPrefixDigest, res.outputState);
		}
		self.postMessage({
			type: "PREVIEW_NODE_BUNDLE_RESULT",
			requestId,
			generation,
			data: res.ok ? res.bundle : null,
		});
		return;
	}

	// Step-by-step intermediate data inspection (KNIME / n8n style: inspect data right after ANY node)
	if (msg.type === "PREVIEW_AT_NODE") {
		const requestId = String(msg.requestId ?? "");
		const fullPlan = msg.plan as Plan | undefined;
		const policy = msg.policy as PolicySnapshot | undefined;
		const targetStepId =
			typeof msg.targetStepId === "string" ? msg.targetStepId : "source_raw";

		if (!fullPlan || !policy) {
			self.postMessage({
				type: "PREVIEW_AT_NODE_RESULT",
				requestId,
				generation,
				data: null,
			});
			return;
		}

		let slicedSteps = fullPlan.steps;
		if (targetStepId === "source_raw" || targetStepId === "profiler_node") {
			slicedSteps = [];
		} else {
			const idx = fullPlan.steps.findIndex((s) => s.id === targetStepId);
			if (idx >= 0) {
				slicedSteps = fullPlan.steps.slice(0, idx + 1);
			}
		}
		const partialPlan: Plan = { schemaVersion: 1, steps: slicedSteps };

		if (columnarMode && columnarSession) {
			const exec = await columnarSession.executePlanSql(partialPlan, policy, 0);
			self.postMessage({
				type: "PREVIEW_AT_NODE_RESULT",
				requestId,
				generation,
				data: exec.report,
			});
			return;
		}

		const snap = scheduler.getSnapshot();
		if (!snap) {
			self.postMessage({
				type: "PREVIEW_AT_NODE_RESULT",
				requestId,
				generation,
				data: null,
			});
			return;
		}

		const prev = buildPreviewReport(snap, partialPlan, policy, 0);
		self.postMessage({
			type: "PREVIEW_AT_NODE_RESULT",
			requestId,
			generation,
			data: prev.ok ? prev.report : null,
		});
		return;
	}

	// Real Adaptive Coverage + Privacy-Safe AI Consent Payload built directly on Worker snapshot rows
	if (msg.type === "BUILD_AI_CONSENT") {
		const requestId = String(msg.requestId ?? "");
		const language = (msg.language === "en" ? "en" : "vi") as "vi" | "en";
		const goals = Array.isArray(msg.goals)
			? (msg.goals as string[])
			: ["clean_duplicates"];
		const includeCategoryColumns = Array.isArray(msg.includeCategoryColumns)
			? (msg.includeCategoryColumns as string[])
			: [];

		const snap = scheduler.getSnapshot();
		const desc = columnarMode
			? columnarSession?.getDescriptor()
			: snap?.descriptor;
		if (!desc) {
			self.postMessage({
				type: "BUILD_AI_CONSENT_RESULT",
				requestId,
				generation,
				data: null,
			});
			return;
		}

		const sampleRows =
			columnarMode && columnarSession
				? await columnarSession.readSampleCanonicalRows(10_000)
				: (snap?.rows ?? []);

		const includeCategorySampleFor: Record<string, RegisteredPublicCatalog> =
			{};
		for (const cid of includeCategoryColumns) {
			includeCategorySampleFor[cid] = DEFAULT_PUBLIC_STATUS_CATALOG;
		}

		const built = buildConsentPlanPayload({
			language,
			goals,
			columns: desc.columns,
			rows: sampleRows,
			includeCategorySampleFor,
		});
		self.postMessage({
			type: "BUILD_AI_CONSENT_RESULT",
			requestId,
			generation,
			data: built,
		});
		return;
	}

	// Outlier summary for ANY selected numeric column
	if (msg.type === "OUTLIER_SUMMARY") {
		const requestId = String(msg.requestId ?? "");
		const columnId = String(msg.columnId ?? "");
		if (columnarMode && columnarSession) {
			const data = await columnarSession.getOutlierSummary(columnId);
			self.postMessage({
				type: "OUTLIER_SUMMARY_RESULT",
				requestId,
				generation,
				data,
			});
			return;
		}
		const snap = scheduler.getSnapshot();
		if (!snap) {
			self.postMessage({
				type: "OUTLIER_SUMMARY_RESULT",
				requestId,
				generation,
				error: createFault({
					code: "STALE_REQUEST",
					reason: "no_snapshot_loaded",
					phase: "PROFILE",
				}),
			});
			return;
		}
		const vals: (number | null)[] = [];
		const sortedFinite: number[] = [];
		let unknownCount = 0;
		for (const row of snap.rows) {
			const n = canonicalCellToNumber(row.cells[columnId]);
			vals.push(n);
			if (n !== null) sortedFinite.push(n);
			else unknownCount += 1;
		}
		sortedFinite.sort((a, b) => a - b);
		const summary = summarizeOutliers(vals);
		self.postMessage({
			type: "OUTLIER_SUMMARY_RESULT",
			requestId,
			generation,
			data: { summary, sortedFinite, unknownCount },
		});
		return;
	}

	// Standard RequestEnvelope handling with large-CSV DuckDB-WASM columnar streaming routing
	const op = String(msg.op ?? "");
	const payload = (msg.payload as Record<string, unknown> | undefined) ?? {};

	if (op === "RESET") {
		if (columnarSession) await columnarSession.reset();
		pinnedPrefixCache.clear();
		columnarMode = false;
		columnarVerifiedManifest = null;
		columnarAggregateViews = {};
		columnarLastPlan = null;
		columnarLastPolicy = null;
		const response = await scheduler.handleRawRequest(msg);
		self.postMessage(response);
		return;
	}

	if (op === "IMPORT") {
		pinnedPrefixCache.clear();
		const file = payload.file instanceof File ? payload.file : null;
		const format = String(payload.format ?? "csv");
		const options =
			(payload.options as Record<string, unknown> | undefined) ?? {};

		// Route large CSV files (>= 5 MiB up to 200 MiB) directly into DuckDB-WASM zero-copy FileHandle!
		if (
			file &&
			format === "csv" &&
			file.size >= BUDGET_LIMITS.columnarThresholdBytes
		) {
			if (!columnarSession) columnarSession = new DuckDbColumnarSession();
			columnarMode = true;
			columnarVerifiedManifest = null;
			columnarAggregateViews = {};
			const epoch = Number(msg.epoch ?? 1);
			const res = await columnarSession.importCsvFile(
				file,
				{
					delimiter: options.delimiter as "," | ";" | "\t" | undefined,
					hasHeader: options.hasHeader as boolean | undefined,
				},
				{ generation, epoch },
			);
			if (res.kind === "error") {
				columnarMode = false;
				self.postMessage({
					v: 1,
					requestId: String(msg.requestId ?? ""),
					generation,
					epoch,
					status: "ERROR",
					error: res.fault,
				});
				return;
			}
			self.postMessage({
				v: 1,
				requestId: String(msg.requestId ?? ""),
				generation,
				epoch,
				revision: res.descriptor.workspaceKey.revision,
				status: "OK",
				data: {
					descriptor: res.descriptor,
					importDiagnostics: res.importDiagnostics,
					engineMode: "duckdb_columnar",
				},
			});
			return;
		}

		// Small/medium files or XLSX/JSON: read bytes inside worker (no main-thread copy)
		columnarMode = false;
		if (columnarSession) await columnarSession.reset();
		if (file && !(payload.bytes instanceof Uint8Array)) {
			const buf = await file.arrayBuffer();
			const nextMsg = {
				...msg,
				payload: {
					format,
					bytes: new Uint8Array(buf),
					options,
				},
			};
			const response = await scheduler.handleRawRequest(nextMsg);
			self.postMessage(response);
			return;
		}
	}

	// Handle commands in DuckDB-WASM Columnar Mode
	if (columnarMode && columnarSession) {
		const requestId = String(msg.requestId ?? "");
		const epoch = Number(msg.epoch ?? 1);
		const desc = columnarSession.getDescriptor();
		const revision = desc?.workspaceKey.revision;

		if (op === "PROFILE") {
			const policy = payload.policy as PolicySnapshot;
			const report = await columnarSession.profile(policy);
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: report,
			});
			return;
		}

		if (op === "INVALIDATE_DRAFT") {
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: { draftSeq: Number(payload.draftSeq ?? 1) },
			});
			return;
		}

		if (op === "PREVIEW") {
			const plan = payload.plan as Plan;
			const policy = payload.policy as PolicySnapshot;
			const draftSeq = Number(payload.draftSeq ?? 0);
			columnarLastPlan = plan;
			columnarLastPolicy = policy;
			const res = await columnarSession.executePlanSql(plan, policy, draftSeq);
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: res.report,
			});
			return;
		}

		if (op === "APPROVE") {
			const issuedAtMs = Date.now();
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: {
					approvalId: `apr-col-${generation}-${epoch}-${issuedAtMs}`,
					workspaceKey: desc?.workspaceKey ?? { generation, epoch, revision },
					draftSeq: Number(payload.draftSeq ?? 0),
					previewId: String(payload.previewId ?? ""),
					planDigest: String(payload.planDigest ?? ""),
					policyDigest: String(payload.policyDigest ?? ""),
					confirmEmpty: Boolean(payload.confirmEmpty),
					issuedAtMs,
					expiresAtMs: issuedAtMs + BUDGET_LIMITS.approvalTtlMs,
					consumed: false,
				},
			});
			return;
		}

		if (op === "RUN" && desc && columnarLastPlan && columnarLastPolicy) {
			columnarRunCount += 1;
			const exec = await columnarSession.executePlanSql(
				columnarLastPlan,
				columnarLastPolicy,
				Number(payload.draftSeq ?? 0),
			);
			const protectedOk =
				await columnarSession.verifyProtectedColumns(columnarLastPlan);
			if (!protectedOk) {
				self.postMessage({
					v: 1,
					requestId,
					generation,
					epoch,
					revision,
					status: "ERROR",
					error: createFault({
						code: "VERIFY_FAILED",
						reason: "protected_column_mutated_in_columnar_run",
						phase: "VERIFY",
					}),
				});
				return;
			}
			const profRaw = await columnarSession.profile(columnarLastPolicy);
			const profAfter = await columnarSession.profileWorkingTable(
				columnarLastPolicy,
				exec.report.columns,
				exec.verifiedRowCount,
			);
			columnarAggregateViews = exec.aggregateViews;
			const runId = `run-col-${generation}-${epoch}-${columnarRunCount}`;
			const manifest: VerifiedRunManifest = {
				runId,
				workspaceKey: desc.workspaceKey,
				draftSeq: Number(payload.draftSeq ?? 0),
				planDigest: exec.report.planDigest,
				policyDigest: exec.report.policyDigest,
				columns: exec.report.columns,
				inputRowCount: desc.rowCount,
				verifiedRowCount: exec.verifiedRowCount,
				orderBy: "rid",
				stepEffects: exec.stepEffects,
				healthRaw: profRaw.health,
				healthBeforeRetained: profRaw.health,
				healthAfterRetained: profAfter.health,
				remainingDiagnostics: profAfter.diagnostics,
				aggregateViewIds: Object.keys(exec.aggregateViews),
				availableFormats: ["csv", "xlsx", "html"],
				verifiedAtIso: new Date().toISOString(),
			};
			columnarVerifiedManifest = manifest;
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: manifest,
			});
			return;
		}

		if (op === "VIEW") {
			const sampleRows = await columnarSession.readSampleCanonicalRows(
				10_000,
				columnarVerifiedManifest?.columns,
			);
			const series = buildDashboardSeries(sampleRows, {
				family: payload.family as ChartFamily,
				xColumnId: String(payload.xColumnId ?? "c1"),
				yColumnId:
					typeof payload.yColumnId === "string" ? payload.yColumnId : undefined,
				seriesColumnId:
					typeof payload.seriesColumnId === "string"
						? payload.seriesColumnId
						: undefined,
				aggregation: (payload.aggregation as "sum" | "mean" | "count") ?? "sum",
				viewFilter: payload.viewFilter as ViewFilterSpec | undefined,
			});
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: { series },
			});
			return;
		}

		if (op === "EXPORT" && columnarVerifiedManifest) {
			const format = String(payload.format ?? "csv");
			if (format === "csv") {
				const exp = await columnarSession.exportWorkingTableCsvBytes(
					true,
					columnarVerifiedManifest.columns,
				);
				self.postMessage({
					v: 1,
					requestId,
					generation,
					epoch,
					revision,
					status: "OK",
					data: {
						format: "csv",
						bytes: exp.bytes,
						writtenDataRows: exp.writtenDataRows,
					},
				});
				return;
			}
			const rows = await columnarSession.readSampleCanonicalRows(
				50_000,
				columnarVerifiedManifest.columns,
			);
			if (format === "xlsx") {
				const exp = exportVerifiedXlsx(columnarVerifiedManifest, rows);
				if (exp.ok) {
					self.postMessage({
						v: 1,
						requestId,
						generation,
						epoch,
						revision,
						status: "OK",
						data: exp.artifact,
					});
					return;
				}
			}
			const html = exportVerifiedHtml(columnarVerifiedManifest, rows);
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status: "OK",
				data: html.artifact,
			});
			return;
		}
	}

	const response = await scheduler.handleRawRequest(msg);
	self.postMessage(response);
};
