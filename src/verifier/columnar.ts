import {
	executePlanStep,
	type StageReferenceTable,
	type StageState,
} from "../compiler/transforms.ts";
import {
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellDisplay,
	canonicalCellKey,
	canonicalJsonStringify,
	createFault,
	type Fault,
	type Plan,
	type PolicySnapshot,
	type SnapshotDescriptor,
	type StepEffectSummary,
} from "../domain/index.ts";
import { isCellMissingByPolicy } from "../profiler/profile.ts";

export type PhysicalRow = { rid: number; values: (string | null)[] };

export interface ColumnarReadback {
	columnNames: string[];
	columns: ColumnDescriptor[];
	rowCount: number;
	stepEffects: StepEffectSummary[];
	aggregateViews: StageState["aggregateViews"];
	readRaw: (afterRid: number, limit: number) => Promise<PhysicalRow[]>;
	readStage: (afterRid: number, throughRid: number) => Promise<PhysicalRow[]>;
}

export function decodeColumnarCell(
	value: string | null,
	col: ColumnDescriptor,
): CanonicalCell {
	if (value === null) return { tag: "null" };
	if (value.trim() === "") return { tag: "blank", lexeme: value };
	if (col.derivedFromStepId && value === "#CALC!")
		return { tag: "error", code: value };
	if (
		(col.inferredType === "integer" || col.inferredType === "decimal") &&
		/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())
	) {
		return { tag: col.inferredType, value, lexeme: value };
	}
	if (
		col.inferredType === "date" &&
		/^\d{4}-\d{2}-\d{2}$/.test(value) &&
		Number.isFinite(Date.parse(value)) &&
		new Date(value).toISOString().slice(0, 10) === value
	) {
		return { tag: "date", value, lexeme: value };
	}
	return { tag: "text", value, lexeme: value };
}

function encodeCell(cell: CanonicalCell | undefined): string | null {
	if (!cell || cell.tag === "null" || cell.tag === "missing") return null;
	if (cell.tag === "blank") return cell.lexeme;
	return canonicalCellDisplay(cell);
}

