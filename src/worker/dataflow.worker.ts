import { importCsvBytes } from "../adapters/csv.ts";
import {
	executePlanStep,
	type StageReferenceTable,
	type StageState,
} from "../compiler/transforms.ts";
import {
	type AiGoalEnum,
	AiGoalEnumSchema,
	type ApprovalGrant,
	BUDGET_LIMITS,
	buildConsentDashboardPayload,
	buildConsentPlanPayload,
	buildLocalFallbackDashboardSpecs,
	type CanonicalRow,
	canonicalCellDisplay,
	canonicalCellToNumber,
	canonicalDigestHex,
	canonicalJsonStringify,
	createFault,
	DEFAULT_PUBLIC_STATUS_CATALOG,
	detectUniversalFormat,
	FaultSchema,
	type Plan,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type RegisteredPublicCatalog,
	summarizeOutliers,
	type VerifiedRunManifest,
} from "../domain/index.ts";
import {
	buildNodeBundleReport,
	buildPreviewReport,
	validateAndNormalizePlan,
} from "../planner/planner.ts";
import {
	buildDashboardSeries,
	type ChartFamily,
	COLUMNAR_CHART_ROW_LIMIT,
	movieIdColumn,
	type ViewFilterSpec,
} from "../views/dashboard/series.ts";
import {
	exportGenreRelation,
	verifiedGenreStep,
} from "../views/export-genres.ts";
import { exportVerifiedHtml } from "../views/export-html.ts";
import { createVerifiedJsonWriter } from "../views/export-json.ts";
import { countCsvRecordsFast } from "./csv-size-preflight.ts";
import { DuckDbColumnarSession } from "./duckdb-columnar.ts";
import { warmDuckDbCache } from "./duckdb-runtime.ts";
import { createDataFlowScheduler } from "./engine.ts";
import { importWorkerBytes } from "./import-bytes.ts";

// Spreadsheet chunks import shared helpers from the hashed worker entry.
// When the original entry ran from a Blob, that URL is a second module
// instance in the same worker. Keep its listener and warmup singletons.
if (
	!self.onmessage &&
	self.name !== "dataflow-no-prefetch" &&
	!(navigator as typeof navigator & { connection?: { saveData?: boolean } })
		.connection?.saveData
) {
	void warmDuckDbCache(self.name === "dataflow-wasm-bootstrap").catch(
		() => undefined,
	);
}

let generation = 1;
let activeReferenceTable: StageReferenceTable | null = null;
let scheduler = createDataFlowScheduler({
	generation,
	getReferenceTable: () => activeReferenceTable,
});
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
let columnarDraftSeq = 0;
let columnarPreview: PreviewReport | null = null;
let columnarApproval: ApprovalGrant | null = null;
let columnarVerifiedPlan: { plan: Plan; policy: PolicySnapshot } | null = null;
let requestQueue = Promise.resolve();
let columnarJob: {
	requestId: string;
	op: string;
	cancelled: boolean;
	committing: boolean;
} | null = null;
const cancelledJob = Symbol("cancelled columnar job");

function clearColumnarDraft() {
	columnarPreview = null;
	columnarApproval = null;
	columnarLastPlan = null;
	columnarLastPolicy = null;
}

function clearColumnarState() {
	clearColumnarDraft();
	columnarDraftSeq = 0;
	columnarVerifiedManifest = null;
	columnarVerifiedPlan = null;
	columnarAggregateViews = {};
}
// Prefix Checkpoint Cache (n8n Data Pinning inside Worker, scoped strictly to current epoch/revision)
const pinnedPrefixCache = new Map<string, StageState>();

function getCurrentWorkspaceKey() {
	return columnarMode
		? columnarSession?.getDescriptor()?.workspaceKey
		: scheduler.getWorkspaceKey();
}

function isAuxRequestCurrent(msg: Record<string, unknown>): boolean {
	const wsKey = getCurrentWorkspaceKey();
	if (
		typeof msg.expectedGeneration === "number" &&
		msg.expectedGeneration !== generation
	) {
		return false;
	}
	if (
		typeof msg.expectedEpoch === "number" &&
		wsKey &&
		msg.expectedEpoch !== wsKey.epoch
	) {
		return false;
	}
	if (
		typeof msg.expectedRevision === "string" &&
		wsKey?.revision &&
		msg.expectedRevision !== wsKey.revision
	) {
		return false;
	}
	return true;
}

function transferableForExportData(data: unknown): Transferable[] {
	if (!data || typeof data !== "object" || !("bytes" in data)) return [];
	const bytes = (data as { bytes?: unknown }).bytes;
	if (
		bytes instanceof Uint8Array &&
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength &&
		bytes.buffer instanceof ArrayBuffer
	) {
		return [bytes.buffer];
	}
	return [];
}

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

