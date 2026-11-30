import { describe, expect, it } from "vitest";
import {
	BUDGET_LIMITS,
	createDefaultPolicy,
	type PreviewReport,
	type SnapshotTable,
} from "../../src/domain/index.ts";
import { WorkerScheduler } from "../../src/worker/scheduler.ts";

function makeDummySnapshot(epoch: number, revision: string): SnapshotTable {
	return {
		descriptor: {
			workspaceKey: { generation: 1, epoch, revision },
			format: "csv",
			parserSettingsDigest: "csv-default",
			fileByteLength: 32,
			columns: [
				{
					columnId: "c1",
					ordinal: 0,
					sourceLabel: "id",
					displayLabel: "id",
					inferredType: "text",
					inferredRole: "id",
					hasLeadingZeroEvidence: true,
				},
			],
			rowCount: 1,
			inferredContext: "generic",
		},
		rows: [
			{
				rid: 1,
				locator: { kind: "csv", record: 1, startLine: 2 },
				cells: { c1: { tag: "text", value: "0012" } },
			},
		],
		formulas: [],
		importDiagnostics: [],
	};
}

function makePreviewReport(
	epoch: number,
	revision: string,
	draftSeq: number,
	exact = true,
	outputRowCount = 1,
): PreviewReport {
	return {
		previewId: `prv-${draftSeq}`,
		workspaceKey: { generation: 1, epoch, revision },
		draftSeq,
		planDigest: "plan-digest-1",
		policyDigest: "policy-digest-1",
		exact,
		inputRowCount: 1,
		outputRowCount,
		columns: [],
		stepEffects: [],
		sampleRows: [],
		removedSampleRids: [],
		requiredDecisions: [],
		requiresEmptyConfirm: outputRowCount === 0,
	};
}

