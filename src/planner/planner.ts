import {
	executePlanStep,
	type StageReferenceTable,
	type StageState,
} from "../compiler/transforms.ts";
import {
	BUDGET_LIMITS,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellDisplay,
	canonicalDigestHex,
	canonicalJsonStringify,
	createFault,
	type Fault,
	type FilterPredicate,
	type FormulaExprAst,
	inspectFormulaAst,
	inspectPredicateTree,
	lookupJoinDerivedColId,
	type Plan,
	PlanSchema,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type SnapshotTable,
	type StepEffectSummary,
} from "../domain/index.ts";
import { staleFormulaWarnings } from "../profiler/profile.ts";

export interface StepDependencyMeta {
	stepId: string;
	readColumns: string[];
	writtenColumns: string[];
	createdColumns: string[];
	changesRowset: boolean;
}

export interface NormalizedPlanResult {
	plan: Plan;
	activeSteps: PlanStep[];
	planDigest: string;
	policyDigest: string;
	stepMeta: StepDependencyMeta[];
	allWritableColumns: Set<string>;
}

function collectPredicateColumns(
	pred: FilterPredicate,
	out: Set<string>,
): void {
	switch (pred.kind) {
		case "compare":
		case "in":
		case "null_check":
			out.add(pred.columnId);
			return;
		case "not":
			collectPredicateColumns(pred.child, out);
			return;
		case "and":
		case "or":
			for (const c of pred.children) collectPredicateColumns(c, out);
	}
}

function collectFormulaColumns(ast: FormulaExprAst, out: Set<string>): void {
	switch (ast.kind) {
		case "literal":
			return;
		case "column":
			out.add(ast.columnId);
			return;
		case "unary":
			collectFormulaColumns(ast.operand, out);
			return;
		case "binary":
			collectFormulaColumns(ast.left, out);
			collectFormulaColumns(ast.right, out);
			return;
		case "sum":
			for (const arg of ast.args) collectFormulaColumns(arg, out);
	}
}

/**
 * Validates and normalizes a Plan against snapshot schema and DAG/ordering preconditions
 * per docs/algorithms/planning-and-preview.md.
 */
