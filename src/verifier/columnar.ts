import {
	executePlanStep,
	roundDecimal,
	type StageReferenceTable,
	type StageState,
} from "../compiler/transforms.ts";
import {
	BUDGET_LIMITS,
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellDisplay,
	canonicalCellEquals,
	canonicalCellKey,
	canonicalCellToNumber,
	canonicalJsonStringify,
	createFault,
	type Fault,
	foldVi,
	interpolateQuantile,
	isNullishCell,
	type Plan,
	type PlanStep,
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

const MAX_KEY_BYTES = 128 * 1024 * 1024;

function needsGlobalPreScan(step: PlanStep): boolean {
	return (
		(step.op === "fill_missing" && step.source.kind === "statistic") ||
		(step.op === "standardize_categories" && step.mode === "key_collision") ||
		(step.op === "deduplicate" && step.keep === "most_complete")
	);
}

function isGlobalOperation(step: PlanStep): boolean {
	return (
		step.op === "aggregate_group" ||
		step.op === "lookup_join" ||
		needsGlobalPreScan(step) ||
		(step.op === "deduplicate" && step.fuzzy === true)
	);
}

function normalizeFuzzyFold(value: string): string {
	return foldVi(value)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

function dedupTupleKey(
	row: CanonicalRow,
	columns: readonly string[],
	fuzzy: boolean,
): string {
	return columns
		.map((cid) =>
			fuzzy
				? normalizeFuzzyFold(canonicalCellDisplay(row.cells[cid]))
				: canonicalCellKey(row.cells[cid]),
		)
		.join("\u001f");
}

function rowCompletenessScore(
	row: CanonicalRow,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
): number {
	let score = 0;
	for (const col of columns) {
		if (!isCellMissingByPolicy(row.cells[col.columnId], col.columnId, policy)) {
			score += 1;
		}
	}
	return score;
}

interface PrecomputedStepState {
	fillCells: Map<number, CanonicalCell | null>;
	categoryClusters: Map<number, Map<string, string>>;
	keepRids: Map<number, Set<number>>;
}

interface AggregateGroupAcc {
	minRid: number;
	keyValues: Record<string, string | null>;
	rowCount: number;
	validCount: number;
	sum: number;
	min: number;
	max: number;
	nums: number[];
	dimBlocked: boolean;
	firstDimCell?: CanonicalCell;
	hasFirstDim: boolean;
}

interface AggregateStepAcc {
	step: Extract<PlanStep, { op: "aggregate_group" }>;
	groups: Map<string, AggregateGroupAcc>;
	numericBytes: number;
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

function completePage(
	rows: readonly PhysicalRow[],
	afterRid: number,
	width: number,
) {
	for (const row of rows) {
		if (
			!Number.isSafeInteger(row.rid) ||
			row.rid <= afterRid ||
			row.values.length !== width
		)
			return false;
		afterRid = row.rid;
	}
	return true;
}

function buildPageState(
	raw: readonly PhysicalRow[],
	snapshot: SnapshotDescriptor,
	empty: StageState,
): StageState {
	return {
		...empty,
		rows: raw.map((row): CanonicalRow => {
			// Avoid a temporary entry array per cell on every scan.
			const cells: Record<string, CanonicalCell> = {};
			let ordinal = 0;
			for (const col of snapshot.columns) {
				cells[col.columnId] = decodeColumnarCell(
					row.values[ordinal++] ?? null,
					col,
				);
			}
			return {
				rid: row.rid,
				locator: { kind: "csv", record: row.rid + 1, startLine: row.rid + 1 },
				cells,
			};
		}),
	};
}

function accumulateAggregatePage(
	acc: AggregateStepAcc,
	state: StageState,
	policy: PolicySnapshot,
): StepEffectSummary {
	const { step, groups } = acc;
	const dimensionId = step.dimension?.columnId;
	for (const row of state.rows) {
		const hasMissingKey = step.groupColumnIds.some((cid) =>
			isCellMissingByPolicy(row.cells[cid], cid, policy),
		);
		if (hasMissingKey && !step.includeMissingGroup) continue;
		const groupKey = step.groupColumnIds
			.map((cid) => canonicalCellKey(row.cells[cid]))
			.join("\u001f");
		let grp = groups.get(groupKey);
		if (!grp) {
			const keyValues: Record<string, string | null> = {};
			for (const cid of step.groupColumnIds) {
				const cell = row.cells[cid];
				keyValues[cid] = isNullishCell(cell)
					? null
					: canonicalCellDisplay(cell);
			}
			grp = {
				minRid: row.rid,
				keyValues,
				rowCount: 0,
				validCount: 0,
				sum: 0,
				min: Infinity,
				max: -Infinity,
				nums: [],
				dimBlocked: false,
				hasFirstDim: false,
			};
			groups.set(groupKey, grp);
		}
		grp.rowCount += 1;
		if (dimensionId && !step.aggregation.startsWith("count")) {
			const dimCell = row.cells[dimensionId];
			if (isCellMissingByPolicy(dimCell, dimensionId, policy)) {
				grp.dimBlocked = true;
			} else if (!grp.hasFirstDim) {
				grp.firstDimCell = dimCell;
				grp.hasFirstDim = true;
			} else if (!canonicalCellEquals(dimCell, grp.firstDimCell)) {
				grp.dimBlocked = true;
			}
		}
		if (step.measureColumnId) {
			const n = canonicalCellToNumber(row.cells[step.measureColumnId]);
			if (n !== null) {
				grp.validCount += 1;
				if (step.aggregation === "sum" || step.aggregation === "mean") {
					grp.sum += n;
				} else if (step.aggregation === "min" && n < grp.min) {
					grp.min = n;
				} else if (step.aggregation === "max" && n > grp.max) {
					grp.max = n;
				} else if (step.aggregation === "median") {
					grp.nums.push(n);
					acc.numericBytes += 8;
				}
			}
		}
	}
	return {
		stepId: step.id,
		op: step.op,
		inputRowCount: state.rows.length,
		outputRowCount: state.rows.length,
		removedRowCount: 0,
		modifiedCellCount: 0,
		flaggedCellCount: 0,
		unknownCount: 0,
		writtenColumns: [],
		warnings: [],
	};
}

function finalizeAggregateViews(
	accumulators: ReadonlyMap<string, AggregateStepAcc>,
): StageState["aggregateViews"] {
	const out: StageState["aggregateViews"] = {};
	for (const [stepId, acc] of accumulators) {
		const { step, groups } = acc;
		const metricColName = `${step.aggregation}${step.measureColumnId ? `_${step.measureColumnId}` : ""}`;
		const sortedEntries = [...groups.entries()].sort(([kA, a], [kB, b]) =>
			kA !== kB ? (kA < kB ? -1 : 1) : a.minRid - b.minRid,
		);
		const viewRows: Record<string, string | number | null>[] = [];
		for (const [, grp] of sortedEntries) {
			let metricValue: number | null = null;
			if (grp.dimBlocked) {
				metricValue = null;
			} else if (step.aggregation === "count_rows") {
				metricValue = grp.rowCount;
			} else if (step.aggregation === "count_valid") {
				metricValue = grp.validCount;
			} else if (grp.validCount > 0) {
				if (step.aggregation === "sum") metricValue = grp.sum;
				else if (step.aggregation === "mean")
					metricValue = grp.sum / grp.validCount;
				else if (step.aggregation === "min") metricValue = grp.min;
				else if (step.aggregation === "max") metricValue = grp.max;
				else if (step.aggregation === "median") {
					grp.nums.sort((a, b) => a - b);
					metricValue = interpolateQuantile(grp.nums, 0.5);
				}
			}
			viewRows.push({
				...grp.keyValues,
				[metricColName]: metricValue,
			});
		}
		out[stepId] = {
			stepId,
			columns: [...step.groupColumnIds, metricColName],
			rows: viewRows,
			unit: step.unit,
		};
	}
	return out;
}

function applyStreamingStep(
	state: StageState,
	step: PlanStep,
	stepIdx: number,
	policy: PolicySnapshot,
	precomputed: PrecomputedStepState,
	dedupKeys: Map<string, Set<string>>,
	keyBytesRef: { value: number },
	aggAccumulators?: Map<string, AggregateStepAcc>,
): { nextState: StageState; effect: StepEffectSummary } | { fault: Fault } {
	const input = state.rows.length;

	if (step.op === "aggregate_group" && aggAccumulators) {
		let acc = aggAccumulators.get(step.id);
		if (!acc) {
			acc = { step, groups: new Map(), numericBytes: 0 };
			aggAccumulators.set(step.id, acc);
		}
		const effect = accumulateAggregatePage(acc, state, policy);
		if (acc.numericBytes > MAX_KEY_BYTES) {
			return {
				fault: createFault({
					code: "UNVERIFIABLE",
					phase: "VERIFY",
					reason: "verifier_key_budget_exhausted",
				}),
			};
		}
		return { nextState: state, effect };
	}

	if (step.op === "deduplicate") {
		const columns =
			step.mode === "key"
				? (step.columnIds ?? [])
				: state.columns.map((c) => c.columnId);
		const isFuzzy = step.fuzzy === true;
		let incomplete = 0;

		if (step.keep === "most_complete") {
			const keepRids = precomputed.keepRids.get(stepIdx) ?? new Set<number>();
			const kept = state.rows.filter((row) => {
				if (
					step.mode === "key" &&
					columns.some((id) => isCellMissingByPolicy(row.cells[id], id, policy))
				) {
					incomplete++;
					return true;
				}
				return keepRids.has(row.rid);
			});
			return {
				nextState: { ...state, rows: kept },
				effect: {
					stepId: step.id,
					op: step.op,
					inputRowCount: input,
					outputRowCount: kept.length,
					removedRowCount: input - kept.length,
					modifiedCellCount: 0,
					flaggedCellCount: 0,
					unknownCount: incomplete,
					writtenColumns: [],
					warnings: [],
				},
			};
		}

		const keys = dedupKeys.get(step.id) ?? new Set<string>();
		dedupKeys.set(step.id, keys);
		const kept = state.rows.filter((row) => {
			if (
				step.mode === "key" &&
				columns.some((id) => isCellMissingByPolicy(row.cells[id], id, policy))
			) {
				incomplete++;
				return true;
			}
			const key = dedupTupleKey(row, columns, isFuzzy);
			if (keys.has(key)) return false;
			keys.add(key);
			keyBytesRef.value += key.length * 2;
			return true;
		});
		if (keyBytesRef.value > MAX_KEY_BYTES) {
			return {
				fault: createFault({
					code: "UNVERIFIABLE",
					phase: "VERIFY",
					reason: "verifier_key_budget_exhausted",
				}),
			};
		}
		return {
			nextState: { ...state, rows: kept },
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount: input,
				outputRowCount: kept.length,
				removedRowCount: input - kept.length,
				modifiedCellCount: 0,
				flaggedCellCount: 0,
				unknownCount: incomplete,
				writtenColumns: [],
				warnings: [],
			},
		};
	}

	if (step.op === "fill_missing" && step.source.kind === "statistic") {
		const fillCell = precomputed.fillCells.get(stepIdx) ?? null;
		let modified = 0;
		const nextRows = fillCell
			? state.rows.map((row) => {
					if (
						isCellMissingByPolicy(
							row.cells[step.columnId],
							step.columnId,
							policy,
						)
					) {
						modified += 1;
						return {
							...row,
							cells: { ...row.cells, [step.columnId]: { ...fillCell } },
						};
					}
					return row;
				})
			: state.rows;
		return {
			nextState: { ...state, rows: nextRows },
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount: input,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount: modified,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings: [],
			},
		};
	}

	if (step.op === "standardize_categories" && step.mode === "key_collision") {
		const clusterCanonical =
			precomputed.categoryClusters.get(stepIdx) ?? new Map<string, string>();
		let modified = 0;
		const nextRows = state.rows.map((row) => {
			const cell = row.cells[step.columnId];
			if (!cell || isCellMissingByPolicy(cell, step.columnId, policy)) {
				return row;
			}
			const origDisplay = canonicalCellDisplay(cell);
			const fp = normalizeFuzzyFold(origDisplay.trim());
			const replacement = fp ? clusterCanonical.get(fp) : undefined;
			if (replacement !== undefined && replacement !== origDisplay) {
				modified += 1;
				return {
					...row,
					cells: {
						...row.cells,
						[step.columnId]: { tag: "text" as const, value: replacement },
					},
				};
			}
			return row;
		});
		return {
			nextState: { ...state, rows: nextRows },
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount: input,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount: modified,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings: [],
			},
		};
	}

	return executePlanStep(state, step, policy);
}

