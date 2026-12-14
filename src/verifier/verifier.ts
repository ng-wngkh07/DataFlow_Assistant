import {
	executePlanStep,
	type StageReferenceTable,
	type StageState,
} from "../compiler/transforms.ts";
import {
	type ApprovalGrant,
	type CanonicalRow,
	canonicalCellEquals,
	createFault,
	type Fault,
	type Plan,
	type PolicySnapshot,
	type SnapshotTable,
	type StepEffectSummary,
	type VerifiedRunManifest,
} from "../domain/index.ts";
import { validateAndNormalizePlan } from "../planner/planner.ts";
import { computeHealthScore, profileSnapshot } from "../profiler/profile.ts";

export interface StageReadback {
	columns: StageState["columns"];
	rows: CanonicalRow[];
	aggregateViews: StageState["aggregateViews"];
	stepEffects: StepEffectSummary[];
}

export interface VerifyFaultInjection {
	missingReadback?: boolean;
	budgetExceeded?: boolean;
	corruptProtectedCell?: { rid: number; columnId: string };
}

export type VerificationOutcome =
	| {
			ok: true;
			manifest: VerifiedRunManifest;
			rows: CanonicalRow[];
			aggregateViews: StageState["aggregateViews"];
	  }
	| {
			ok: false;
			fault: Fault;
	  };

/**
 * Independent reference verifier per docs/algorithms/verification.md (T07, T14, T19, DQ16).
 * Independently recomputes expected rowset/schema/values from immutable raw snapshot,
 * enforces write confinement (comparing non-writable columns directly against raw),
 * and checks rid identity/order before publishing a VerifiedRunManifest.
 */