export function validateAndNormalizePlan(
	rawPlan: unknown,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
):
	| { ok: true; normalized: NormalizedPlanResult }
	| { ok: false; fault: Fault } {
	if (
		typeof rawPlan === "object" &&
		rawPlan !== null &&
		"steps" in rawPlan &&
		Array.isArray(rawPlan.steps) &&
		rawPlan.steps.length > BUDGET_LIMITS.maxPlanSteps
	) {
		return {
			ok: false,
			fault: createFault({
				code: "INVALID_PLAN",
				reason: "max_plan_steps_exceeded",
				phase: "PLAN",
				safeArgs: {
					steps: rawPlan.steps.length,
					limit: BUDGET_LIMITS.maxPlanSteps,
				},
			}),
		};
	}
	const parsed = PlanSchema.safeParse(rawPlan);
	if (!parsed.success) {
		return {
			ok: false,
			fault: createFault({
				code: "INVALID_PLAN",
				reason: "plan_schema_validation_failed",
				phase: "PLAN",
				safeArgs: { issueCount: parsed.error.issues.length },
			}),
		};
	}

	const activeSteps = parsed.data.steps.filter((s) => s.enabled !== false);

	const seenStepIds = new Set<string>();
	const availableColumns = new Set<string>(columns.map((c) => c.columnId));
	const stepMeta: StepDependencyMeta[] = [];
	const allWritableColumns = new Set<string>();

	for (const step of activeSteps) {
		if (seenStepIds.has(step.id)) {
			return {
				ok: false,
				fault: createFault({
					code: "INVALID_PLAN",
					reason: "duplicate_step_id",
					phase: "PLAN",
					stepId: step.id,
				}),
			};
		}
		seenStepIds.add(step.id);

		const readCols = new Set<string>();
		const writtenCols = new Set<string>();
		const createdCols = new Set<string>();
		let changesRowset = false;

		if (step.op === "deduplicate") {
			changesRowset = true;
			if (step.mode === "key") {
				if (!step.columnIds || step.columnIds.length === 0) {
					return {
						ok: false,
						fault: createFault({
							code: "MISSING_BINDING",
							reason: "deduplicate_key_columns_required",
							phase: "PLAN",
							stepId: step.id,
							retryKind: "after_input",
						}),
					};
				}
				for (const cid of step.columnIds) readCols.add(cid);
			} else {
				for (const cid of availableColumns) readCols.add(cid);
			}
		} else if (
			step.op === "fill_missing" ||
			step.op === "normalize_date" ||
			step.op === "parse_currency" ||
			step.op === "trim_and_case" ||
			step.op === "standardize_categories" ||
			step.op === "winsorize_outliers" ||
			step.op === "mask_pii"
		) {
			readCols.add(step.columnId);
			writtenCols.add(step.columnId);
		} else if (step.op === "rename_column") {
			readCols.add(step.columnId);
		} else if (step.op === "filter_rows") {
			changesRowset = true;
			const stats = inspectPredicateTree(step.predicate);
			if (
				stats.depth > BUDGET_LIMITS.maxPredicateDepth ||
				stats.nodes > BUDGET_LIMITS.maxPredicateNodes ||
				stats.maxInValues > BUDGET_LIMITS.maxPredicateMembership
			) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "predicate_budget_exceeded",
						phase: "PLAN",
						stepId: step.id,
						safeArgs: {
							depth: stats.depth,
							nodes: stats.nodes,
							inValues: stats.maxInValues,
						},
					}),
				};
			}
			collectPredicateColumns(step.predicate, readCols);
		} else if (step.op === "derive_formula_check") {
			const astStats = inspectFormulaAst(step.expression);
			if (
				astStats.depth > BUDGET_LIMITS.maxFormulaAstDepth ||
				astStats.nodes > BUDGET_LIMITS.maxFormulaAstNodes
			) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "formula_ast_budget_exceeded",
						phase: "PLAN",
						stepId: step.id,
						safeArgs: { depth: astStats.depth, nodes: astStats.nodes },
					}),
				};
			}
			collectFormulaColumns(step.expression, readCols);
			if (step.mode === "create") {
				if (availableColumns.has(step.targetColumnId)) {
					return {
						ok: false,
						fault: createFault({
							code: "INVALID_PLAN",
							reason: "create_cannot_overwrite_existing_column",
							phase: "PLAN",
							stepId: step.id,
							safeArgs: { targetColumnId: step.targetColumnId },
						}),
					};
				}
				createdCols.add(step.targetColumnId);
				writtenCols.add(step.targetColumnId);
			} else {
				readCols.add(step.targetColumnId);
			}
		} else if (step.op === "extract_code_pattern") {
			readCols.add(step.sourceColumnId);
			if (availableColumns.has(step.targetColumnId)) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "extract_cannot_overwrite_existing_column",
						phase: "PLAN",
						stepId: step.id,
						safeArgs: { targetColumnId: step.targetColumnId },
					}),
				};
			}
			if (
				step.strategy.kind === "slice" &&
				step.strategy.start >= step.strategy.end
			) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "invalid_slice_bounds",
						phase: "PLAN",
						stepId: step.id,
					}),
				};
			}
			if (
				step.strategy.kind === "json_dict_array" &&
				step.strategy.key.trim().length === 0
			) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "invalid_extract_key",
						phase: "PLAN",
						stepId: step.id,
					}),
				};
			}
			createdCols.add(step.targetColumnId);
			writtenCols.add(step.targetColumnId);
		} else if (step.op === "split_column") {
			readCols.add(step.sourceColumnId);
			if (availableColumns.has(step.targetColumnId)) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "extract_cannot_overwrite_existing_column",
						phase: "PLAN",
						stepId: step.id,
						safeArgs: { targetColumnId: step.targetColumnId },
					}),
				};
			}
			createdCols.add(step.targetColumnId);
			writtenCols.add(step.targetColumnId);
		} else if (step.op === "aggregate_group") {
			for (const cid of step.groupColumnIds) readCols.add(cid);
			if (step.dimension) readCols.add(step.dimension.columnId);
			if (step.measureColumnId) readCols.add(step.measureColumnId);
			else if (step.aggregation !== "count_rows") {
				return {
					ok: false,
					fault: createFault({
						code: "MISSING_BINDING",
						reason: "aggregate_measure_column_required",
						phase: "PLAN",
						stepId: step.id,
						retryKind: "after_input",
					}),
				};
			}
		} else if (step.op === "lookup_join") {
			readCols.add(step.leftKeyColumnId);
			for (const colName of step.bringColumns) {
				const cid = lookupJoinDerivedColId(step.prefix, colName);
				if (availableColumns.has(cid)) {
					return {
						ok: false,
						fault: createFault({
							code: "INVALID_PLAN",
							reason: "extract_cannot_overwrite_existing_column",
							phase: "PLAN",
							stepId: step.id,
							safeArgs: { targetColumnId: cid },
						}),
					};
				}
				createdCols.add(cid);
				writtenCols.add(cid);
			}
			if (step.flagOrphans) {
				const statusId = lookupJoinDerivedColId(step.prefix, "join_status");
				if (!availableColumns.has(statusId)) {
					createdCols.add(statusId);
					writtenCols.add(statusId);
				}
			}
		}

		// Forward-dependency check: every read column MUST already exist before this step
		for (const cid of readCols) {
			if (!availableColumns.has(cid)) {
				return {
					ok: false,
					fault: createFault({
						code: "INVALID_PLAN",
						reason: "forward_or_missing_column_dependency",
						phase: "PLAN",
						stepId: step.id,
						safeArgs: { columnId: cid },
					}),
				};
			}
		}

		for (const cid of createdCols) availableColumns.add(cid);
		for (const cid of writtenCols) allWritableColumns.add(cid);

		stepMeta.push({
			stepId: step.id,
			readColumns: [...readCols],
			writtenColumns: [...writtenCols],
			createdColumns: [...createdCols],
			changesRowset,
		});
	}

	const normalizedPlan: Plan = {
		schemaVersion: 1,
		steps: activeSteps,
	};

	return {
		ok: true,
		normalized: {
			plan: normalizedPlan,
			activeSteps,
			planDigest: canonicalDigestHex(canonicalJsonStringify(normalizedPlan)),
			policyDigest: canonicalDigestHex(canonicalJsonStringify(policy)),
			stepMeta,
			allWritableColumns,
		},
	};
}