describe("WorkerScheduler lifecycle & T18 approval invariants", () => {
	it("enforces one-time approval, TTL expiry, INVALIDATE_DRAFT revocation, and PREVIEW_INCOMPLETE", async () => {
		let clock = 1_000_000;
		let previewExact = true;

		const scheduler = new WorkerScheduler({
			generation: 1,
			now: () => clock,
			hooks: {
				onPreview: async (_snap, _plan, _policy, draftSeq) =>
					makePreviewReport(1, "rev-a", draftSeq, previewExact, 1),
				onRun: async (snap, _plan, _policy, grant) => ({
					kind: "ok",
					run: {
						manifest: {
							runId: "run-1",
							workspaceKey: grant.workspaceKey,
							draftSeq: grant.draftSeq,
							planDigest: grant.planDigest,
							policyDigest: grant.policyDigest,
							columns: snap.descriptor.columns,
							inputRowCount: 1,
							verifiedRowCount: 1,
							orderBy: "rid",
							stepEffects: [],
							healthRaw: {
								policyDigest: grant.policyDigest,
								scope: "raw_full",
								rowCount: 1,
								removedRatio: 0,
								score: 100,
								completeness: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.3,
									available: true,
								},
								uniqueness: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.25,
									available: true,
								},
								validity: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.3,
									available: true,
								},
								consistency: {
									numerator: 0,
									denominator: 0,
									ratio: null,
									weight: 0.15,
									available: false,
								},
							},
							healthBeforeRetained: {
								policyDigest: grant.policyDigest,
								scope: "retained_before",
								rowCount: 1,
								removedRatio: 0,
								score: 100,
								completeness: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.3,
									available: true,
								},
								uniqueness: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.25,
									available: true,
								},
								validity: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.3,
									available: true,
								},
								consistency: {
									numerator: 0,
									denominator: 0,
									ratio: null,
									weight: 0.15,
									available: false,
								},
							},
							healthAfterRetained: {
								policyDigest: grant.policyDigest,
								scope: "retained_after",
								rowCount: 1,
								removedRatio: 0,
								score: 100,
								completeness: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.3,
									available: true,
								},
								uniqueness: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.25,
									available: true,
								},
								validity: {
									numerator: 1,
									denominator: 1,
									ratio: 1,
									weight: 0.3,
									available: true,
								},
								consistency: {
									numerator: 0,
									denominator: 0,
									ratio: null,
									weight: 0.15,
									available: false,
								},
							},
							remainingDiagnostics: [],
							aggregateViewIds: [],
							availableFormats: ["csv"],
							verifiedAtIso: "2026-11-30T00:00:00Z",
						},
						rows: snap.rows,
						aggregateViews: {},
					},
				}),
			},
		});

		scheduler.seedSnapshot(makeDummySnapshot(1, "rev-a"));
		const policy = createDefaultPolicy();
		const emptyPlan = { schemaVersion: 1 as const, steps: [] };

		// 1. PREVIEW_INCOMPLETE blocks APPROVE
		previewExact = false;
		const p1 = await scheduler.handleRequest({
			v: 1,
			requestId: "r1",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "PREVIEW",
			payload: { draftSeq: 0, plan: emptyPlan, policy },
		});
		expect(p1.status).toBe("OK");
		const a1 = await scheduler.handleRequest({
			v: 1,
			requestId: "r2",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "APPROVE",
			payload: {
				draftSeq: 0,
				previewId: (p1.data as PreviewReport).previewId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
				confirmEmpty: false,
			},
		});
		expect(a1.status).toBe("ERROR");
		expect(a1.error?.code).toBe("PREVIEW_INCOMPLETE");

		// 2. Exact preview -> APPROVE -> RUN consumes grant once; second RUN returns STALE_APPROVAL
		previewExact = true;
		const p2 = await scheduler.handleRequest({
			v: 1,
			requestId: "r3",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "PREVIEW",
			payload: { draftSeq: 0, plan: emptyPlan, policy },
		});
		const a2 = await scheduler.handleRequest({
			v: 1,
			requestId: "r4",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "APPROVE",
			payload: {
				draftSeq: 0,
				previewId: (p2.data as PreviewReport).previewId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
				confirmEmpty: false,
			},
		});
		expect(a2.status).toBe("OK");
		const approvalId = (a2.data as { approvalId: string }).approvalId;

		const run1 = await scheduler.handleRequest({
			v: 1,
			requestId: "r5",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "RUN",
			payload: {
				draftSeq: 0,
				approvalId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
			},
		});
		expect(run1.status).toBe("OK");

		const run2 = await scheduler.handleRequest({
			v: 1,
			requestId: "r6",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "RUN",
			payload: {
				draftSeq: 0,
				approvalId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
			},
		});
		expect(run2.status).toBe("ERROR");
		expect(run2.error?.code).toBe("STALE_APPROVAL");

		// 3. TTL expiry rejects RUN
		const a3 = await scheduler.handleRequest({
			v: 1,
			requestId: "r7",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "APPROVE",
			payload: {
				draftSeq: 0,
				previewId: (p2.data as PreviewReport).previewId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
				confirmEmpty: false,
			},
		});
		expect(a3.status).toBe("OK");
		clock += BUDGET_LIMITS.approvalTtlMs + 1;
		const runExpired = await scheduler.handleRequest({
			v: 1,
			requestId: "r8",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "RUN",
			payload: {
				draftSeq: 0,
				approvalId: (a3.data as { approvalId: string }).approvalId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
			},
		});
		expect(runExpired.status).toBe("ERROR");
		expect(runExpired.error?.code).toBe("STALE_APPROVAL");

		// 4. INVALIDATE_DRAFT revokes grant even if later planDigest matches
		const a4 = await scheduler.handleRequest({
			v: 1,
			requestId: "r9",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "APPROVE",
			payload: {
				draftSeq: 0,
				previewId: (p2.data as PreviewReport).previewId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
				confirmEmpty: false,
			},
		});
		expect(a4.status).toBe("OK");
		const inv = await scheduler.handleRequest({
			v: 1,
			requestId: "r10",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "INVALIDATE_DRAFT",
			payload: { draftSeq: 1 },
		});
		expect(inv.status).toBe("OK");
		const runAfterInv = await scheduler.handleRequest({
			v: 1,
			requestId: "r11",
			generation: 1,
			epoch: 1,
			revision: "rev-a",
			op: "RUN",
			payload: {
				draftSeq: 1,
				approvalId: (a4.data as { approvalId: string }).approvalId,
				planDigest: "plan-digest-1",
				policyDigest: "policy-digest-1",
			},
		});
		expect(runAfterInv.status).toBe("ERROR");
		expect(runAfterInv.error?.code).toBe("STALE_APPROVAL");
	});
});
