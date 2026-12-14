import {
	type AiGoalEnum,
	BUDGET_LIMITS,
	type ColumnDescriptor,
	createFault,
	type ExportChartSpecLocal,
	type FinalEnvelope,
	type OutlierSummary,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type PrivacySafeDashboardPayload,
	type PrivacySafePlanPayload,
	type StepEffectSummary,
	type WorkerCommandOp,
} from "../domain/index.ts";
import DataFlowWorker from "./dataflow.worker.ts?worker";

export interface NodeBundleData {
	targetNodeId: string;
	inputColumns: ColumnDescriptor[];
	inputRowCount: number;
	inputSampleRows: PreviewRowSample[];
	outputColumns: ColumnDescriptor[];
	outputRowCount: number;
	outputSampleRows: PreviewRowSample[];
	rejectedColumns: ColumnDescriptor[];
	rejectedTotalCount: number;
	rejectedSampleRows: PreviewRowSample[];
	rejectedReason: "filtered_out" | "duplicate_removed" | "none";
	stepEffect?: StepEffectSummary;
	pinnedCacheHit?: boolean;
}

interface PendingRequest {
	generation: number;
	resolve: (env: FinalEnvelope) => void;
}

export interface RawPageData {
	total: number;
	rows: PreviewRowSample[];
}

export interface VerifiedPageData {
	total: number;
	rows: PreviewRowSample[];
	aggregateViews: Record<
		string,
		{
			stepId: string;
			columns: string[];
			rows: Record<string, string | number | null>[];
		}
	>;
}

export interface BuiltAiConsentData {
	payload: PrivacySafePlanPayload;
	aliasToColumnId: Record<string, string>;
	payloadDigest: string;
	byteLength: number;
}

export interface BuiltDashboardAiConsentData {
	payload: PrivacySafeDashboardPayload;
	aliasToColumnId: Record<string, string>;
	multiValueGenreColumnIds: string[];
	payloadDigest: string;
	byteLength: number;
	runId: string;
	planDigest: string;
	policyDigest: string;
	fallbackSpecs: ExportChartSpecLocal[];
}

/**
 * Main-thread Web Worker client managing generation, epoch, revision, stale drop,
 * and 2-second CANCEL watchdog termination per docs/algorithms/error-handling.md (T12, T18, T19).
 */
export class DataFlowWorkerClient {
	private worker: Worker | null = null;
	private generation = 0;
	private epoch = 0;
	private revision: string | undefined;
	private draftSeq = 0;
	private reqSeq = 0;
	private readonly pending = new Map<string, PendingRequest>();
	private readonly pendingAux = new Map<
		string,
		{
			generation: number;
			epoch: number;
			revision?: string;
			resolve: (data: unknown) => void;
		}
	>();

	constructor() {
		this.spawnWorker();
	}

	getState() {
		return {
			generation: this.generation,
			epoch: this.epoch,
			revision: this.revision,
			draftSeq: this.draftSeq,
		};
	}