function toPreviewSamples(
	rawRows: readonly CanonicalRow[],
	rows: readonly CanonicalRow[],
	columns: readonly ColumnDescriptor[],
	flaggedKeys: ReadonlySet<string>,
	rawColumnIds: ReadonlySet<string>,
	limit: number,
): PreviewRowSample[] {
	const rawByRid = new Map<number, CanonicalRow>();
	for (const r of rawRows) rawByRid.set(r.rid, r);

	const slice = rows.slice(0, limit);
	return slice.map((row) => {
		const rawRow = rawByRid.get(row.rid);
		const values: Record<string, string> = {};
		const tags: Record<string, CanonicalRow["cells"][string]["tag"]> = {};
		const diffs: PreviewRowSample["diffs"] = {};

		for (const col of columns) {
			const cid = col.columnId;
			const cell = row.cells[cid];
			const afterText = canonicalCellDisplay(cell);
			values[cid] = afterText;
			tags[cid] = cell?.tag ?? "missing";

			if (!rawColumnIds.has(cid)) {
				diffs[cid] = { before: "", after: afterText, kind: "created" };
			} else if (flaggedKeys.has(`${cid}:${row.rid}`)) {
				const beforeText = canonicalCellDisplay(rawRow?.cells[cid]);
				diffs[cid] = { before: beforeText, after: afterText, kind: "flagged" };
			} else if (rawRow) {
				const beforeText = canonicalCellDisplay(rawRow.cells[cid]);
				const beforeTag = rawRow.cells[cid]?.tag ?? "missing";
				if (
					beforeText !== afterText ||
					beforeTag !== (cell?.tag ?? "missing")
				) {
					diffs[cid] = {
						before: beforeText,
						after: afterText,
						kind: "modified",
					};
				}
			}
		}
		return {
			rid: row.rid,
			locator: row.locator,
			values,
			tags,
			diffs,
		};
	});
}

/**
 * Generates an exact PreviewReport (full-scope exact counts, bounded <= 1,000 UI sample rows with live cell diffs).
 */