async function runGlobalPreScan(
	snapshot: SnapshotDescriptor,
	steps: readonly PlanStep[],
	policy: PolicySnapshot,
	stage: ColumnarReadback,
	empty: StageState,
	pageSize: number,
	checkCancelled: () => void,
): Promise<
	{ ok: true; precomputed: PrecomputedStepState } | { ok: false; fault: Fault }
> {
	const precomputed: PrecomputedStepState = {
		fillCells: new Map(),
		categoryClusters: new Map(),
		keepRids: new Map(),
	};

	for (let gi = 0; gi < steps.length; gi++) {
		const target = steps[gi]!;
		if (!needsGlobalPreScan(target)) continue;

		const prefixDedup = new Map<string, Set<string>>();
		const keyBytesRef = { value: 0 };
		let afterRid = 0;

		let scanned = 0;
		const fillNums: number[] = [];
		let fillSum = 0;
		let fillCount = 0;
		const clusters = new Map<string, Map<string, number>>();
		const firstSeen = new Map<string, string>();
		const bestByKey = new Map<string, { rid: number; score: number }>();

		for (;;) {
			checkCancelled();
			const raw = await stage.readRaw(afterRid, pageSize);
			scanned += raw.length;
			if (
				scanned > snapshot.rowCount ||
				!completePage(raw, afterRid, snapshot.columns.length)
			)
				return {
					ok: false,
					fault: createFault({
						code: "UNVERIFIABLE",
						phase: "VERIFY",
						reason: "raw_readback_incomplete",
					}),
				};
			const lastRid = raw.at(-1)?.rid;
			if (lastRid === undefined && (afterRid > 0 || snapshot.rowCount > 0))
				break;

			let state = buildPageState(raw, snapshot, empty);
			for (let si = 0; si < gi; si++) {
				checkCancelled();
				const step = steps[si]!;
				if (step.op === "aggregate_group") continue;
				const applied = applyStreamingStep(
					state,
					step,
					si,
					policy,
					precomputed,
					prefixDedup,
					keyBytesRef,
				);
				if ("fault" in applied) return { ok: false, fault: applied.fault };
				state = applied.nextState;
			}

			if (target.op === "fill_missing" && target.source.kind === "statistic") {
				for (const row of state.rows) {
					const c = row.cells[target.columnId];
					if (isCellMissingByPolicy(c, target.columnId, policy)) continue;
					const n = canonicalCellToNumber(c);
					if (n !== null) {
						if (target.source.stat === "median") {
							fillNums.push(n);
							if (fillNums.length * 8 > MAX_KEY_BYTES) {
								return {
									ok: false,
									fault: createFault({
										code: "UNVERIFIABLE",
										phase: "VERIFY",
										reason: "verifier_key_budget_exhausted",
									}),
								};
							}
						} else {
							fillSum += n;
							fillCount += 1;
						}
					}
				}
			} else if (
				target.op === "standardize_categories" &&
				target.mode === "key_collision"
			) {
				for (const row of state.rows) {
					const cell = row.cells[target.columnId];
					if (!cell || isCellMissingByPolicy(cell, target.columnId, policy))
						continue;
					const rawVal = canonicalCellDisplay(cell).trim();
					if (!rawVal) continue;
					const fp = normalizeFuzzyFold(rawVal);
					if (!fp) continue;
					if (!firstSeen.has(fp)) {
						firstSeen.set(fp, rawVal);
						keyBytesRef.value += (fp.length + rawVal.length) * 2;
					}
					let freq = clusters.get(fp);
					if (!freq) {
						freq = new Map<string, number>();
						clusters.set(fp, freq);
					}
					if (!freq.has(rawVal)) {
						keyBytesRef.value += rawVal.length * 2;
					}
					freq.set(rawVal, (freq.get(rawVal) ?? 0) + 1);
				}
			} else if (
				target.op === "deduplicate" &&
				target.keep === "most_complete"
			) {
				const keyCols =
					target.mode === "whole_row"
						? state.columns.map((c) => c.columnId)
						: (target.columnIds ?? []);
				const isFuzzy = target.fuzzy === true;
				for (const row of state.rows) {
					if (
						target.mode === "key" &&
						keyCols.some((cid) =>
							isCellMissingByPolicy(row.cells[cid], cid, policy),
						)
					) {
						continue;
					}
					const tupleKey = dedupTupleKey(row, keyCols, isFuzzy);
					const score = rowCompletenessScore(row, state.columns, policy);
					const existing = bestByKey.get(tupleKey);
					if (!existing) {
						bestByKey.set(tupleKey, { rid: row.rid, score });
						keyBytesRef.value += tupleKey.length * 2 + 16;
					} else if (score > existing.score) {
						bestByKey.set(tupleKey, { rid: row.rid, score });
					}
				}
			}

			if (keyBytesRef.value > MAX_KEY_BYTES) {
				return {
					ok: false,
					fault: createFault({
						code: "UNVERIFIABLE",
						phase: "VERIFY",
						reason: "verifier_key_budget_exhausted",
					}),
				};
			}

			if (lastRid === undefined) break;
			afterRid = lastRid;
		}

		if (scanned !== snapshot.rowCount)
			return {
				ok: false,
				fault: createFault({
					code: "UNVERIFIABLE",
					phase: "VERIFY",
					reason: "raw_readback_incomplete",
				}),
			};
		if (target.op === "fill_missing" && target.source.kind === "statistic") {
			let fillCell: CanonicalCell | null = null;
			if (target.source.stat === "median" && fillNums.length > 0) {
				fillNums.sort((a, b) => a - b);
				const statVal = interpolateQuantile(fillNums, 0.5);
				fillCell = Number.isInteger(statVal)
					? { tag: "integer", value: String(statVal) }
					: {
							tag: "decimal",
							value: roundDecimal(statVal, target.source.scale),
						};
			} else if (target.source.stat === "mean" && fillCount > 0) {
				const statVal = fillSum / fillCount;
				fillCell = Number.isInteger(statVal)
					? { tag: "integer", value: String(statVal) }
					: {
							tag: "decimal",
							value: roundDecimal(statVal, target.source.scale),
						};
			}
			precomputed.fillCells.set(gi, fillCell);
		} else if (
			target.op === "standardize_categories" &&
			target.mode === "key_collision"
		) {
			const clusterCanonical = new Map<string, string>();
			for (const [fp, freq] of clusters) {
				if (target.canonicalChoice === "first_seen") {
					clusterCanonical.set(fp, firstSeen.get(fp) ?? "");
				} else {
					const sorted = [...freq.entries()].sort((a, b) =>
						b[1] !== a[1]
							? b[1] - a[1]
							: a[0] < b[0]
								? -1
								: a[0] > b[0]
									? 1
									: 0,
					);
					const best = sorted[0]?.[0];
					if (best) clusterCanonical.set(fp, best);
				}
			}
			precomputed.categoryClusters.set(gi, clusterCanonical);
		} else if (target.op === "deduplicate" && target.keep === "most_complete") {
			precomputed.keepRids.set(
				gi,
				new Set([...bestByKey.values()].map((v) => v.rid)),
			);
		}
	}

	return { ok: true, precomputed };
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

	const globalStep = steps.some(isGlobalOperation);
	const cells = snapshot.rowCount * expectedSchema.length;
	if (cells > BUDGET_LIMITS.maxLogicalCells) {
		return unavailable("verifier_budget_exhausted");
	}

	const singlePageDirect = globalStep && cells <= 500_000;
	const pageSize = singlePageDirect
		? snapshot.rowCount || 1
		: Math.max(1, Math.floor(65_536 / Math.max(1, expectedSchema.length)));

	let precomputed: PrecomputedStepState = {
		fillCells: new Map(),
		categoryClusters: new Map(),
		keepRids: new Map(),
	};
	if (!singlePageDirect && steps.some(needsGlobalPreScan)) {
		const pre = await runGlobalPreScan(
			snapshot,
			steps,
			policy,
			stage,
			empty,
			pageSize,
			checkCancelled,
		);
		if (!pre.ok) return pre.fault;
		precomputed = pre.precomputed;
	}

	const dedupKeys = new Map<string, Set<string>>();
	const keyBytesRef = { value: 0 };
	const aggAccumulators = new Map<string, AggregateStepAcc>();
	let afterRid = 0;
	let expectedCount = 0;
	let sourceCount = 0;
	const totals = new Map<string, StepEffectSummary>();

	for (;;) {
		checkCancelled();
		const raw = await stage.readRaw(afterRid, pageSize);
		if (
			sourceCount + raw.length > snapshot.rowCount ||
			!completePage(raw, afterRid, snapshot.columns.length)
		)
			return unavailable("raw_readback_incomplete");
		const lastRid = raw.at(-1)?.rid;
		if (lastRid === undefined && (afterRid > 0 || snapshot.rowCount > 0)) break;
		let state = buildPageState(raw, snapshot, empty);

		for (let stepIdx = 0; stepIdx < steps.length; stepIdx++) {
			checkCancelled();
			const step = steps[stepIdx]!;
			let effect: StepEffectSummary;
			if (singlePageDirect) {
				const result = executePlanStep(state, step, policy);
				state = result.nextState;
				effect = result.effect;
			} else {
				const applied = applyStreamingStep(
					state,
					step,
					stepIdx,
					policy,
					precomputed,
					dedupKeys,
					keyBytesRef,
					aggAccumulators,
				);
				if ("fault" in applied) return applied.fault;
				state = applied.nextState;
				effect = applied.effect;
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

		if (
			singlePageDirect &&
			!aggregateViewsEqual(state.aggregateViews, stage.aggregateViews)
		) {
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
			if (actual.values.length !== state.columns.length)
				return mismatch("schema_mismatch");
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
		if (singlePageDirect || lastRid === undefined) break;
		afterRid = lastRid;
	}
	checkCancelled();
	if (
		!singlePageDirect &&
		!aggregateViewsEqual(
			finalizeAggregateViews(aggAccumulators),
			stage.aggregateViews,
		)
	) {
		return mismatch("aggregate_view_mismatch");
	}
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