	private spawnWorker(): void {
		if (this.worker) {
			this.worker.terminate();
			this.worker = null;
		}
		this.generation += 1;
		this.epoch = 0;
		this.revision = undefined;
		this.draftSeq = 0;

		for (const [reqId, p] of this.pending.entries()) {
			p.resolve({
				v: 1,
				requestId: reqId,
				generation: p.generation,
				epoch: this.epoch,
				status: "ERROR",
				error: createFault({
					code: "WORKER_LOST",
					reason: "worker_reinitialized",
					phase: "WORKER",
					retryKind: "reinitialize",
				}),
			});
		}
		this.pending.clear();
		for (const entry of this.pendingAux.values()) {
			entry.resolve(null);
		}
		this.pendingAux.clear();

		const gen = this.generation;
		const host = globalThis as typeof globalThis & {
			__dataFlowStartup?: Worker;
		};
		const worker = host.__dataFlowStartup ?? new DataFlowWorker();
		delete host.__dataFlowStartup;

		worker.onmessage = (event: MessageEvent) => {
			const data = event.data as Record<string, unknown> | null;
			if (!data || typeof data !== "object") return;
			if (data.type === "READY") return;

			if (
				data.type === "OUTLIER_SUMMARY_RESULT" ||
				data.type === "RAW_PAGE_RESULT" ||
				data.type === "VERIFIED_PAGE_RESULT" ||
				data.type === "BUILD_AI_CONSENT_RESULT" ||
				data.type === "BUILD_DASHBOARD_AI_CONSENT_RESULT" ||
				data.type === "PREVIEW_AT_NODE_RESULT" ||
				data.type === "PREVIEW_NODE_BUNDLE_RESULT"
			) {
				const rid = String(data.requestId ?? "");
				const entry = this.pendingAux.get(rid);
				if (entry) {
					this.pendingAux.delete(rid);
					const staleGen =
						typeof data.generation === "number" &&
						data.generation !== this.generation;
					const staleEpoch =
						typeof data.epoch === "number" && data.epoch !== this.epoch;
					const staleRevision =
						typeof data.revision === "string" &&
						this.revision !== undefined &&
						data.revision !== this.revision;
					if (
						staleGen ||
						staleEpoch ||
						staleRevision ||
						entry.generation !== this.generation ||
						entry.epoch !== this.epoch ||
						entry.revision !== this.revision
					) {
						entry.resolve(null);
					} else {
						entry.resolve(data.data ?? null);
					}
				}
				return;
			}

			const env = data as unknown as FinalEnvelope;
			const entry = this.pending.get(env.requestId);
			if (!entry) return;
			this.pending.delete(env.requestId);

			if (env.generation !== this.generation) return;

			if (env.status === "OK") {
				if (env.revision) this.revision = env.revision;
				if (env.epoch > this.epoch) this.epoch = env.epoch;
			}
			entry.resolve(env);
		};

		worker.onerror = () => {
			if (gen === this.generation) {
				this.spawnWorker();
			}
		};

		this.worker = worker;
		worker.postMessage({
			type: "INIT_GENERATION",
			generation: this.generation,
		});
	}

	send(
		op: WorkerCommandOp,
		payload: Record<string, unknown> = {},
	): Promise<FinalEnvelope> {
		if (!this.worker) this.spawnWorker();
		const worker = this.worker;
		if (!worker) {
			return Promise.resolve({
				v: 1,
				requestId: "err",
				generation: this.generation,
				epoch: this.epoch,
				status: "ERROR",
				error: createFault({
					code: "BROWSER_UNSUPPORTED",
					reason: "worker_creation_failed",
					phase: op,
				}),
			});
		}

		this.reqSeq += 1;
		const requestId = `req-${this.generation}-${this.reqSeq}`;

		let targetEpoch = this.epoch;
		let finalPayload = payload;
		if (op === "IMPORT") {
			targetEpoch = this.epoch + 1;
			this.epoch = targetEpoch;
			this.revision = undefined;
			this.draftSeq = 0;
		} else if (op === "RESET") {
			targetEpoch = this.epoch + 1;
			this.epoch = targetEpoch;
			this.revision = undefined;
			this.draftSeq = 0;
			finalPayload = { ...payload, nextEpoch: targetEpoch };
		} else if (op === "INVALIDATE_DRAFT") {
			this.draftSeq += 1;
			finalPayload = { ...payload, draftSeq: this.draftSeq };
		}

		const envelope = {
			v: 1 as const,
			requestId,
			generation: this.generation,
			epoch: targetEpoch,
			...(op !== "IMPORT" && op !== "RESET" && this.revision
				? { revision: this.revision }
				: {}),
			op,
			payload: finalPayload,
		};

		return new Promise((resolve) => {
			this.pending.set(requestId, { generation: this.generation, resolve });
			worker.postMessage(envelope);
		});
	}