export function buildPreviewReport(
	snapshot: SnapshotTable,
	plan: Plan,
	policy: PolicySnapshot,
	draftSeq: number,
	previewId = `prv-${draftSeq}-${Date.now()}`,
	referenceTable?: StageReferenceTable | null,
):
	| { ok: true; report: PreviewReport; finalState: StageState }
	| { ok: false; fault: Fault } {
	const validated = validateAndNormalizePlan(
		plan,
		snapshot.descriptor.columns,
		policy,
	);
	if (!validated.ok) return validated;

	let currentState: StageState = {
		columns: snapshot.descriptor.columns.map((c) => ({ ...c })),
		rows: snapshot.rows,
		aggregateViews: {},
		...(referenceTable ? { referenceTable } : {}),
	};

	const stepEffects: StepEffectSummary[] = [];
	const flaggedKeys = new Set<string>();
	for (const step of validated.normalized.activeSteps) {
		const res = executePlanStep(currentState, step, policy);
		currentState = res.nextState;
		stepEffects.push(res.effect);
		for (const w of res.effect.warnings) {
			if (w.columnId && w.rid) {
				flaggedKeys.add(`${w.columnId}:${w.rid}`);
			}
		}
	}

	const lastEffect = stepEffects.at(-1);
	if (
		lastEffect &&
		snapshot.formulas.length &&
		stepEffects.some((e) => e.removedRowCount || e.modifiedCellCount)
	)
		lastEffect.warnings.push(
			...staleFormulaWarnings(snapshot, currentState.rows),
		);
	const keptRids = new Set(currentState.rows.map((r) => r.rid));
	const removedSampleRids: number[] = [];
	for (const r of snapshot.rows) {
		if (!keptRids.has(r.rid)) {
			removedSampleRids.push(r.rid);
			if (removedSampleRids.length >= 500) break;
		}
	}

	const rawColIds = new Set(snapshot.descriptor.columns.map((c) => c.columnId));

	const report: PreviewReport = {
		previewId,
		workspaceKey: snapshot.descriptor.workspaceKey,
		draftSeq,
		planDigest: validated.normalized.planDigest,
		policyDigest: validated.normalized.policyDigest,
		exact: true,
		inputRowCount: snapshot.rows.length,
		outputRowCount: currentState.rows.length,
		columns: currentState.columns,
		stepEffects,
		sampleRows: toPreviewSamples(
			snapshot.rows,
			currentState.rows,
			currentState.columns,
			flaggedKeys,
			rawColIds,
			BUDGET_LIMITS.maxPreviewRows,
		),
		removedSampleRids,
		requiredDecisions: [],
		requiresEmptyConfirm: currentState.rows.length === 0,
	};

	return { ok: true, report, finalState: currentState };
}