self.onmessage ??= (event: MessageEvent) => {
	const msg = event.data as Record<string, unknown> | null;
	if (!msg || typeof msg !== "object") return;
	const requestId = String(msg.requestId ?? "");
	const op = String(msg.op ?? "");
	const payload = (msg.payload ?? {}) as Record<string, unknown>;
	const workspace = columnarSession?.getDescriptor()?.workspaceKey;
	const currentColumnarRequest =
		columnarMode && Number(msg.generation) === generation;
	const sameEpoch =
		currentColumnarRequest && Number(msg.epoch) === workspace?.epoch;
	if (op === "CANCEL") {
		if (sameEpoch) {
			const target = String(payload.targetJobId ?? "");
			const job = columnarJob;
			const acknowledged = Boolean(
				job && !job.committing && (!target || target === job.requestId),
			);
			if (job && acknowledged) job.cancelled = true;
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch: workspace?.epoch,
				revision: workspace?.revision,
				status: "OK",
				data: { acknowledged, targetJobId: target },
			});
		} else {
			void scheduler
				.handleRawRequest(msg)
				.then((response) => self.postMessage(response));
		}
		return;
	}
	if (
		columnarJob &&
		!columnarJob.committing &&
		(op === "RESET" ||
			op === "IMPORT" ||
			(sameEpoch && op === "INVALIDATE_DRAFT" && columnarJob.op !== "EXPORT"))
	) {
		columnarJob.cancelled = true;
	}
	const process = async () => {
		try {
			await handleMessage(msg);
		} catch (error) {
			if (!op) {
				self.postMessage({
					type: `${msg.type}_RESULT`,
					requestId,
					generation,
					data: null,
				});
				return;
			}
			const code =
				error === cancelledJob
					? "CANCELLED"
					: op === "EXPORT"
						? "EXPORT_FAILED"
						: "ENGINE_FAILED";
			self.postMessage({
				v: 1,
				requestId,
				generation,
				epoch: Number(msg.epoch ?? 0),
				status: code === "CANCELLED" ? "CANCELLED" : "ERROR",
				error: createFault({
					code,
					phase: op,
					reason:
						code === "CANCELLED"
							? "job_cancelled_or_workspace_changed"
							: "columnar_operation_failed",
					correlationId: requestId,
				}),
			});
		} finally {
			columnarJob = null;
		}
	};
	requestQueue = requestQueue.then(process);
};