export function verifyStageReadback(
	snapshot: SnapshotTable,
	plan: Plan,
	policy: PolicySnapshot,
	grant: ApprovalGrant,
	observedStage: StageReadback | null,
	runId: string,
	faultInjection?: VerifyFaultInjection,
	referenceTable?: StageReferenceTable | null,
): VerificationOutcome {
	if (faultInjection?.budgetExceeded) {
		return {
			ok: false,
			fault: createFault({
				code: "UNVERIFIABLE",
				reason: "verifier_budget_exhausted",
				phase: "VERIFY",
			}),
		};
	}

	if (faultInjection?.missingReadback || !observedStage) {
		return {
			ok: false,
			fault: createFault({
				code: "UNVERIFIABLE",
				reason: "stage_readback_missing",
				phase: "VERIFY",
			}),
		};
	}

	const validated = validateAndNormalizePlan(
		plan,
		snapshot.descriptor.columns,
		policy,
	);
	if (!validated.ok) return validated;

	// Apply optional fault injection to simulate compiler corruption on a protected cell (T19)
	const observedRows = observedStage.rows.map((r) => ({
		...r,
		cells: { ...r.cells },
	}));
	if (faultInjection?.corruptProtectedCell) {
		const target = observedRows.find(
			(r) => r.rid === faultInjection.corruptProtectedCell?.rid,
		);
		if (target) {
			target.cells[faultInjection.corruptProtectedCell.columnId] = {
				tag: "text",
				value: "__INJECTED_CORRUPTION__",
			};
		}
	}

	// Independent reference execution directly from immutable raw snapshot
	let expectedState: StageState = {
		columns: snapshot.descriptor.columns.map((c) => ({ ...c })),
		rows: snapshot.rows,
		aggregateViews: {},
		...(referenceTable ? { referenceTable } : {}),
	};
	for (const step of validated.normalized.activeSteps) {
		expectedState = executePlanStep(expectedState, step, policy).nextState;
	}

	// 1. Schema order & column IDs check
	if (observedStage.columns.length !== expectedState.columns.length) {
		return {
			ok: false,
			fault: createFault({
				code: "VERIFY_FAILED",
				reason: "schema_column_count_mismatch",
				phase: "VERIFY",
				safeArgs: {
					expected: expectedState.columns.length,
					observed: observedStage.columns.length,
				},
			}),
		};
	}
	for (let i = 0; i < expectedState.columns.length; i++) {
		const expCol = expectedState.columns[i];
		const obsCol = observedStage.columns[i];
		if (!expCol || !obsCol || expCol.columnId !== obsCol.columnId) {
			return {
				ok: false,
				fault: createFault({
					code: "VERIFY_FAILED",
					reason: "schema_column_order_mismatch",
					phase: "VERIFY",
					safeArgs: { ordinal: i },
				}),
			};
		}
	}

	// 2. Row count, rid identity, duplicate rid, and ORDER BY rid check
	if (observedRows.length !== expectedState.rows.length) {
		return {
			ok: false,
			fault: createFault({
				code: "VERIFY_FAILED",
				reason: "row_count_mismatch",
				phase: "VERIFY",
				safeArgs: {
					expected: expectedState.rows.length,
					observed: observedRows.length,
				},
			}),
		};
	}

	const rawByRid = new Map<number, CanonicalRow>();
	for (const r of snapshot.rows) rawByRid.set(r.rid, r);

	const seenObservedRids = new Set<number>();
	const writableColumns = validated.normalized.allWritableColumns;
	const rawColumnIds = new Set(
		snapshot.descriptor.columns.map((c) => c.columnId),
	);

	for (let i = 0; i < expectedState.rows.length; i++) {
		const expRow = expectedState.rows[i];
		const obsRow = observedRows[i];
		if (!expRow || !obsRow) {
			return {
				ok: false,
				fault: createFault({
					code: "VERIFY_FAILED",
					reason: "missing_row_at_index",
					phase: "VERIFY",
					safeArgs: { index: i },
				}),
			};
		}

		if (seenObservedRids.has(obsRow.rid)) {
			return {
				ok: false,
				fault: createFault({
					code: "VERIFY_FAILED",
					reason: "duplicate_rid_in_output",
					phase: "VERIFY",
					safeArgs: { rid: obsRow.rid },
				}),
			};
		}
		seenObservedRids.add(obsRow.rid);

		if (obsRow.rid !== expRow.rid) {
			return {
				ok: false,
				fault: createFault({
					code: "VERIFY_FAILED",
					reason: "rid_identity_or_order_mismatch",
					phase: "VERIFY",
					safeArgs: { expectedRid: expRow.rid, observedRid: obsRow.rid },
				}),
			};
		}

		const rawRow = rawByRid.get(obsRow.rid);
		if (!rawRow) {
			return {
				ok: false,
				fault: createFault({
					code: "VERIFY_FAILED",
					reason: "phantom_rid_not_in_raw",
					phase: "VERIFY",
					safeArgs: { rid: obsRow.rid },
				}),
			};
		}

		// 3. Write confinement + exact typed equality per column
		for (const col of expectedState.columns) {
			const cid = col.columnId;
			const obsCell = obsRow.cells[cid];
			if (!writableColumns.has(cid) && rawColumnIds.has(cid)) {
				// Protected column MUST match immutable raw snapshot exactly
				const rawCell = rawRow.cells[cid];
				if (!canonicalCellEquals(obsCell, rawCell)) {
					return {
						ok: false,
						fault: createFault({
							code: "VERIFY_FAILED",
							reason: "protected_column_mutated",
							phase: "VERIFY",
							locator: rawRow.locator,
							safeArgs: { rid: obsRow.rid, columnId: cid },
						}),
					};
				}
			} else {
				const expCell = expRow.cells[cid];
				if (!canonicalCellEquals(obsCell, expCell)) {
					return {
						ok: false,
						fault: createFault({
							code: "VERIFY_FAILED",
							reason: "writable_cell_value_mismatch",
							phase: "VERIFY",
							locator: rawRow.locator,
							safeArgs: { rid: obsRow.rid, columnId: cid },
						}),
					};
				}
			}
		}
	}

	// Compute health scores: raw_full, retained_before, retained_after
	const allRetained = observedRows.length === snapshot.rows.length;
	const removedRatio =
		snapshot.rows.length > 0
			? (snapshot.rows.length - observedRows.length) / snapshot.rows.length
			: 0;

	const healthRaw = computeHealthScore(
		snapshot.descriptor.columns,
		snapshot.rows,
		policy,
		"raw_full",
	);
	const healthBeforeRetained = allRetained
		? { ...healthRaw, scope: "retained_before" as const }
		: computeHealthScore(
				snapshot.descriptor.columns,
				snapshot.rows.filter((r) => seenObservedRids.has(r.rid)),
				policy,
				"retained_before",
				{ removedRatio },
			);
	// Re-evaluate the retained output. Source diagnostics may have been resolved
	// and step warnings alone cannot attest that unchanged cells are safe.
	const retained = profileSnapshot(
		{
			...snapshot,
			descriptor: {
				...snapshot.descriptor,
				columns: expectedState.columns,
				rowCount: observedRows.length,
			},
			rows: observedRows,
			importDiagnostics: [],
			formulas: [],
		},
		policy,
	);
	const remainingDiagnostics = [
		...retained.diagnostics,
		...observedStage.stepEffects.flatMap((e) => e.warnings),
	];

	const manifest: VerifiedRunManifest = {
		runId,
		workspaceKey: grant.workspaceKey,
		draftSeq: grant.draftSeq,
		planDigest: validated.normalized.planDigest,
		policyDigest: validated.normalized.policyDigest,
		columns: expectedState.columns,
		inputRowCount: snapshot.rows.length,
		verifiedRowCount: observedRows.length,
		orderBy: "rid",
		stepEffects: observedStage.stepEffects,
		healthRaw,
		healthBeforeRetained,
		healthAfterRetained: {
			...retained.health,
			scope: "retained_after",
			removedRatio,
		},
		remainingDiagnostics,
		aggregateViewIds: Object.keys(expectedState.aggregateViews),
		availableFormats: ["csv", "xlsx", "json", "html", "parquet"],
		verifiedAtIso: new Date().toISOString(),
	};

	return {
		ok: true,
		manifest,
		rows: observedRows,
		aggregateViews: expectedState.aggregateViews,
	};
}