export interface NodeBundleReport {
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

/**
 * Computes the complete n8n-style 3-Column NDV bundle (INPUT | CONFIG | OUTPUT + Split-Quarantine REJECTED)
 * for any node in the workflow without mutating draft approval state.
 */
export function buildNodeBundleReport(
	snapshot: SnapshotTable,
	plan: Plan,
	policy: PolicySnapshot,
	targetNodeId: string,
	pinnedPrefix?: { prefixDigest: string; state: StageState } | null,
	referenceTable?: StageReferenceTable | null,
):
	| {
			ok: true;
			bundle: NodeBundleReport;
			outputState: StageState;
			outputPrefixDigest: string;
	  }
	| { ok: false; fault: Fault } {
	const validated = validateAndNormalizePlan(
		plan,
		snapshot.descriptor.columns,
		policy,
	);
	if (!validated.ok) return validated;

	const initialState: StageState = {
		columns: snapshot.descriptor.columns.map((c) => ({ ...c })),
		rows: snapshot.rows,
		aggregateViews: {},
		...(referenceTable ? { referenceTable } : {}),
	};

	const toSimpleSamples = (
		rows: readonly CanonicalRow[],
		cols: readonly ColumnDescriptor[],
	): PreviewRowSample[] =>
		rows.slice(0, BUDGET_LIMITS.maxPreviewRows).map((r) => {
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalRow["cells"][string]["tag"]> = {};
			for (const c of cols) {
				const cell = r.cells[c.columnId];
				values[c.columnId] = canonicalCellDisplay(cell);
				tags[c.columnId] = cell?.tag ?? "missing";
			}
			return { rid: r.rid, locator: r.locator, values, tags, diffs: {} };
		});

	if (targetNodeId === "source_raw" || targetNodeId === "profiler_node") {
		const samples = toSimpleSamples(initialState.rows, initialState.columns);
		const digest = canonicalDigestHex("prefix:source_raw");
		return {
			ok: true,
			outputState: initialState,
			outputPrefixDigest: digest,
			bundle: {
				targetNodeId,
				inputColumns: initialState.columns,
				inputRowCount: initialState.rows.length,
				inputSampleRows: samples,
				outputColumns: initialState.columns,
				outputRowCount: initialState.rows.length,
				outputSampleRows: samples,
				rejectedColumns: initialState.columns,
				rejectedTotalCount: 0,
				rejectedSampleRows: [],
				rejectedReason: "none",
				pinnedCacheHit: false,
			},
		};
	}

	const activeSteps = validated.normalized.activeSteps;
	const targetIdx =
		targetNodeId === "verifier_sink"
			? activeSteps.length - 1
			: activeSteps.findIndex((s) => s.id === targetNodeId);

	const stepsUpToTarget =
		targetIdx >= 0 ? activeSteps.slice(0, targetIdx + 1) : activeSteps;
	const prefixBeforeTarget =
		targetIdx >= 0 ? activeSteps.slice(0, targetIdx) : [];
	const targetStep = targetIdx >= 0 ? activeSteps[targetIdx] : undefined;

	const beforeDigest = canonicalDigestHex(
		canonicalJsonStringify({
			policyDigest: validated.normalized.policyDigest,
			steps: prefixBeforeTarget,
		}),
	);

	let inputState = initialState;
	let pinnedCacheHit = false;
	if (pinnedPrefix && pinnedPrefix.prefixDigest === beforeDigest) {
		inputState = pinnedPrefix.state;
		pinnedCacheHit = true;
	} else {
		for (const s of prefixBeforeTarget) {
			inputState = executePlanStep(inputState, s, policy).nextState;
		}
	}

	let outputState = inputState;
	let stepEffect: StepEffectSummary | undefined;
	const flaggedKeys = new Set<string>();

	if (targetStep) {
		const res = executePlanStep(inputState, targetStep, policy);
		outputState = res.nextState;
		stepEffect = res.effect;
		for (const w of res.effect.warnings) {
			if (w.columnId && w.rid) flaggedKeys.add(`${w.columnId}:${w.rid}`);
		}
	}

	// Split-Quarantine Rejected Rows: rows present in inputState but dropped by targetStep
	const keptRids = new Set(outputState.rows.map((r) => r.rid));
	const rejectedCanonical: CanonicalRow[] = [];
	let rejectedTotalCount = 0;
	for (const row of inputState.rows) {
		if (!keptRids.has(row.rid)) {
			rejectedTotalCount += 1;
			if (rejectedCanonical.length < BUDGET_LIMITS.maxPreviewRows) {
				rejectedCanonical.push(row);
			}
		}
	}

	const inputColIds = new Set(inputState.columns.map((c) => c.columnId));
	const outputSamples = toPreviewSamples(
		inputState.rows,
		outputState.rows,
		outputState.columns,
		flaggedKeys,
		inputColIds,
		BUDGET_LIMITS.maxPreviewRows,
	);

	const outputPrefixDigest = canonicalDigestHex(
		canonicalJsonStringify({
			policyDigest: validated.normalized.policyDigest,
			steps: stepsUpToTarget,
		}),
	);

	const rejectedReason =
		rejectedTotalCount === 0
			? "none"
			: targetStep?.op === "deduplicate"
				? "duplicate_removed"
				: "filtered_out";

	return {
		ok: true,
		outputState,
		outputPrefixDigest,
		bundle: {
			targetNodeId,
			inputColumns: inputState.columns,
			inputRowCount: inputState.rows.length,
			inputSampleRows: toSimpleSamples(inputState.rows, inputState.columns),
			outputColumns: outputState.columns,
			outputRowCount: outputState.rows.length,
			outputSampleRows: outputSamples,
			rejectedColumns: inputState.columns,
			rejectedTotalCount,
			rejectedSampleRows: toSimpleSamples(
				rejectedCanonical,
				inputState.columns,
			),
			rejectedReason,
			stepEffect,
			pinnedCacheHit,
		},
	};
}