async function handleMessage(msg: Record<string, unknown>) {
	if (msg.type === "INIT_GENERATION") {
		generation = Number(msg.generation ?? 1);
		activeReferenceTable = null;
		scheduler = createDataFlowScheduler({
			generation,
			getReferenceTable: () => activeReferenceTable,
		});
		if (columnarSession) {
			await columnarSession.reset();
			columnarSession.setReferenceTable(null);
		}
		columnarMode = false;
		clearColumnarState();
		pinnedPrefixCache.clear();
		self.postMessage({ type: "READY", generation });
		return;
	}

	if (msg.type === "LOAD_REFERENCE_TABLE") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		const filename = String(msg.filename ?? "reference.csv");
		const mimeType =
			typeof msg.mimeType === "string" ? msg.mimeType : undefined;
		const bytes = msg.bytes as Uint8Array;
		const fmt = detectUniversalFormat(filename, mimeType);

		const res = await importWorkerBytes(
			bytes,
			filename,
			fmt,
			{},
			{
				generation,
				epoch: wsKey?.epoch ?? 1,
			},
		);
		if (res.kind !== "ok" || !isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "LOAD_REFERENCE_TABLE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}
		activeReferenceTable = {
			name: filename,
			columns: res.snapshot.descriptor.columns,
			rows: res.snapshot.rows,
		};
		columnarSession?.setReferenceTable(activeReferenceTable);
		const threatsDetected = res.snapshot.importDiagnostics.filter(
			(d) =>
				d.family === "DOM02" &&
				(d.reason === "prompt_injection_detected" ||
					d.reason === "formula_injection_detected"),
		).length;
		self.postMessage({
			type: "LOAD_REFERENCE_TABLE_RESULT",
			requestId,
			generation,
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: {
				name: filename,
				format: res.snapshot.descriptor.format,
				rowCount: res.snapshot.descriptor.rowCount,
				columns: res.snapshot.descriptor.columns,
				threatsDetected,
			},
		});
		return;
	}

	if (msg.type === "SEARCH_PAGE") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		if (!isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "SEARCH_PAGE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: { total: 0, rows: [] },
			});
			return;
		}
		const source = msg.source === "verified" ? "verified" : "raw";
		const query = String(msg.query ?? "");
		const offset = Math.max(0, Number(msg.offset ?? 0));
		const limit = Math.min(200, Math.max(1, Number(msg.limit ?? 100)));

		if (columnarMode && columnarSession) {
			const data = await columnarSession.searchColumnarPage(
				source,
				query,
				offset,
				limit,
				columnarVerifiedManifest?.columns,
			);
			self.postMessage({
				type: "SEARCH_PAGE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data,
			});
			return;
		}

		const run =
			source === "verified" && typeof msg.runId === "string"
				? scheduler.getVerifiedRun(msg.runId)
				: source === "verified"
					? scheduler.getLatestVerifiedRun()
					: null;
		const snap = scheduler.getSnapshot();
		const cols =
			source === "verified" && run
				? run.manifest.columns
				: (snap?.descriptor.columns ?? []);
		const allRows =
			source === "verified" && run ? run.rows : (snap?.rows ?? []);
		const needle = query.trim().toLowerCase();
		const filtered = needle
			? allRows.filter((row) =>
					cols.some((c) =>
						canonicalCellDisplay(row.cells[c.columnId])
							.toLowerCase()
							.includes(needle),
					),
				)
			: allRows;
		const slice = filtered.slice(offset, offset + limit);
		self.postMessage({
			type: "SEARCH_PAGE_RESULT",
			requestId,
			generation,
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: {
				total: filtered.length,
				rows: rowsToSamples(
					slice,
					cols.map((c) => c.columnId),
				),
			},
		});
		return;
	}

	// Raw data page viewer with optional click-to-filter rids (Stage 1)
	if (msg.type === "RAW_PAGE") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		if (!isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "RAW_PAGE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: { total: 0, rows: [] },
			});
			return;
		}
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
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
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
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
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
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: { total: sourceRows.length, rows: rowsToSamples(slice, colIds) },
		});
		return;
	}

	// Verified clean rows & aggregate views (Stage 3)
	if (msg.type === "VERIFIED_PAGE") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		if (!isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "VERIFIED_PAGE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: { total: 0, rows: [], aggregateViews: {} },
			});
			return;
		}
		const runId = String(msg.runId ?? "");
		const offset = Math.max(0, Number(msg.offset ?? 0));
		const limit = Math.min(200, Math.max(1, Number(msg.limit ?? 50)));

		if (columnarMode && columnarSession) {
			if (columnarVerifiedManifest?.runId !== runId) {
				self.postMessage({
					type: "VERIFIED_PAGE_RESULT",
					requestId,
					generation,
					epoch: wsKey?.epoch,
					revision: wsKey?.revision,
					data: { total: 0, rows: [], aggregateViews: {} },
				});
				return;
			}
			const cols = columnarVerifiedManifest.columns;
			const page = await columnarSession.getPagedWorkingRows(
				offset,
				limit,
				cols,
			);
			self.postMessage({
				type: "VERIFIED_PAGE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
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
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: { total: 0, rows: [], aggregateViews: {} },
			});
			return;
		}
		const colIds = run.manifest.columns.map((c) => c.columnId);
		self.postMessage({
			type: "VERIFIED_PAGE_RESULT",
			requestId,
			generation,
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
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
		const wsKey = getCurrentWorkspaceKey();
		const fullPlan = msg.plan as Plan | undefined;
		const policy = msg.policy as PolicySnapshot | undefined;
		const targetNodeId =
			typeof msg.targetNodeId === "string" ? msg.targetNodeId : "source_raw";

		if (!fullPlan || !policy || !isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "PREVIEW_NODE_BUNDLE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}

		if (columnarMode && columnarSession) {
			const bundle = await columnarSession.buildColumnarNodeBundle(
				fullPlan,
				policy,
				targetNodeId,
				columnarDraftSeq,
			);
			self.postMessage({
				type: "PREVIEW_NODE_BUNDLE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: bundle,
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
			activeReferenceTable,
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
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: res.ok ? res.bundle : null,
		});
		return;
	}

	// Step-by-step intermediate data inspection (KNIME / n8n style: inspect data right after ANY node)
	if (msg.type === "PREVIEW_AT_NODE") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		const fullPlan = msg.plan as Plan | undefined;
		const policy = msg.policy as PolicySnapshot | undefined;
		const targetStepId =
			typeof msg.targetStepId === "string" ? msg.targetStepId : "source_raw";

		if (!fullPlan || !policy || !isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "PREVIEW_AT_NODE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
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
			const exec = await columnarSession.executePlanSql(
				partialPlan,
				policy,
				columnarDraftSeq,
			);
			self.postMessage({
				type: "PREVIEW_AT_NODE_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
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
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}

		const prev = buildPreviewReport(
			snap,
			partialPlan,
			policy,
			0,
			undefined,
			activeReferenceTable,
		);
		self.postMessage({
			type: "PREVIEW_AT_NODE_RESULT",
			requestId,
			generation,
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: prev.ok ? prev.report : null,
		});
		return;
	}

	// Real Adaptive Coverage + Privacy-Safe AI Consent Payload built directly on Worker snapshot rows
	if (msg.type === "BUILD_AI_CONSENT") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		if (!isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "BUILD_AI_CONSENT_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}
		const language = (msg.language === "en" ? "en" : "vi") as "vi" | "en";
		const rawGoals = Array.isArray(msg.goals) ? msg.goals : [];
		const goals: AiGoalEnum[] = [];
		for (const g of rawGoals) {
			const parsedGoal = AiGoalEnumSchema.safeParse(g);
			if (parsedGoal.success && !goals.includes(parsedGoal.data)) {
				goals.push(parsedGoal.data);
			}
		}
		if (goals.length === 0) goals.push("general_cleaning");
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
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}

		const sampleRows =
			columnarMode && columnarSession
				? await columnarSession.readRawSampleCanonicalRows(10_000)
				: (snap?.rows ?? []);

		const includeCategorySampleFor: Record<string, RegisteredPublicCatalog> =
			{};
		for (const cid of includeCategoryColumns) {
			includeCategorySampleFor[cid] = DEFAULT_PUBLIC_STATUS_CATALOG;
		}

		const built = buildConsentPlanPayload({
			language,
			goals: goals.slice(0, 8),
			columns: desc.columns,
			rows: sampleRows,
			includeCategorySampleFor,
		});
		self.postMessage({
			type: "BUILD_AI_CONSENT_RESULT",
			requestId,
			generation,
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: built,
		});
		return;
	}

	if (msg.type === "BUILD_DASHBOARD_AI_CONSENT") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		const runId = String(msg.runId ?? "");
		const language = (msg.language === "en" ? "en" : "vi") as "vi" | "en";
		const planSteps = Array.isArray(msg.planSteps)
			? (msg.planSteps as Plan["steps"])
			: [];

		const verifiedManifest = columnarMode
			? columnarVerifiedManifest
			: scheduler.getVerifiedRun(runId)?.manifest;
		if (
			!isAuxRequestCurrent(msg) ||
			!verifiedManifest ||
			verifiedManifest.runId !== runId
		) {
			self.postMessage({
				type: "BUILD_DASHBOARD_AI_CONSENT_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}

		const rows =
			columnarMode && columnarSession
				? await columnarSession.readSampleCanonicalRows(
						COLUMNAR_CHART_ROW_LIMIT,
						verifiedManifest.columns,
					)
				: (scheduler.getVerifiedRun(runId)?.rows ?? []);

		const built = buildConsentDashboardPayload({
			language,
			columns: verifiedManifest.columns,
			rows,
			planSteps,
		});
		const fallbackSpecs = buildLocalFallbackDashboardSpecs({
			columns: verifiedManifest.columns,
			multiValueGenreColumnIds: built.multiValueGenreColumnIds,
		});
		self.postMessage({
			type: "BUILD_DASHBOARD_AI_CONSENT_RESULT",
			requestId,
			generation,
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: {
				...built,
				runId: verifiedManifest.runId,
				planDigest: verifiedManifest.planDigest,
				policyDigest: verifiedManifest.policyDigest,
				fallbackSpecs,
			},
		});
		return;
	}

	// Outlier summary for ANY selected numeric column
	if (msg.type === "OUTLIER_SUMMARY") {
		const requestId = String(msg.requestId ?? "");
		const wsKey = getCurrentWorkspaceKey();
		if (!isAuxRequestCurrent(msg)) {
			self.postMessage({
				type: "OUTLIER_SUMMARY_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				data: null,
			});
			return;
		}
		const columnId = String(msg.columnId ?? "");
		if (columnarMode && columnarSession) {
			const data = await columnarSession.getOutlierSummary(columnId);
			self.postMessage({
				type: "OUTLIER_SUMMARY_RESULT",
				requestId,
				generation,
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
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
				epoch: wsKey?.epoch,
				revision: wsKey?.revision,
				error: createFault({
					code: "STALE_REQUEST",
					reason: "no_snapshot_loaded",
					phase: "PROFILE",
				}),
			});
			return;
		}
		let targetRows = snap.rows;
		const latestPreview = scheduler.getLatestPreview();
		if (latestPreview && latestPreview.plan.steps.some((s) => s.enabled)) {
			try {
				let state: StageState = {
					columns: snap.descriptor.columns.map((c) => ({ ...c })),
					rows: snap.rows,
					aggregateViews: {},
					...(activeReferenceTable
						? { referenceTable: activeReferenceTable }
						: {}),
				};
				for (const step of latestPreview.plan.steps) {
					if (!step.enabled) continue;
					state = executePlanStep(state, step, latestPreview.policy).nextState;
				}
				targetRows = state.rows;
			} catch {
				targetRows = snap.rows;
			}
		} else {
			const latestRun = scheduler.getLatestVerifiedRun();
			if (latestRun) {
				targetRows = latestRun.rows;
			}
		}

		const vals: (number | null)[] = [];
		const sortedFinite: number[] = [];
		let unknownCount = 0;
		for (const row of targetRows) {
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
			epoch: wsKey?.epoch,
			revision: wsKey?.revision,
			data: { summary, sortedFinite, unknownCount },
		});
		return;
	}

	// Standard RequestEnvelope handling with large-CSV DuckDB-WASM columnar streaming routing
	const op = String(msg.op ?? "");
	const payload = (msg.payload as Record<string, unknown> | undefined) ?? {};

	if (op === "RESET") {
		if (columnarSession) {
			await columnarSession.reset();
			columnarSession.setReferenceTable(activeReferenceTable);
		}
		pinnedPrefixCache.clear();
		columnarMode = false;
		clearColumnarState();
		const response = await scheduler.handleRawRequest(msg);
		self.postMessage(response);
		return;
	}

	if (op === "IMPORT") {
		pinnedPrefixCache.clear();
		clearColumnarState();
		const file = payload.file instanceof File ? payload.file : null;
		const format = String(payload.format ?? "csv");
		const options =
			(payload.options as Record<string, unknown> | undefined) ?? {};

		if (file) {
			const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
			const archive =
				/\.zip$/i.test(file.name.trim()) ||
				(head[0] === 80 &&
					head[1] === 75 &&
					[3, 5, 7].includes(head[2] ?? 0) &&
					format !== "xlsx");
			let empty = !file.size;
			if (!archive && ["csv", "tsv", "text"].includes(format)) {
				empty = true;
				for (let at = 0; at < file.size; at += 262144) {
					const text = await file.slice(at, at + 262144).text();
					if (/[^\s\p{P}\p{Cf}\uFFFD|]/u.test(text)) {
						empty = false;
						break;
					}
				}
			}
			if (archive || empty) {
				self.postMessage({
					v: 1,
					requestId: String(msg.requestId ?? ""),
					generation,
					epoch: Number(msg.epoch ?? 1),
					status: "ERROR",
					error: createFault({
						code: archive ? "INPUT_UNSUPPORTED" : "EMPTY_TABLE",
						family: archive ? "IMP01" : "IMP03",
						reason: archive ? "zip_forbidden" : "punctuation_or_blank",
						phase: "IMPORT",
					}),
				});
				return;
			}
		}
		if (file && format === "parquet") {
			if (!columnarSession) columnarSession = new DuckDbColumnarSession();
			columnarSession.setReferenceTable(activeReferenceTable);
			columnarMode = true;
			const epoch = Number(msg.epoch ?? 1);
			const res = await columnarSession.importParquetFile(file, {
				generation,
				epoch,
			});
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

		if (
			file &&
			(format === "json" || format === "ndjson") &&
			file.size >= BUDGET_LIMITS.columnarThresholdBytes
		) {
			if (!columnarSession) columnarSession = new DuckDbColumnarSession();
			columnarSession.setReferenceTable(activeReferenceTable);
			const epoch = Number(msg.epoch ?? 1);
			const res = await columnarSession.importJsonOrNdjsonFile(file, format, {
				generation,
				epoch,
			});
			if (res.kind === "ok") {
				columnarMode = true;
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
			// "fallback_js": fall through to canonical JS importer for nested structures
		}

		const isDelimitedText = format === "csv" || format === "tsv";
		let canonicalResponse:
			| Awaited<ReturnType<typeof scheduler.handleRawRequest>>
			| undefined;
		let preReadCsvBytes: Uint8Array | null = null;
		let fastColumnarCsv = false;
		if (
			file &&
			isDelimitedText &&
			file.size < BUDGET_LIMITS.columnarThresholdBytes
		) {
			preReadCsvBytes = new Uint8Array(await file.arrayBuffer());
			const headerRows =
				options.hasHeader === false
					? 0
					: Number(options.headerRowIndex ?? 0) + 1;
			const fastCount = countCsvRecordsFast(
				preReadCsvBytes,
				BUDGET_LIMITS.columnarThresholdRows + headerRows + 1,
			);
			if (fastCount - headerRows >= BUDGET_LIMITS.columnarThresholdRows) {
				fastColumnarCsv = true;
			} else {
				canonicalResponse = await scheduler.handleRawRequest({
					...msg,
					payload: {
						filename: file.name,
						format,
						bytes: preReadCsvBytes,
						options,
					},
				});
			}
		}
		const shouldRouteColumnar =
			file &&
			isDelimitedText &&
			(file.size >= BUDGET_LIMITS.columnarThresholdBytes ||
				fastColumnarCsv ||
				(canonicalResponse?.status === "OK" &&
					(scheduler.getSnapshot()?.descriptor.rowCount ?? 0) >=
						BUDGET_LIMITS.columnarThresholdRows));
		if (shouldRouteColumnar) {
			if (
				file.size <= BUDGET_LIMITS.maxCsvBytes &&
				options.hasHeader === undefined &&
				options.headerRowIndex === undefined
			) {
				const prefix = preReadCsvBytes
					? preReadCsvBytes.subarray(
							0,
							Math.min(preReadCsvBytes.byteLength, 65536),
						)
					: new Uint8Array(await file.slice(0, 65536).arrayBuffer());
				const end = prefix.lastIndexOf(10);
				if (end > 0) {
					const layout = importCsvBytes(
						prefix.subarray(0, end),
						format === "tsv" && !options.delimiter ? { delimiter: "\t" } : {},
						{ generation, epoch: Number(msg.epoch ?? 1) },
					);
					if (
						layout.kind === "needs_input" &&
						layout.fault.family === "IMP07"
					) {
						self.postMessage({
							v: 1,
							requestId: String(msg.requestId ?? ""),
							generation,
							epoch: Number(msg.epoch ?? 1),
							status: "NEEDS_INPUT",
							data: { fault: layout.fault, candidates: layout.candidates },
						});
						return;
					}
				}
			}

			if (!columnarSession) columnarSession = new DuckDbColumnarSession();
			columnarSession.setReferenceTable(activeReferenceTable);
			columnarMode = true;
			const epoch = Number(msg.epoch ?? 1);
			const res = await columnarSession.importCsvFile(
				file,
				{
					preReadBytes: preReadCsvBytes ?? undefined,
					delimiter:
						(options.delimiter as "," | ";" | "\t" | undefined) ??
						(format === "tsv" ? "\t" : undefined),
					hasHeader: options.hasHeader as boolean | undefined,
					headerRowIndex: options.headerRowIndex as number | undefined,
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
		if (canonicalResponse) {
			self.postMessage(canonicalResponse);
			return;
		}
		if (file && !(payload.bytes instanceof Uint8Array)) {
			const buf = await file.arrayBuffer();
			const nextMsg = {
				...msg,
				payload: {
					filename: file.name,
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

		const send = (status: "OK" | "ERROR", dataOrError: unknown) => {
			const msgOut = {
				v: 1,
				requestId,
				generation,
				epoch,
				revision,
				status,
				...(status === "OK" ? { data: dataOrError } : { error: dataOrError }),
			};
			const transfer =
				status === "OK" ? transferableForExportData(dataOrError) : [];
			self.postMessage(msgOut, transfer);
		};
		const reject = (
			code: Parameters<typeof createFault>[0]["code"],
			reason: string,
		) =>
			send(
				"ERROR",
				createFault({ code, reason, phase: op, correlationId: requestId }),
			);
		if (
			Number(msg.generation) !== generation ||
			epoch !== desc?.workspaceKey.epoch ||
			msg.revision !== revision
		) {
			reject("STALE_REQUEST", "columnar_workspace_mismatch");
			return;
		}
		const job = { requestId, op, cancelled: false, committing: false };
		if (op === "PREVIEW" || op === "RUN" || op === "EXPORT") columnarJob = job;
		const checkCancelled = () => {
			if (job.cancelled) throw cancelledJob;
		};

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
			columnarDraftSeq = Math.max(
				columnarDraftSeq,
				Number(payload.draftSeq ?? 0),
			);
			clearColumnarDraft();
			pinnedPrefixCache.clear();
			await columnarSession.invalidateDraftCache();
			send("OK", { draftSeq: columnarDraftSeq });
			return;
		}

		if (op === "PREVIEW") {
			const policy = payload.policy as PolicySnapshot;
			const draftSeq = Number(payload.draftSeq ?? 0);
			if (!desc || draftSeq !== columnarDraftSeq) {
				reject("STALE_REQUEST", "columnar_draft_mismatch");
				return;
			}
			clearColumnarDraft();
			const plan = payload.plan as Plan;
			const validated = validateAndNormalizePlan(plan, desc.columns, policy);
			if (!validated.ok) {
				send("ERROR", validated.fault);
				return;
			}
			const res = await columnarSession.executePlanSql(
				plan,
				policy,
				draftSeq,
				checkCancelled,
			);
			checkCancelled();
			columnarPreview = res.report;
			columnarLastPlan = plan;
			columnarLastPolicy = policy;
			send("OK", res.report);
			return;
		}

		if (op === "APPROVE") {
			const preview = columnarPreview;
			if (
				!preview ||
				preview.previewId !== payload.previewId ||
				preview.draftSeq !== payload.draftSeq ||
				preview.planDigest !== payload.planDigest ||
				preview.policyDigest !== payload.policyDigest
			) {
				reject("STALE_APPROVAL", "preview_or_digest_mismatch");
				return;
			}
			if (preview.requiresEmptyConfirm && payload.confirmEmpty !== true) {
				reject("MISSING_BINDING", "confirm_empty_required");
				return;
			}
			const issuedAtMs = Date.now();
			columnarApproval = {
				approvalId: `apr-col-${requestId}`,
				workspaceKey: preview.workspaceKey,
				draftSeq: preview.draftSeq,
				previewId: preview.previewId,
				planDigest: preview.planDigest,
				policyDigest: preview.policyDigest,
				confirmEmpty: Boolean(payload.confirmEmpty),
				issuedAtMs,
				expiresAtMs: issuedAtMs + BUDGET_LIMITS.approvalTtlMs,
				consumed: false,
			};
			send("OK", columnarApproval);
			return;
		}

		if (op === "RUN") {
			const grant = columnarApproval;
			if (
				!desc ||
				!columnarLastPlan ||
				!columnarLastPolicy ||
				!grant ||
				grant.approvalId !== payload.approvalId ||
				grant.draftSeq !== payload.draftSeq ||
				grant.planDigest !== payload.planDigest ||
				grant.policyDigest !== payload.policyDigest ||
				grant.expiresAtMs <= Date.now()
			) {
				reject("STALE_APPROVAL", "approval_invalid_or_expired");
				return;
			}
			columnarApproval = null;
			columnarRunCount += 1;
			try {
				const exec = await columnarSession.executePlanSql(
					columnarLastPlan,
					columnarLastPolicy,
					grant.draftSeq,
					checkCancelled,
					async (prefix, metadata, input) => {
						const policy = columnarLastPolicy;
						if (!policy) throw new Error("COLUMNAR_POLICY_MISSING");
						const fault = await columnarSession
							?.verifyWorkingTable(
								prefix,
								policy,
								metadata,
								checkCancelled,
								input,
							)
							.catch((error: unknown) => {
								if (error === cancelledJob) throw error;
								return createFault({
									code: "UNVERIFIABLE",
									phase: "VERIFY",
									reason: "stage_readback_failed",
								});
							});
						if (fault) throw fault;
					},
				);
				checkCancelled();
				const profRaw = await columnarSession.profile(columnarLastPolicy);
				const profAfter = await columnarSession.profileWorkingTable(
					columnarLastPolicy,
					exec.report.columns,
					exec.verifiedRowCount,
				);
				checkCancelled();
				job.committing = true;
				await columnarSession.publishVerifiedTable();
				columnarAggregateViews = exec.aggregateViews;
				columnarVerifiedPlan = {
					plan: columnarLastPlan,
					policy: columnarLastPolicy,
				};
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
					availableFormats: ["csv", "xlsx", "json", "html", "parquet"],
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
			} catch (error) {
				const fault = FaultSchema.safeParse(error);
				if (!fault.success) throw error;
				send("ERROR", fault.data);
			} finally {
				await columnarSession.discardWorkingTable().catch(() => undefined);
			}

			return;
		}

		if (op === "VIEW") {
			if (
				!columnarVerifiedManifest ||
				payload.runId !== columnarVerifiedManifest.runId
			) {
				reject("STALE_REQUEST", "unverified_or_missing_run");
				return;
			}
			const filter = payload.viewFilter as ViewFilterSpec | undefined;
			const genreAttr =
				payload.genreAttribution === "equal_split" ||
				payload.genreAttribution === "primary"
					? payload.genreAttribution
					: "none";
			let series: ReturnType<typeof buildDashboardSeries>;
			if (genreAttr === "none") {
				series = await columnarSession.buildColumnarChartSeries(
					columnarVerifiedManifest.columns,
					columnarVerifiedManifest.verifiedRowCount,
					{
						family: payload.family as ChartFamily,
						xColumnId: String(payload.xColumnId ?? "c1"),
						yColumnId:
							typeof payload.yColumnId === "string"
								? payload.yColumnId
								: undefined,
						seriesColumnId:
							typeof payload.seriesColumnId === "string"
								? payload.seriesColumnId
								: undefined,
						aggregation:
							(payload.aggregation as "sum" | "mean" | "count") ?? "sum",
						topN: typeof payload.topN === "number" ? payload.topN : undefined,
						viewFilter: filter,
					},
					checkCancelled,
				);
			} else {
				const fields = new Set([
					payload.xColumnId,
					payload.yColumnId,
					payload.seriesColumnId,
					filter?.columnId,
				]);
				const movieIdColumnId = movieIdColumn(columnarVerifiedManifest.columns);
				fields.add(movieIdColumnId);
				const chartRows = await columnarSession.readVerifiedChartRows(
					columnarVerifiedManifest.columns.filter((column) =>
						fields.has(column.columnId),
					),
					columnarVerifiedManifest.verifiedRowCount,
					checkCancelled,
				);
				series = buildDashboardSeries(chartRows, {
					movieIdColumnId,
					family: payload.family as ChartFamily,
					xColumnId: String(payload.xColumnId ?? "c1"),
					yColumnId:
						typeof payload.yColumnId === "string"
							? payload.yColumnId
							: undefined,
					seriesColumnId:
						typeof payload.seriesColumnId === "string"
							? payload.seriesColumnId
							: undefined,
					aggregation:
						(payload.aggregation as "sum" | "mean" | "count") ?? "sum",
					genreAttribution: genreAttr,
					genreDelimiter:
						typeof payload.genreDelimiter === "string"
							? payload.genreDelimiter
							: undefined,
					topN: typeof payload.topN === "number" ? payload.topN : undefined,
					viewFilter: filter,
				});
			}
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

		if (op === "EXPORT") {
			const manifest = columnarVerifiedManifest;
			if (!manifest || payload.runId !== manifest.runId) {
				reject("EXPORT_FAILED", "unverified_or_missing_run");
				return;
			}
			const format = payload.format;
			const options = (payload.options ?? {}) as Record<string, unknown>;
			if (format === "csv") {
				if (typeof options.genreStepId === "string") {
					const step =
						columnarVerifiedPlan &&
						verifiedGenreStep(columnarVerifiedPlan.plan, options.genreStepId);
					const cols = manifest.columns.filter(
						(c) => c.columnId === step?.source,
					);
					if (!step || !cols.length) {
						reject("EXPORT_FAILED", "genre_source_unavailable");
						return;
					}
					const rows = await columnarSession.readVerifiedChartRows(
						cols,
						manifest.verifiedRowCount,
						checkCancelled,
					);
					send("OK", exportGenreRelation(rows, step.source, step.key));
					return;
				}
				const stepId = options.rejectedStepId;
				const verified = columnarVerifiedPlan;
				const expected =
					typeof stepId === "string"
						? manifest.stepEffects.find((effect) => effect.stepId === stepId)
								?.removedRowCount
						: manifest.verifiedRowCount;
				const exp =
					typeof stepId === "string" && verified
						? await columnarSession.exportRejectedRows(
								verified.plan,
								verified.policy,
								stepId,
								checkCancelled,
							)
						: await columnarSession.exportWorkingTableCsvBytes(
								options.formulaEscape !== false,
								manifest.columns,
								"verified_table",
								checkCancelled,
							);
				checkCancelled();
				if (exp.writtenDataRows !== expected) {
					reject("EXPORT_FAILED", "export_row_count_mismatch");
					return;
				}
				send("OK", { format, ...exp });
				return;
			}
			if (format === "xlsx") {
				const { createVerifiedXlsxWriter } = await import(
					"../views/export-xlsx.ts"
				);
				checkCancelled();
				const writer = createVerifiedXlsxWriter(manifest);
				let afterRid = 0;
				for (let written = 0; written < manifest.verifiedRowCount; ) {
					checkCancelled();
					const rows = await columnarSession.readSampleCanonicalRows(
						10_000,
						manifest.columns,
						afterRid,
					);
					const lastRow = rows.at(-1);
					if (!lastRow) break;
					writer.append(rows);
					afterRid = lastRow.rid;
					written += rows.length;
				}
				checkCancelled();
				const result = writer.finish();
				send(
					result.ok ? "OK" : "ERROR",
					result.ok ? result.artifact : result.fault,
				);
				return;
			}
			if (format === "json") {
				const writer = createVerifiedJsonWriter(manifest);
				let afterRid = 0;
				for (let written = 0; written < manifest.verifiedRowCount; ) {
					checkCancelled();
					const rows = await columnarSession.readSampleCanonicalRows(
						10_000,
						manifest.columns,
						afterRid,
					);
					const lastRow = rows.at(-1);
					if (!lastRow) break;
					writer.append(rows);
					afterRid = lastRow.rid;
					written += rows.length;
				}
				checkCancelled();
				const result = writer.finish();
				send(
					result.ok ? "OK" : "ERROR",
					result.ok ? result.artifact : result.fault,
				);
				return;
			}
			if (format === "parquet") {
				const exp = await columnarSession.exportVerifiedTableParquetBytes(
					manifest.columns,
					"verified_table",
					checkCancelled,
				);
				checkCancelled();
				if (exp.writtenDataRows !== manifest.verifiedRowCount) {
					reject("EXPORT_FAILED", "export_row_count_mismatch");
					return;
				}
				send("OK", { format: "parquet", ...exp });
				return;
			}
			if (format !== "html") {
				reject("EXPORT_FAILED", "unsupported_export_format");
				return;
			}
			const rows = await columnarSession.readSampleCanonicalRows(
				BUDGET_LIMITS.maxPreviewRows,
				manifest.columns,
			);
			const rawChartSpecs = Array.isArray(options.charts)
				? (options.charts as {
						title: string;
						reasonCode?: string;
						origin?: "primary" | "fallback" | "local_fallback" | "manual";
						family: ChartFamily;
						xColumnId: string;
						yColumnId?: string;
						seriesColumnId?: string;
						aggregation?: "sum" | "mean" | "count";
						genreAttribution?: "none" | "equal_split" | "primary";
						genreDelimiter?: string;
						topN?: number;
					}[])
				: [];
			const fields = new Set(
				rawChartSpecs.flatMap((spec) => [
					spec.xColumnId,
					spec.yColumnId,
					spec.seriesColumnId,
				]),
			);
			const movieIdColumnId = movieIdColumn(manifest.columns);
			fields.add(movieIdColumnId);
			const chartRows = rawChartSpecs.length
				? await columnarSession.readVerifiedChartRows(
						manifest.columns.filter((column) => fields.has(column.columnId)),
						manifest.verifiedRowCount,
						checkCancelled,
					)
				: [];
			const charts = rawChartSpecs.map((spec) => ({
				title: spec.title,
				reasonCode: spec.reasonCode,
				origin: spec.origin,
				series: buildDashboardSeries(chartRows, {
					movieIdColumnId,
					family: spec.family,
					xColumnId: spec.xColumnId,
					yColumnId: spec.yColumnId,
					seriesColumnId: spec.seriesColumnId,
					aggregation: spec.aggregation,
					genreAttribution: spec.genreAttribution,
					genreDelimiter: spec.genreDelimiter,
					topN: spec.topN,
				}),
			}));
			checkCancelled();
			send("OK", exportVerifiedHtml(manifest, rows, { charts }).artifact);
			return;
		}
	}

	if (op === "EXPORT" && payload.format === "parquet") {
		const wsKey = scheduler.getWorkspaceKey();
		const runId = String(payload.runId ?? "");
		const run = scheduler.getVerifiedRun(runId);
		if (
			Number(msg.generation) !== generation ||
			!wsKey ||
			Number(msg.epoch) !== wsKey.epoch ||
			msg.revision !== wsKey.revision ||
			!run
		) {
			self.postMessage({
				v: 1,
				requestId: String(msg.requestId ?? ""),
				generation,
				epoch: Number(msg.epoch ?? 0),
				revision: wsKey?.revision,
				status: "ERROR",
				error: createFault({
					code: "EXPORT_FAILED",
					reason: "unverified_or_missing_run",
					phase: "EXPORT",
				}),
			});
			return;
		}
		if (!columnarSession) columnarSession = new DuckDbColumnarSession();
		const exp = await columnarSession.exportCanonicalRowsParquetBytes(
			run.manifest.columns,
			run.rows,
		);
		const data = { format: "parquet", ...exp };
		self.postMessage(
			{
				v: 1,
				requestId: String(msg.requestId ?? ""),
				generation,
				epoch: wsKey.epoch,
				revision: wsKey.revision,
				status: "OK",
				data,
			},
			transferableForExportData(data),
		);
		return;
	}

	if (op === "INVALIDATE_DRAFT") {
		pinnedPrefixCache.clear();
	}
	const response = await scheduler.handleRawRequest(msg);
	const transfer =
		op === "EXPORT" && response.status === "OK"
			? transferableForExportData(response.data)
			: [];
	self.postMessage(response, transfer);
}
