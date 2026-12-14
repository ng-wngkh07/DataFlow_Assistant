import {
	type ApprovalGrant,
	ApproveRequestPayloadSchema,
	BUDGET_LIMITS,
	type CanonicalRow,
	type ColumnDescriptor,
	createFault,
	FaultSchema,
	type FinalEnvelope,
	type Plan,
	type PolicySnapshot,
	type PreviewReport,
	type ProfileReport,
	type RequestEnvelope,
	RequestEnvelopeSchema,
	RunRequestPayloadSchema,
	type SnapshotTable,
	type VerifiedRunManifest,
} from "../domain/index.ts";

export interface ActiveJobToken {
	jobId: string;
	op: string;
	generation: number;
	epoch: number;
	draftSeq?: number;
	cancelled: boolean;
}

export interface StoredVerifiedRun {
	plan?: Plan;
	manifest: VerifiedRunManifest;
	rows: CanonicalRow[];
	rejectedByStep?: Record<
		string,
		{ columns: readonly ColumnDescriptor[]; rows: CanonicalRow[] }
	>;
	aggregateViews: Record<
		string,
		{
			stepId: string;
			columns: string[];
			rows: Record<string, string | number | null>[];
		}
	>;
}

export interface SchedulerHooks {
	onImport?: (
		payload: Record<string, unknown>,
		token: ActiveJobToken,
	) => Promise<
		| { kind: "ok"; snapshot: SnapshotTable }
		| { kind: "needs_input"; data: Record<string, unknown> }
		| { kind: "error"; fault: ReturnType<typeof createFault> }
	>;
	onProfile?: (
		snapshot: SnapshotTable,
		policy: PolicySnapshot,
		token: ActiveJobToken,
	) => Promise<ProfileReport>;
	onPreview?: (
		snapshot: SnapshotTable,
		plan: Plan,
		policy: PolicySnapshot,
		draftSeq: number,
		token: ActiveJobToken,
	) => Promise<PreviewReport>;
	onRun?: (
		snapshot: SnapshotTable,
		plan: Plan,
		policy: PolicySnapshot,
		grant: ApprovalGrant,
		token: ActiveJobToken,
	) => Promise<
		| { kind: "ok"; run: StoredVerifiedRun }
		| { kind: "error"; fault: ReturnType<typeof createFault> }
	>;
	onExport?: (
		run: StoredVerifiedRun,
		format: "csv" | "xlsx" | "json" | "html" | "parquet",
		options: Record<string, unknown>,
		token: ActiveJobToken,
	) => Promise<
		| { kind: "ok"; data: Record<string, unknown> }
		| { kind: "error"; fault: ReturnType<typeof createFault> }
	>;
	onView?: (
		snapshot: SnapshotTable | null,
		run: StoredVerifiedRun | null,
		payload: Record<string, unknown>,
	) => Promise<Record<string, unknown>>;
}

/**
 * Single-job-per-tab lifecycle scheduler per docs/contracts/worker-protocol.md and error-handling.md.
 * Sole writer of workspace state (snapshot, preview, approval grant, verified runs).
 */
export class WorkerScheduler {
	private generation: number;
	private epoch: number;
	private revision: string | undefined;
	private draftSeq = 0;

	private snapshot: SnapshotTable | null = null;
	private latestPreview: {
		report: PreviewReport;
		plan: Plan;
		policy: PolicySnapshot;
	} | null = null;
	private activeGrant: ApprovalGrant | null = null;
	private verifiedRuns = new Map<string, StoredVerifiedRun>();
	private activeHeavyJob: ActiveJobToken | null = null;

	private jobCounter = 0;
	private previewCounter = 0;
	private grantCounter = 0;
	private readonly now: () => number;
	private readonly hooks: SchedulerHooks;