	async cancelWithWatchdog(targetJobId = ""): Promise<void> {
		const cancelPromise = this.send("CANCEL", { targetJobId });
		const timedOut = await Promise.race([
			cancelPromise.then(() => false),
			new Promise<boolean>((resolve) =>
				setTimeout(() => resolve(true), BUDGET_LIMITS.cancelTimeoutMs),
			),
		]);
		if (timedOut) {
			this.spawnWorker();
		}
	}

	private sendAux<T>(
		type: string,
		body: Record<string, unknown>,
	): Promise<T | null> {
		if (!this.worker) return Promise.resolve(null);
		this.reqSeq += 1;
		const requestId = `aux-${this.generation}-${this.reqSeq}`;
		const sentGen = this.generation;
		const sentEpoch = this.epoch;
		const sentRevision = this.revision;
		return new Promise((resolve) => {
			this.pendingAux.set(requestId, {
				generation: sentGen,
				epoch: sentEpoch,
				revision: sentRevision,
				resolve: (val) => resolve(val as T | null),
			});
			this.worker?.postMessage({
				type,
				requestId,
				expectedGeneration: sentGen,
				expectedEpoch: sentEpoch,
				...(sentRevision ? { expectedRevision: sentRevision } : {}),
				...body,
			});
		});
	}

	getOutlierSummary(columnId: string) {
		return this.sendAux<{
			summary: OutlierSummary;
			sortedFinite: number[];
			unknownCount: number;
		}>("OUTLIER_SUMMARY", { columnId });
	}

	getRawPage(offset: number, limit: number, filterRids?: number[]) {
		return this.sendAux<RawPageData>("RAW_PAGE", {
			offset,
			limit,
			...(filterRids ? { filterRids } : {}),
		});
	}

	getVerifiedPage(runId: string, offset: number, limit: number) {
		return this.sendAux<VerifiedPageData>("VERIFIED_PAGE", {
			runId,
			offset,
			limit,
		});
	}

	searchPage(
		source: "raw" | "verified",
		query: string,
		offset = 0,
		limit = 200,
		runId?: string,
	) {
		return this.sendAux<RawPageData>("SEARCH_PAGE", {
			source,
			query,
			offset,
			limit,
			...(runId ? { runId } : {}),
		});
	}

	async loadReferenceTable(file: File) {
		const bytes = new Uint8Array(await file.arrayBuffer());
		return this.sendAux<{
			name: string;
			format: string;
			rowCount: number;
			columns: ColumnDescriptor[];
			threatsDetected: number;
		}>("LOAD_REFERENCE_TABLE", {
			filename: file.name,
			mimeType: file.type,
			bytes,
		});
	}

	buildAiConsentPayload(params: {
		language: "vi" | "en";
		goals: AiGoalEnum[];
		includeCategoryColumns: string[];
	}) {
		return this.sendAux<BuiltAiConsentData>("BUILD_AI_CONSENT", params);
	}

	buildDashboardAiConsentPayload(params: {
		language: "vi" | "en";
		runId: string;
		planSteps: readonly PlanStep[];
	}) {
		return this.sendAux<BuiltDashboardAiConsentData>(
			"BUILD_DASHBOARD_AI_CONSENT",
			params,
		);
	}

	previewAtNode(plan: Plan, policy: PolicySnapshot, targetStepId: string) {
		return this.sendAux<PreviewReport>("PREVIEW_AT_NODE", {
			plan,
			policy,
			targetStepId,
		});
	}

	previewNodeBundle(plan: Plan, policy: PolicySnapshot, targetNodeId: string) {
		return this.sendAux<NodeBundleData>("PREVIEW_NODE_BUNDLE", {
			plan,
			policy,
			targetNodeId,
		});
	}

	dispose(): void {
		if (this.worker) {
			this.worker.terminate();
			this.worker = null;
		}
		this.pending.clear();
		this.pendingAux.clear();
	}
}