export async function verifyColumnarReadback(
	snapshot: SnapshotDescriptor,
	plan: Plan,
	policy: PolicySnapshot,
	stage: ColumnarReadback,
	checkCancelled: () => void,
	referenceTable?: StageReferenceTable | null,
): Promise<Fault | null> {
	const mismatch = (reason: string, safeArgs: Fault["safeArgs"] = {}) =>
		createFault({ code: "VERIFY_FAILED", phase: "VERIFY", reason, safeArgs });
	const unavailable = (reason: string) =>
		createFault({ code: "UNVERIFIABLE", phase: "VERIFY", reason });
	const steps = plan.steps.filter((step) => step.enabled !== false);
	const empty: StageState = {
		columns: snapshot.columns,
		rows: [],
		aggregateViews: {},
		...(referenceTable ? { referenceTable } : {}),
	};
	const expectedSchema = steps.reduce(
		(state, step) => executePlanStep(state, step, policy).nextState,
		empty,
	).columns;
	if (
		canonicalJsonStringify(stage.columnNames) !==
			canonicalJsonStringify([
				"_rid",
				...expectedSchema.map((c) => c.columnId),
			]) ||
		canonicalJsonStringify(stage.columns) !==
			canonicalJsonStringify(expectedSchema)
	)
		return mismatch("schema_mismatch");
	const globalStep = steps.some(
		(s) =>
			s.op === "aggregate_group" ||
			s.op === "lookup_join" ||
			(s.op === "fill_missing" && s.source.kind === "statistic") ||
			(s.op === "standardize_categories" && s.mode === "key_collision") ||
			(s.op === "deduplicate" &&
				(s.fuzzy === true || s.keep === "most_complete")),
	);
	const cells = snapshot.rowCount * expectedSchema.length;
	if (
		cells * Math.max(1, steps.length) > 80_000_000 ||
		(globalStep && cells > 500_000)
	) {
		return unavailable("verifier_budget_exhausted");
	}
	const pageSize = globalStep
		? snapshot.rowCount || 1
		: Math.max(1, Math.floor(65_536 / expectedSchema.length));
	const dedupKeys = new Map<string, Set<string>>();
	let keyBytes = 0;
	let afterRid = 0;
	let expectedCount = 0;
	let sourceCount = 0;
	const totals = new Map<string, StepEffectSummary>();

	for (;;) {
		checkCancelled();
		const raw = await stage.readRaw(afterRid, pageSize);
		const lastRid = raw.at(-1)?.rid;
		if (lastRid === undefined && (afterRid > 0 || snapshot.rowCount > 0)) break;
		let state: StageState = {
			...empty,
			rows: raw.map(
				(row): CanonicalRow => ({
					rid: row.rid,
					locator: { kind: "csv", record: row.rid + 1, startLine: row.rid + 1 },
					cells: Object.fromEntries(
						snapshot.columns.map((col, i) => [
							col.columnId,
							decodeColumnarCell(row.values[i] ?? null, col),
						]),
					),
				}),
			),
		};
		for (const step of steps) {
			checkCancelled();
			const input = state.rows.length;
			let effect: StepEffectSummary;
			if (step.op === "deduplicate" && !globalStep) {
				const keys = dedupKeys.get(step.id) ?? new Set<string>();
				dedupKeys.set(step.id, keys);
				const columns =
					step.mode === "key"
						? (step.columnIds ?? [])
						: state.columns.map((c) => c.columnId);
				let incomplete = 0;
				state.rows = state.rows.filter((row) => {
					if (
						step.mode === "key" &&
						columns.some((id) =>
							isCellMissingByPolicy(row.cells[id], id, policy),
						)
					) {
						incomplete++;
						return true;
					}
					const key = JSON.stringify(
						columns.map((id) => canonicalCellKey(row.cells[id])),
					);
					if (keys.has(key)) return false;
					keys.add(key);
					keyBytes += key.length * 2;
					return true;
				});
				if (keyBytes > 128 * 1024 * 1024)
					return unavailable("verifier_key_budget_exhausted");
				effect = {
					stepId: step.id,
					op: step.op,
					inputRowCount: input,
					outputRowCount: state.rows.length,
					removedRowCount: input - state.rows.length,
					modifiedCellCount: 0,
					flaggedCellCount: 0,
					unknownCount: incomplete,
					writtenColumns: [],
					warnings: [],
				};
			} else {
				const result = executePlanStep(state, step, policy);
				state = result.nextState;
				effect = result.effect;
			}
			const total = totals.get(step.id);
			if (total) {
				total.inputRowCount += effect.inputRowCount;
				total.outputRowCount += effect.outputRowCount;
				total.removedRowCount += effect.removedRowCount;
				total.modifiedCellCount += effect.modifiedCellCount;
				total.flaggedCellCount += effect.flaggedCellCount;
				total.unknownCount += effect.unknownCount;
			} else {
				totals.set(step.id, { ...effect, warnings: [] });
			}
		}
		if (!aggregateViewsEqual(state.aggregateViews, stage.aggregateViews)) {
			return mismatch("aggregate_view_mismatch");
		}
		const observed = await stage.readStage(afterRid, lastRid ?? 0);
		if (observed.length !== state.rows.length) {
			return mismatch("row_set_mismatch", {
				afterRid,
				throughRid: lastRid ?? 0,
			});
		}
		for (const [i, expected] of state.rows.entries()) {
			const actual = observed[i];
			if (!actual || actual.rid !== expected.rid)
				return mismatch("rid_identity_mismatch", { rid: expected.rid });
			for (const [ordinal, col] of state.columns.entries()) {
				if (
					encodeCell(expected.cells[col.columnId]) !== actual.values[ordinal]
				) {
					return mismatch("cell_value_mismatch", {
						rid: expected.rid,
						columnId: col.columnId,
					});
				}
			}
		}
		sourceCount += raw.length;
		expectedCount += state.rows.length;
		if (globalStep || lastRid === undefined) break;
		afterRid = lastRid;
	}
	checkCancelled();
	if (sourceCount !== snapshot.rowCount)
		return unavailable("raw_readback_incomplete");
	if (expectedCount !== stage.rowCount)
		return mismatch("row_count_mismatch", {
			expectedCount,
			observedCount: stage.rowCount,
		});
	const observedEffects = stage.stepEffects.map(
		({ warnings: _warnings, ...effect }) => effect,
	);
	const expectedEffects = [...totals.values()].map(
		({ warnings: _warnings, ...effect }) => effect,
	);
	if (
		canonicalJsonStringify(expectedEffects) !==
		canonicalJsonStringify(observedEffects)
	) {
		const index = expectedEffects.findIndex(
			(effect, i) =>
				canonicalJsonStringify(effect) !==
				canonicalJsonStringify(observedEffects[i]),
		);
		return mismatch("step_effect_mismatch", {
			stepId: expectedEffects[index]?.stepId ?? "",
		});
	}
	return null;
}

function aggregateViewsEqual(
	expected: StageState["aggregateViews"],
	observed: StageState["aggregateViews"],
): boolean {
	const normalize = (views: StageState["aggregateViews"]) =>
		Object.fromEntries(
			Object.entries(views).map(([id, view]) => [
				id,
				{
					columns: view.columns,
					unit: view.unit,
					rows: view.rows
						.map((row) =>
							canonicalJsonStringify(
								Object.fromEntries(
									Object.entries(row).map(([key, value]) => [
										key,
										typeof value === "number"
											? Number(value.toFixed(4))
											: value,
									]),
								),
							),
						)
						.sort(),
				},
			]),
		);
	return (
		canonicalJsonStringify(normalize(expected)) ===
		canonicalJsonStringify(normalize(observed))
	);
}