	constructor(options?: {
		generation?: number;
		epoch?: number;
		now?: () => number;
		hooks?: SchedulerHooks;
	}) {
		this.generation = options?.generation ?? 1;
		this.epoch = options?.epoch ?? 0;
		this.now = options?.now ?? (() => Date.now());
		this.hooks = options?.hooks ?? {};
	}

	getWorkspaceKey() {
		return {
			generation: this.generation,
			epoch: this.epoch,
			...(this.revision ? { revision: this.revision } : {}),
		};
	}

	getDraftSeq(): number {
		return this.draftSeq;
	}

	getSnapshot(): SnapshotTable | null {
		return this.snapshot;
	}

	getVerifiedRun(runId: string): StoredVerifiedRun | undefined {
		return this.verifiedRuns.get(runId);
	}

	getLatestPreview() {
		return this.latestPreview;
	}

	getLatestVerifiedRun(): StoredVerifiedRun | null {
		return Array.from(this.verifiedRuns.values()).at(-1) ?? null;
	}

	/**
	 * Direct state seed helper for contract/unit tests and synchronous bootstrap.
	 */
	seedSnapshot(snapshot: SnapshotTable): void {
		this.epoch = snapshot.descriptor.workspaceKey.epoch;
		this.revision = snapshot.descriptor.workspaceKey.revision;
		this.snapshot = snapshot;
		this.latestPreview = null;
		this.activeGrant = null;
		this.verifiedRuns.clear();
	}

	private nextJobId(): string {
		this.jobCounter += 1;
		return `job-${this.generation}-${this.epoch}-${this.jobCounter}`;
	}

	private isJobValidAtPublish(token: ActiveJobToken): boolean {
		if (token.cancelled) return false;
		if (token.generation !== this.generation || token.epoch !== this.epoch)
			return false;
		if (token.draftSeq !== undefined && token.draftSeq !== this.draftSeq)
			return false;
		return true;
	}

	async handleRawRequest(raw: unknown): Promise<FinalEnvelope> {
		const parsed = RequestEnvelopeSchema.safeParse(raw);
		if (!parsed.success) {
			return {
				v: 1,
				requestId:
					typeof raw === "object" && raw !== null && "requestId" in raw
						? String((raw as { requestId: unknown }).requestId)
						: "unknown",
				generation: this.generation,
				epoch: this.epoch,
				status: "ERROR",
				error: createFault({
					code: "INVALID_REQUEST",
					reason: "envelope_validation_failed",
					phase: "dispatch",
					safeArgs: { issueCount: parsed.error.issues.length },
				}),
			};
		}

		return this.handleRequest(parsed.data);
	}

	async handleRequest(req: RequestEnvelope): Promise<FinalEnvelope> {
		// Generation guard
		if (req.generation !== this.generation) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "STALE_REQUEST",
					reason: "generation_mismatch",
					phase: req.op,
					correlationId: req.requestId,
				}),
			};
		}

		// Control commands that bypass WORKER_BUSY
		if (req.op === "CANCEL") {
			const targetJobId = String(req.payload.targetJobId ?? "");
			if (
				this.activeHeavyJob &&
				(!targetJobId || this.activeHeavyJob.jobId === targetJobId)
			) {
				this.activeHeavyJob.cancelled = true;
			}
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "OK",
				data: { acknowledged: true, targetJobId },
			};
		}

		if (req.op === "RESET") {
			const nextEpoch = Number(req.payload.nextEpoch ?? this.epoch + 1);
			if (this.activeHeavyJob) {
				this.activeHeavyJob.cancelled = true;
				this.activeHeavyJob = null;
			}
			this.epoch =
				Number.isInteger(nextEpoch) && nextEpoch > this.epoch
					? nextEpoch
					: this.epoch + 1;
			this.revision = undefined;
			this.draftSeq = 0;
			this.snapshot = null;
			this.latestPreview = null;
			this.activeGrant = null;
			this.verifiedRuns.clear();
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				status: "OK",
				data: { reset: true, epoch: this.epoch },
			};
		}

		if (req.op === "INVALIDATE_DRAFT") {
			if (this.activeHeavyJob && this.activeHeavyJob.op === "RUN") {
				return {
					v: 1,
					requestId: req.requestId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "ERROR",
					error: createFault({
						code: "WORKER_BUSY",
						reason: "cannot_invalidate_during_run",
						phase: "INVALIDATE_DRAFT",
						correlationId: req.requestId,
					}),
				};
			}
			if (
				req.epoch !== this.epoch ||
				(this.revision && req.revision !== this.revision)
			) {
				return {
					v: 1,
					requestId: req.requestId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "ERROR",
					error: createFault({
						code: "STALE_REQUEST",
						reason: "workspace_mismatch",
						phase: "INVALIDATE_DRAFT",
						correlationId: req.requestId,
					}),
				};
			}
			const nextDraftSeq = Number(req.payload.draftSeq ?? this.draftSeq + 1);
			this.draftSeq =
				nextDraftSeq > this.draftSeq ? nextDraftSeq : this.draftSeq + 1;
			if (this.activeHeavyJob && this.activeHeavyJob.op === "PREVIEW") {
				this.activeHeavyJob.cancelled = true;
			}
			this.latestPreview = null;
			this.activeGrant = null;
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "OK",
				data: { draftSeq: this.draftSeq },
			};
		}

		// IMPORT allocates a fresh epoch
		if (req.op === "IMPORT") {
			if (this.activeHeavyJob) {
				return this.busyResponse(req);
			}
			const targetEpoch = req.epoch > this.epoch ? req.epoch : this.epoch + 1;
			this.epoch = targetEpoch;
			this.revision = undefined;
			this.draftSeq = 0;
			this.snapshot = null;
			this.latestPreview = null;
			this.activeGrant = null;
			this.verifiedRuns.clear();

			const token: ActiveJobToken = {
				jobId: this.nextJobId(),
				op: "IMPORT",
				generation: this.generation,
				epoch: this.epoch,
				cancelled: false,
			};
			this.activeHeavyJob = token;
			try {
				if (!this.hooks.onImport) {
					return this.missingHookError(req, "IMPORT");
				}
				const result = await this.hooks.onImport(req.payload, token);
				if (!this.isJobValidAtPublish(token)) {
					return this.cancelledResponse(req, token.jobId);
				}
				if (result.kind === "error") {
					return {
						v: 1,
						requestId: req.requestId,
						jobId: token.jobId,
						generation: this.generation,
						epoch: this.epoch,
						status: "ERROR",
						error: result.fault,
					};
				}
				if (result.kind === "needs_input") {
					return {
						v: 1,
						requestId: req.requestId,
						jobId: token.jobId,
						generation: this.generation,
						epoch: this.epoch,
						status: "NEEDS_INPUT",
						data: result.data,
					};
				}
				result.snapshot.descriptor.workspaceKey = {
					generation: this.generation,
					epoch: this.epoch,
					revision: result.snapshot.descriptor.workspaceKey.revision,
				};
				this.snapshot = result.snapshot;
				this.revision = result.snapshot.descriptor.workspaceKey.revision;
				return {
					v: 1,
					requestId: req.requestId,
					jobId: token.jobId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "OK",
					data: {
						descriptor: result.snapshot.descriptor,
						importDiagnostics: result.snapshot.importDiagnostics,
					},
				};
			} finally {
				if (this.activeHeavyJob?.jobId === token.jobId) {
					this.activeHeavyJob = null;
				}
			}
		}

		// All remaining dataset commands require matching epoch + revision + loaded snapshot
		if (
			!this.snapshot ||
			req.epoch !== this.epoch ||
			!req.revision ||
			req.revision !== this.revision
		) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "STALE_REQUEST",
					reason: "epoch_or_revision_mismatch",
					phase: req.op,
					correlationId: req.requestId,
				}),
			};
		}

		if (req.op === "APPROVE") {
			return this.handleApprove(req);
		}

		if (req.op === "VIEW") {
			if (!this.hooks.onView) {
				return this.missingHookError(req, "VIEW");
			}
			const runId =
				typeof req.payload.runId === "string" ? req.payload.runId : undefined;
			const run = runId ? (this.verifiedRuns.get(runId) ?? null) : null;
			if (runId && !run) {
				return {
					v: 1,
					requestId: req.requestId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "ERROR",
					error: createFault({
						code: "STALE_REQUEST",
						reason: "verified_run_not_found",
						phase: "VIEW",
						correlationId: req.requestId,
					}),
				};
			}
			const data = await this.hooks.onView(this.snapshot, run, req.payload);
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "OK",
				data,
			};
		}

		// Heavy jobs: PROFILE, PREVIEW, RUN, EXPORT
		if (this.activeHeavyJob) {
			return this.busyResponse(req);
		}

		if (req.op === "PROFILE") {
			const token: ActiveJobToken = {
				jobId: this.nextJobId(),
				op: "PROFILE",
				generation: this.generation,
				epoch: this.epoch,
				cancelled: false,
			};
			this.activeHeavyJob = token;
			try {
				if (!this.hooks.onProfile) return this.missingHookError(req, "PROFILE");
				const policy = req.payload.policy as PolicySnapshot;
				const report = await this.hooks.onProfile(this.snapshot, policy, token);
				if (!this.isJobValidAtPublish(token))
					return this.cancelledResponse(req, token.jobId);
				return {
					v: 1,
					requestId: req.requestId,
					jobId: token.jobId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "OK",
					data: report,
				};
			} finally {
				if (this.activeHeavyJob?.jobId === token.jobId)
					this.activeHeavyJob = null;
			}
		}

		if (req.op === "PREVIEW") {
			const draftSeq = Number(req.payload.draftSeq ?? this.draftSeq);
			if (draftSeq !== this.draftSeq) {
				return {
					v: 1,
					requestId: req.requestId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "ERROR",
					error: createFault({
						code: "STALE_REQUEST",
						reason: "draft_seq_mismatch",
						phase: "PREVIEW",
						correlationId: req.requestId,
					}),
				};
			}
			const token: ActiveJobToken = {
				jobId: this.nextJobId(),
				op: "PREVIEW",
				generation: this.generation,
				epoch: this.epoch,
				draftSeq,
				cancelled: false,
			};
			this.activeHeavyJob = token;
			try {
				if (!this.hooks.onPreview) return this.missingHookError(req, "PREVIEW");
				const plan = req.payload.plan as Plan;
				const policy = req.payload.policy as PolicySnapshot;
				const report = await this.hooks.onPreview(
					this.snapshot,
					plan,
					policy,
					draftSeq,
					token,
				);
				if (!this.isJobValidAtPublish(token))
					return this.cancelledResponse(req, token.jobId);
				this.previewCounter += 1;
				report.previewId =
					report.previewId ||
					`prv-${this.generation}-${this.epoch}-${this.previewCounter}`;
				this.latestPreview = { report, plan, policy };
				this.activeGrant = null;
				return {
					v: 1,
					requestId: req.requestId,
					jobId: token.jobId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "OK",
					data: report,
				};
			} catch (error) {
				const fault = FaultSchema.safeParse(error);
				if (fault.success) {
					return {
						v: 1,
						requestId: req.requestId,
						generation: this.generation,
						epoch: this.epoch,
						revision: this.revision,
						status: "ERROR",
						error: fault.data,
					};
				}
				throw error;
			} finally {
				if (this.activeHeavyJob?.jobId === token.jobId)
					this.activeHeavyJob = null;
			}
		}

		if (req.op === "RUN") {
			return this.handleRun(req);
		}

		if (req.op === "EXPORT") {
			const runId = String(req.payload.runId ?? "");
			const format = req.payload.format as
				| "csv"
				| "xlsx"
				| "json"
				| "html"
				| "parquet";
			const run = this.verifiedRuns.get(runId);
			if (!run) {
				return {
					v: 1,
					requestId: req.requestId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "ERROR",
					error: createFault({
						code: "EXPORT_FAILED",
						reason: "unverified_or_missing_run",
						phase: "EXPORT",
						correlationId: req.requestId,
					}),
				};
			}
			const token: ActiveJobToken = {
				jobId: this.nextJobId(),
				op: "EXPORT",
				generation: this.generation,
				epoch: this.epoch,
				cancelled: false,
			};
			this.activeHeavyJob = token;
			try {
				if (!this.hooks.onExport) return this.missingHookError(req, "EXPORT");
				const options =
					(req.payload.options as Record<string, unknown> | undefined) ?? {};
				const result = await this.hooks.onExport(run, format, options, token);
				if (!this.isJobValidAtPublish(token))
					return this.cancelledResponse(req, token.jobId);
				if (result.kind === "error") {
					return {
						v: 1,
						requestId: req.requestId,
						jobId: token.jobId,
						generation: this.generation,
						epoch: this.epoch,
						revision: this.revision,
						status: "ERROR",
						error: result.fault,
					};
				}
				return {
					v: 1,
					requestId: req.requestId,
					jobId: token.jobId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "OK",
					data: result.data,
				};
			} finally {
				if (this.activeHeavyJob?.jobId === token.jobId)
					this.activeHeavyJob = null;
			}
		}

		return this.missingHookError(req, req.op);
	}

	private handleApprove(req: RequestEnvelope): FinalEnvelope {
		const parsed = ApproveRequestPayloadSchema.safeParse(req.payload);
		if (!parsed.success) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "INVALID_REQUEST",
					reason: "invalid_approve_payload",
					phase: "APPROVE",
					correlationId: req.requestId,
				}),
			};
		}

		const p = parsed.data;
		const latest = this.latestPreview;
		if (
			!latest ||
			p.draftSeq !== this.draftSeq ||
			latest.report.draftSeq !== this.draftSeq ||
			latest.report.previewId !== p.previewId ||
			latest.report.planDigest !== p.planDigest ||
			latest.report.policyDigest !== p.policyDigest
		) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "STALE_APPROVAL",
					reason: "preview_or_digest_mismatch",
					phase: "APPROVE",
					correlationId: req.requestId,
				}),
			};
		}

		if (!latest.report.exact || latest.report.requiredDecisions.length > 0) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "PREVIEW_INCOMPLETE",
					reason: "preview_not_exact_or_missing_decisions",
					phase: "APPROVE",
					correlationId: req.requestId,
				}),
			};
		}

		if (latest.report.requiresEmptyConfirm && !p.confirmEmpty) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "MISSING_BINDING",
					reason: "confirm_empty_required",
					phase: "APPROVE",
					retryKind: "after_input",
					correlationId: req.requestId,
				}),
			};
		}

		const issuedAtMs = this.now();
		this.grantCounter += 1;
		const grant: ApprovalGrant = {
			approvalId: `apr-${this.generation}-${this.epoch}-${this.grantCounter}`,
			workspaceKey: this.getWorkspaceKey(),
			draftSeq: this.draftSeq,
			previewId: latest.report.previewId,
			planDigest: latest.report.planDigest,
			policyDigest: latest.report.policyDigest,
			confirmEmpty: p.confirmEmpty,
			issuedAtMs,
			expiresAtMs: issuedAtMs + BUDGET_LIMITS.approvalTtlMs,
			consumed: false,
		};
		this.activeGrant = grant;

		return {
			v: 1,
			requestId: req.requestId,
			generation: this.generation,
			epoch: this.epoch,
			revision: this.revision,
			status: "OK",
			data: grant,
		};
	}

	private async handleRun(req: RequestEnvelope): Promise<FinalEnvelope> {
		const parsed = RunRequestPayloadSchema.safeParse(req.payload);
		if (!parsed.success) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "INVALID_REQUEST",
					reason: "invalid_run_payload",
					phase: "RUN",
					correlationId: req.requestId,
				}),
			};
		}

		const p = parsed.data;
		const grant = this.activeGrant;
		const latest = this.latestPreview;
		const nowMs = this.now();

		if (
			!grant ||
			!latest ||
			grant.consumed ||
			grant.approvalId !== p.approvalId ||
			grant.draftSeq !== this.draftSeq ||
			p.draftSeq !== this.draftSeq ||
			grant.planDigest !== p.planDigest ||
			grant.policyDigest !== p.policyDigest ||
			nowMs > grant.expiresAtMs
		) {
			return {
				v: 1,
				requestId: req.requestId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "ERROR",
				error: createFault({
					code: "STALE_APPROVAL",
					reason: grant?.consumed
						? "approval_already_consumed"
						: grant && nowMs > grant.expiresAtMs
							? "approval_expired"
							: "approval_mismatch",
					phase: "RUN",
					correlationId: req.requestId,
				}),
			};
		}

		// Consume grant atomically before launching RUN
		grant.consumed = true;

		const token: ActiveJobToken = {
			jobId: this.nextJobId(),
			op: "RUN",
			generation: this.generation,
			epoch: this.epoch,
			draftSeq: this.draftSeq,
			cancelled: false,
		};
		this.activeHeavyJob = token;
		try {
			if (!this.hooks.onRun || !this.snapshot) {
				return this.missingHookError(req, "RUN");
			}
			const result = await this.hooks.onRun(
				this.snapshot,
				latest.plan,
				latest.policy,
				grant,
				token,
			);
			if (!this.isJobValidAtPublish(token)) {
				return this.cancelledResponse(req, token.jobId);
			}
			if (result.kind === "error") {
				return {
					v: 1,
					requestId: req.requestId,
					jobId: token.jobId,
					generation: this.generation,
					epoch: this.epoch,
					revision: this.revision,
					status: "ERROR",
					error: result.fault,
				};
			}
			this.verifiedRuns.set(result.run.manifest.runId, result.run);
			return {
				v: 1,
				requestId: req.requestId,
				jobId: token.jobId,
				generation: this.generation,
				epoch: this.epoch,
				revision: this.revision,
				status: "OK",
				data: result.run.manifest,
			};
		} finally {
			if (this.activeHeavyJob?.jobId === token.jobId)
				this.activeHeavyJob = null;
		}
	}

	private busyResponse(req: RequestEnvelope): FinalEnvelope {
		return {
			v: 1,
			requestId: req.requestId,
			generation: this.generation,
			epoch: this.epoch,
			revision: this.revision,
			status: "ERROR",
			error: createFault({
				code: "WORKER_BUSY",
				reason: "heavy_job_in_progress",
				phase: req.op,
				correlationId: req.requestId,
			}),
		};
	}

	private cancelledResponse(
		req: RequestEnvelope,
		jobId: string,
	): FinalEnvelope {
		return {
			v: 1,
			requestId: req.requestId,
			jobId,
			generation: this.generation,
			epoch: this.epoch,
			revision: this.revision,
			status: "CANCELLED",
			error: createFault({
				code: "CANCELLED",
				reason: "job_cancelled_or_workspace_changed",
				phase: req.op,
				correlationId: req.requestId,
			}),
		};
	}

	private missingHookError(req: RequestEnvelope, phase: string): FinalEnvelope {
		return {
			v: 1,
			requestId: req.requestId,
			generation: this.generation,
			epoch: this.epoch,
			revision: this.revision,
			status: "ERROR",
			error: createFault({
				code: "ENGINE_FAILED",
				reason: "handler_not_configured",
				phase,
				correlationId: req.requestId,
			}),
		};
	}
}
