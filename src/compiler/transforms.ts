import {
	compareConfirmedFormula,
	evaluateRoundedDecimal,
} from "../domain/decimal-formula.ts";
import {
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellDisplay,
	canonicalCellEquals,
	canonicalCellKey,
	canonicalCellToNumber,
	type DiagnosticRecord,
	extractDictArrayGenres,
	type FilterPredicate,
	type FormulaExprAst,
	foldVi,
	interpolateQuantile,
	isNullishCell,
	lookupJoinDerivedColId,
	maskPiiValue,
	type PlanStep,
	type PolicySnapshot,
	type StepEffectSummary,
	type TypedLiteral,
} from "../domain/index.ts";
import {
	dimensionWarning,
	normalizationCollisionWarning,
	profileDecision,
	textRuleWarning,
} from "../domain/normalization-warning.ts";
import { isCellMissingByPolicy } from "../profiler/profile.ts";

export interface AggregateViewData {
	stepId: string;
	columns: string[];
	rows: Record<string, string | number | null>[];
	unit?: string;
}

export interface StageReferenceTable {
	name: string;
	columns: ColumnDescriptor[];
	rows: CanonicalRow[];
}

export interface StageState {
	columns: ColumnDescriptor[];
	rows: CanonicalRow[];
	aggregateViews: Record<string, AggregateViewData>;
	referenceTable?: StageReferenceTable | null;
}

export interface StepExecutionResult {
	nextState: StageState;
	effect: StepEffectSummary;
}

function sampleRid(sample: number[], rid: number): void {
	if (sample.length < 500) sample.push(rid);
}

function withUpdatedCell(
	row: CanonicalRow,
	columnId: string,
	cell: CanonicalCell,
): CanonicalRow {
	return {
		rid: row.rid,
		locator: row.locator,
		cells: {
			...row.cells,
			[columnId]: cell,
		},
	};
}

export function roundDecimal(
	value: number,
	scale: number,
	mode: "half_up" | "half_even" = "half_up",
): string {
	const factor = 10 ** scale;
	const scaled = value * factor;
	let rounded: number;
	if (mode === "half_even") {
		const floor = Math.floor(scaled);
		const diff = Math.abs(scaled - floor);
		if (Math.abs(diff - 0.5) < 1e-12) {
			rounded = floor % 2 === 0 ? floor : floor + 1;
		} else {
			rounded = Math.round(scaled);
		}
	} else {
		rounded = Math.sign(scaled) * Math.floor(Math.abs(scaled) + 0.5 + 1e-12);
	}
	const result = rounded / factor;
	return scale === 0 ? String(Math.trunc(result)) : result.toFixed(scale);
}

function literalToCell(lit: TypedLiteral): CanonicalCell {
	switch (lit.tag) {
		case "text":
			return { tag: "text", value: lit.value };
		case "boolean":
			return { tag: "boolean", value: lit.value };
		case "integer":
			return { tag: "integer", value: lit.value };
		case "decimal":
			return {
				tag: "decimal",
				value: lit.value,
				...(lit.unit ? { unit: lit.unit } : {}),
			};
		case "date":
			return { tag: "date", value: lit.value };
		case "null":
			return { tag: "null" };
	}
}

type TriState = "true" | "false" | "unknown";

function compareCellToLiteral(
	cell: CanonicalCell | undefined,
	op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte",
	lit: TypedLiteral,
	columnId: string,
	policy: PolicySnapshot,
): TriState {
	if (
		!cell ||
		isCellMissingByPolicy(cell, columnId, policy) ||
		cell.tag === "error"
	) {
		return "unknown";
	}
	if (lit.tag === "null") {
		return "unknown";
	}

	// Numeric comparison (integer/decimal)
	if (
		(lit.tag === "integer" || lit.tag === "decimal") &&
		(cell.tag === "integer" || cell.tag === "decimal")
	) {
		if (
			lit.tag === "decimal" &&
			lit.unit &&
			cell.tag === "decimal" &&
			cell.unit &&
			lit.unit !== cell.unit
		) {
			return "unknown";
		}
		const lhs = Number(cell.value);
		const rhs = Number(lit.value);
		if (!Number.isFinite(lhs) || !Number.isFinite(rhs)) return "unknown";
		switch (op) {
			case "eq":
				return lhs === rhs ? "true" : "false";
			case "neq":
				return lhs !== rhs ? "true" : "false";
			case "lt":
				return lhs < rhs ? "true" : "false";
			case "lte":
				return lhs <= rhs ? "true" : "false";
			case "gt":
				return lhs > rhs ? "true" : "false";
			case "gte":
				return lhs >= rhs ? "true" : "false";
		}
	}

	// Date comparison (ISO YYYY-MM-DD lexicographic order matches chronological order)
	if (lit.tag === "date" && cell.tag === "date") {
		const lhs = cell.value;
		const rhs = lit.value;
		switch (op) {
			case "eq":
				return lhs === rhs ? "true" : "false";
			case "neq":
				return lhs !== rhs ? "true" : "false";
			case "lt":
				return lhs < rhs ? "true" : "false";
			case "lte":
				return lhs <= rhs ? "true" : "false";
			case "gt":
				return lhs > rhs ? "true" : "false";
			case "gte":
				return lhs >= rhs ? "true" : "false";
		}
	}

	// Text / boolean equality
	if (lit.tag === "text" && cell.tag === "text") {
		if (op === "eq") return cell.value === lit.value ? "true" : "false";
		if (op === "neq") return cell.value !== lit.value ? "true" : "false";
		if (op === "lt") return cell.value < lit.value ? "true" : "false";
		if (op === "lte") return cell.value <= lit.value ? "true" : "false";
		if (op === "gt") return cell.value > lit.value ? "true" : "false";
		return cell.value >= lit.value ? "true" : "false";
	}

	if (lit.tag === "boolean" && cell.tag === "boolean") {
		if (op === "eq") return cell.value === lit.value ? "true" : "false";
		if (op === "neq") return cell.value !== lit.value ? "true" : "false";
	}

	return "unknown";
}

export function evaluatePredicateTriState(
	row: CanonicalRow,
	predicate: FilterPredicate,
	policy: PolicySnapshot,
): TriState {
	switch (predicate.kind) {
		case "null_check": {
			const missing = isCellMissingByPolicy(
				row.cells[predicate.columnId],
				predicate.columnId,
				policy,
			);
			if (predicate.op === "is_null") return missing ? "true" : "false";
			return missing ? "false" : "true";
		}
		case "compare":
			return compareCellToLiteral(
				row.cells[predicate.columnId],
				predicate.op,
				predicate.value,
				predicate.columnId,
				policy,
			);
		case "in": {
			const cell = row.cells[predicate.columnId];
			if (!cell || isCellMissingByPolicy(cell, predicate.columnId, policy))
				return "unknown";
			let sawUnknown = false;
			for (const lit of predicate.values) {
				const res = compareCellToLiteral(
					cell,
					"eq",
					lit,
					predicate.columnId,
					policy,
				);
				if (res === "true") return "true";
				if (res === "unknown") sawUnknown = true;
			}
			return sawUnknown ? "unknown" : "false";
		}
		case "not": {
			const res = evaluatePredicateTriState(row, predicate.child, policy);
			if (res === "true") return "false";
			if (res === "false") return "true";
			return "unknown";
		}
		case "and": {
			let sawUnknown = false;
			for (const child of predicate.children) {
				const res = evaluatePredicateTriState(row, child, policy);
				if (res === "false") return "false";
				if (res === "unknown") sawUnknown = true;
			}
			return sawUnknown ? "unknown" : "true";
		}
		case "or": {
			let sawUnknown = false;
			for (const child of predicate.children) {
				const res = evaluatePredicateTriState(row, child, policy);
				if (res === "true") return "true";
				if (res === "unknown") sawUnknown = true;
			}
			return sawUnknown ? "unknown" : "false";
		}
	}
}

export function evaluateFormulaAstRow(
	ast: FormulaExprAst,
	row: CanonicalRow,
): { ok: true; value: number } | { ok: false; reason: string } {
	switch (ast.kind) {
		case "literal": {
			const n = Number(ast.value);
			return Number.isFinite(n)
				? { ok: true, value: n }
				: { ok: false, reason: "non_finite_literal" };
		}
		case "column": {
			const cell = row.cells[ast.columnId];
			const n = canonicalCellToNumber(cell);
			if (n === null) return { ok: false, reason: "non_numeric_operand" };
			return { ok: true, value: n };
		}
		case "unary": {
			const inner = evaluateFormulaAstRow(ast.operand, row);
			if (!inner.ok) return inner;
			return { ok: true, value: ast.op === "-" ? -inner.value : inner.value };
		}
		case "binary": {
			const left = evaluateFormulaAstRow(ast.left, row);
			if (!left.ok) return left;
			const right = evaluateFormulaAstRow(ast.right, row);
			if (!right.ok) return right;
			if (ast.op === "/") {
				if (right.value === 0) return { ok: false, reason: "division_by_zero" };
				return { ok: true, value: left.value / right.value };
			}
			if (ast.op === "+") return { ok: true, value: left.value + right.value };
			if (ast.op === "-") return { ok: true, value: left.value - right.value };
			return { ok: true, value: left.value * right.value };
		}
		case "sum": {
			let total = 0;
			for (const arg of ast.args) {
				const val = evaluateFormulaAstRow(arg, row);
				if (!val.ok) return val;
				total += val.value;
			}
			return { ok: true, value: total };
		}
	}
}

function isValidCalendarDate(
	year: number,
	month: number,
	day: number,
): boolean {
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const dt = new Date(Date.UTC(year, month - 1, day));
	return (
		dt.getUTCFullYear() === year &&
		dt.getUTCMonth() === month - 1 &&
		dt.getUTCDate() === day
	);
}

function formatIsoDate(year: number, month: number, day: number): string {
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function excelSerialToIso(
	serial: number,
	system: "1900" | "1904",
): { ok: true; iso: string } | { ok: false; code: "DAT06" | "DAT01" } {
	if (!Number.isInteger(serial) || serial < 0)
		return { ok: false, code: "DAT01" };
	if (system === "1900") {
		if (serial === 60) return { ok: false, code: "DAT06" }; // Excel 1900 leap-year bug
		const offsetDays = serial < 60 ? serial : serial - 1;
		const baseMs = Date.UTC(1899, 11, 31);
		const dt = new Date(baseMs + offsetDays * 86_400_000);
		return {
			ok: true,
			iso: formatIsoDate(
				dt.getUTCFullYear(),
				dt.getUTCMonth() + 1,
				dt.getUTCDate(),
			),
		};
	}
	const baseMs = Date.UTC(1904, 0, 1);
	const dt = new Date(baseMs + serial * 86_400_000);
	return {
		ok: true,
		iso: formatIsoDate(
			dt.getUTCFullYear(),
			dt.getUTCMonth() + 1,
			dt.getUTCDate(),
		),
	};
}

export function parseDateWithFormat(
	cell: CanonicalCell,
	inputFormat: "ISO" | "DMY" | "MDY" | "EXCEL_1900" | "EXCEL_1904",
):
	| { ok: true; iso: string }
	| { ok: false; family: "DAT01" | "DAT02" | "DAT06" } {
	if (cell.tag === "date") return { ok: true, iso: cell.value };
	if (inputFormat === "EXCEL_1900" || inputFormat === "EXCEL_1904") {
		const n = canonicalCellToNumber(cell);
		if (n === null) return { ok: false, family: "DAT01" };
		const converted = excelSerialToIso(
			n,
			inputFormat === "EXCEL_1900" ? "1900" : "1904",
		);
		return converted.ok
			? { ok: true, iso: converted.iso }
			: { ok: false, family: converted.code };
	}
	if (cell.tag !== "text") return { ok: false, family: "DAT01" };
	const s = cell.value.trim();
	const isoRe =
		/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

	const isoMatch = isoRe.exec(s);
	if (isoMatch) {
		const y = Number(isoMatch[1]);
		const mo = Number(isoMatch[2]);
		const d = Number(isoMatch[3]);
		if (isoMatch[4] !== undefined) {
			const hh = Number(isoMatch[4]);
			const mm = Number(isoMatch[5]);
			const ss = isoMatch[6] !== undefined ? Number(isoMatch[6]) : 0;
			if (hh > 23 || mm > 59 || ss > 59) {
				return { ok: false, family: "DAT02" };
			}
		}
		return isValidCalendarDate(y, mo, d)
			? { ok: true, iso: formatIsoDate(y, mo, d) }
			: { ok: false, family: "DAT02" };
	}

	if (inputFormat === "ISO") {
		return { ok: false, family: "DAT01" };
	}

	const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
	if (!m) {
		return { ok: false, family: "DAT01" };
	}
	const p1 = Number(m[1]);
	const p2 = Number(m[2]);
	const y = Number(m[3]);
	const day = inputFormat === "DMY" ? p1 : p2;
	const month = inputFormat === "DMY" ? p2 : p1;
	return isValidCalendarDate(y, month, day)
		? { ok: true, iso: formatIsoDate(y, month, day) }
		: { ok: false, family: "DAT02" };
}

export function parseCurrencyText(
	raw: string,
	locale: "vi-VN" | "en-US",
	currency: string,
): { ok: true; value: number } | { ok: false } {
	let s = raw.trim();
	if (s.length === 0) return { ok: false };

	const rupee = currency === "INR" || /₹|\bINR\b/i.test(s);
	// Strip known currency symbols/codes
	s = s.replace(/(VND|USD|EUR|INR|đ|₫|\$|€|₹)/gi, "").trim();

	// Accounting parentheses (1,000) -> -1,000
	let negative = false;
	if (s.startsWith("(") && s.endsWith(")")) {
		negative = true;
		s = s.slice(1, -1).trim();
	} else if (s.startsWith("-")) {
		negative = true;
		s = s.slice(1).trim();
	} else if (s.startsWith("+")) {
		s = s.slice(1).trim();
	}

	const groupSep = !rupee && locale === "vi-VN" ? "." : ",";
	const decSep = !rupee && locale === "vi-VN" ? "," : ".";

	const parts = s.split(decSep);
	if (parts.length > 2) return { ok: false };
	const intPartRaw = parts[0] ?? "";
	const fracPart = parts[1];

	if (fracPart !== undefined && !/^\d+$/.test(fracPart)) return { ok: false };

	let intPartClean: string;
	if (intPartRaw.includes(groupSep)) {
		const groups = intPartRaw.split(groupSep);
		if (!/^\d{1,3}$/.test(groups[0] ?? "")) return { ok: false };
		const western = groups.slice(1).every((part) => /^\d{3}$/.test(part));
		const indian =
			rupee &&
			(groups[0] ?? "").length <= 2 &&
			/^\d{3}$/.test(groups.at(-1) ?? "") &&
			groups.slice(1, -1).every((part) => /^\d{2}$/.test(part));
		if (!western && !indian) return { ok: false };
		intPartClean = groups.join("");
	} else {
		if (!/^\d+$/.test(intPartRaw)) return { ok: false };
		intPartClean = intPartRaw;
	}

	const normalized = `${negative ? "-" : ""}${intPartClean}${fracPart !== undefined ? `.${fracPart}` : ""}`;
	const num = Number(normalized);
	return Number.isFinite(num) ? { ok: true, value: num } : { ok: false };
}

function toTitleCase(input: string, locale: "vi-VN" | "en-US"): string {
	return input.replace(/\S+/g, (word) => {
		const chars = Array.from(word);
		const first = chars[0] ?? "";
		const rest = chars.slice(1).join("");
		return first.toLocaleUpperCase(locale) + rest.toLocaleLowerCase(locale);
	});
}

/**
 * Execute one normalized allowlist PlanStep deterministically on StageState.
 */
export function executePlanStep(
	state: StageState,
	step: PlanStep,
	policy: PolicySnapshot,
	referenceTable?: StageReferenceTable | null,
): StepExecutionResult {
	const resolvedRef = referenceTable ?? state.referenceTable ?? null;
	const res = executePlanStepInner(
		resolvedRef && !state.referenceTable
			? { ...state, referenceTable: resolvedRef }
			: state,
		step,
		policy,
	);
	if (resolvedRef && !res.nextState.referenceTable) {
		return {
			...res,
			nextState: { ...res.nextState, referenceTable: resolvedRef },
		};
	}
	return res;
}

function executePlanStepInner(
	state: StageState,
	step: PlanStep,
	policy: PolicySnapshot,
): StepExecutionResult {
	const inputRowCount = state.rows.length;
	const warnings: DiagnosticRecord[] = [];
	let modifiedCellCount = 0;
	let flaggedCellCount = 0;
	let unknownCount = 0;

	if (step.op === "rename_column") {
		const nextCols = state.columns.map((c) =>
			c.columnId === step.columnId
				? { ...c, displayLabel: step.newLabel }
				: { ...c },
		);
		return {
			nextState: {
				columns: nextCols,
				rows: state.rows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: inputRowCount,
				removedRowCount: 0,
				modifiedCellCount: 0,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [],
				warnings,
			},
		};
	}

	if (step.op === "deduplicate") {
		const keyCols =
			step.mode === "whole_row"
				? state.columns.map((c) => c.columnId)
				: (step.columnIds ?? []);

		const isFuzzy = step.fuzzy === true;
		const keepMostComplete = step.keep === "most_complete";
		const rowKeyFor = (row: CanonicalRow): string =>
			keyCols
				.map((cid) => {
					if (!isFuzzy) return canonicalCellKey(row.cells[cid]);
					const disp = canonicalCellDisplay(row.cells[cid]);
					return foldVi(disp)
						.toLowerCase()
						.replace(/[^a-z0-9]+/g, " ")
						.trim();
				})
				.join("\u001f");
		const completenessOf = (row: CanonicalRow): number =>
			state.columns.reduce(
				(acc, col) =>
					acc +
					(isCellMissingByPolicy(row.cells[col.columnId], col.columnId, policy)
						? 0
						: 1),
				0,
			);

		let keptRows: CanonicalRow[] = [];
		let incompleteKeyRows = 0;
		const incompleteRids: number[] = [];
		const duplicateRids: number[] = [];

		if (keepMostComplete) {
			const bestByKey = new Map<string, { row: CanonicalRow; score: number }>();
			const incompleteRows: CanonicalRow[] = [];
			for (const row of state.rows) {
				if (step.mode === "key") {
					const hasMissingKey = keyCols.some((cid) =>
						isCellMissingByPolicy(row.cells[cid], cid, policy),
					);
					if (hasMissingKey) {
						incompleteKeyRows += 1;
						sampleRid(incompleteRids, row.rid);
						incompleteRows.push(row);
						continue;
					}
				}
				const tupleKey = rowKeyFor(row);
				const score = completenessOf(row);
				const existing = bestByKey.get(tupleKey);
				if (!existing) {
					bestByKey.set(tupleKey, { row, score });
				} else if (score > existing.score) {
					sampleRid(duplicateRids, existing.row.rid);
					bestByKey.set(tupleKey, { row, score });
				} else {
					sampleRid(duplicateRids, row.rid);
				}
			}
			const chosenRids = new Set<number>([
				...incompleteRows.map((r) => r.rid),
				...[...bestByKey.values()].map((v) => v.row.rid),
			]);
			keptRows = state.rows.filter((r) => chosenRids.has(r.rid));
		} else {
			const seen = new Set<string>();
			for (const row of state.rows) {
				if (step.mode === "key") {
					const hasMissingKey = keyCols.some((cid) =>
						isCellMissingByPolicy(row.cells[cid], cid, policy),
					);
					if (hasMissingKey) {
						// incompleteKey = 'keep' per requirements & DQ05
						incompleteKeyRows += 1;
						sampleRid(incompleteRids, row.rid);
						keptRows.push(row);
						continue;
					}
				}
				const tupleKey = rowKeyFor(row);
				if (seen.has(tupleKey)) {
					sampleRid(duplicateRids, row.rid);
					continue;
				}
				seen.add(tupleKey);
				keptRows.push(row);
			}
		}

		if (step.mode === "key" && keptRows.length < inputRowCount)
			warnings.push(
				textRuleWarning(
					"TXT08",
					step.id,
					inputRowCount - keptRows.length,
					inputRowCount - incompleteKeyRows,
					duplicateRids,
				),
			);
		if (incompleteKeyRows > 0) {
			warnings.push({
				id: `step-${step.id}-txt06`,
				family: "TXT06",
				reason: "incomplete_key_kept",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "info",
				scope: `step:${step.id}`,
				count: incompleteKeyRows,
				affectedRids: incompleteRids,
				denominator: inputRowCount,
				messageKey: "diag.txt06.incomplete_key",
				safeArgs: { count: incompleteKeyRows },
			});
		}

		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: keptRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: keptRows.length,
				removedRowCount: inputRowCount - keptRows.length,
				modifiedCellCount: 0,
				flaggedCellCount: 0,
				unknownCount: incompleteKeyRows,
				writtenColumns: [],
				warnings,
			},
		};
	}

	if (step.op === "trim_and_case") {
		let casingChanges = 0;
		const casingRids: number[] = [];
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const cell = row.cells[step.columnId];
			if (cell?.tag !== "text") {
				nextRows.push(row);
				continue;
			}
			let val = cell.value;
			if (step.nfc) val = val.normalize("NFC");
			if (step.trim) val = val.trim();
			if (step.collapseSpaces) val = val.replace(/\s+/g, " ");
			const beforeCase = val;
			if (step.casing === "lower") val = val.toLocaleLowerCase(step.locale);
			else if (step.casing === "upper")
				val = val.toLocaleUpperCase(step.locale);
			else if (step.casing === "title") val = toTitleCase(val, step.locale);
			if (val !== beforeCase) {
				casingChanges++;
				sampleRid(casingRids, row.rid);
			}
			if (step.nfc) val = val.normalize("NFC");

			if (val !== cell.value) {
				modifiedCellCount += 1;
				nextRows.push(
					withUpdatedCell(row, step.columnId, { ...cell, value: val }),
				);
			} else {
				nextRows.push(row);
			}
		}

		if (casingChanges)
			warnings.push(
				textRuleWarning(
					"TXT03",
					step.id,
					casingChanges,
					inputRowCount,
					casingRids,
				),
			);
		// Detect TXT09 key collision created after normalization
		const originalKeys = new Set<string>();
		const firstOriginalByKey = new Map<string, string>();
		const collisions = new Set<string>();
		for (const [index, row] of nextRows.entries()) {
			const before = canonicalCellKey(state.rows[index]?.cells[step.columnId]);
			const after = canonicalCellKey(row.cells[step.columnId]);
			originalKeys.add(before);
			if (!firstOriginalByKey.has(after)) firstOriginalByKey.set(after, before);
			else if (firstOriginalByKey.get(after) !== before) collisions.add(after);
		}
		if (collisions.size) {
			const affectedRids: number[] = [];
			for (const row of nextRows) {
				if (collisions.has(canonicalCellKey(row.cells[step.columnId])))
					affectedRids.push(row.rid);
				if (affectedRids.length === 500) break;
			}
			warnings.push(
				normalizationCollisionWarning(
					step.id,
					step.columnId,
					originalKeys.size - firstOriginalByKey.size,
					affectedRids,
				),
			);
		}

		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	if (step.op === "fill_missing") {
		let fillCell: CanonicalCell | null = null;

		if (step.source.kind === "literal") {
			fillCell = literalToCell(step.source.value);
		} else {
			const nums: number[] = [];
			for (const row of state.rows) {
				const c = row.cells[step.columnId];
				if (isCellMissingByPolicy(c, step.columnId, policy)) continue;
				const n = canonicalCellToNumber(c);
				if (n !== null) nums.push(n);
			}
			if (nums.length === 0) {
				warnings.push({
					id: `step-${step.id}-sch07`,
					family: "SCH07",
					reason: "no_valid_numeric_values_for_statistic",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "error",
					scope: `column:${step.columnId}`,
					columnId: step.columnId,
					count: 0,
					affectedRids: state.rows.slice(0, 500).map((row) => row.rid),
					messageKey: "diag.sch07.no_stat",
					safeArgs: { columnId: step.columnId },
				});
			} else {
				nums.sort((a, b) => a - b);
				const statVal =
					step.source.stat === "median"
						? interpolateQuantile(nums, 0.5)
						: nums.reduce((acc, x) => acc + x, 0) / nums.length;
				const isExactInt = Number.isInteger(statVal);
				fillCell = isExactInt
					? { tag: "integer", value: String(statVal) }
					: { tag: "decimal", value: roundDecimal(statVal, step.source.scale) };
			}
		}

		const nextRows: CanonicalRow[] = fillCell ? [] : state.rows;
		if (fillCell) {
			for (const row of state.rows) {
				if (
					isCellMissingByPolicy(row.cells[step.columnId], step.columnId, policy)
				) {
					nextRows.push(withUpdatedCell(row, step.columnId, { ...fillCell }));
					modifiedCellCount += 1;
				} else {
					nextRows.push(row);
				}
			}
		}

		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	if (step.op === "normalize_date") {
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const cell = row.cells[step.columnId];
			if (!cell || isCellMissingByPolicy(cell, step.columnId, policy)) {
				nextRows.push(row);
				continue;
			}
			const parsed = parseDateWithFormat(cell, step.inputFormat);
			if (parsed.ok) {
				const nextCell: CanonicalCell = {
					tag: "date",
					value: parsed.iso,
					lexeme: canonicalCellDisplay(cell),
				};
				if (!canonicalCellEquals(cell, nextCell)) {
					nextRows.push(withUpdatedCell(row, step.columnId, nextCell));
					modifiedCellCount += 1;
				} else {
					nextRows.push(row);
				}
			} else {
				nextRows.push(row);
				// onInvalid = 'keep_and_flag'
				flaggedCellCount += 1;
				warnings.push({
					id: `step-${step.id}-${parsed.family.toLowerCase()}-r${row.rid}`,
					family: parsed.family,
					reason: "invalid_date_kept",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "warning",
					scope: `cell:${step.columnId}:${row.rid}`,
					columnId: step.columnId,
					rid: row.rid,
					affectedRids: [row.rid],
					locator: row.locator,
					count: 1,
					messageKey: `diag.${parsed.family.toLowerCase()}.invalid_date`,
					safeArgs: { columnId: step.columnId, rid: row.rid },
				});
			}
		}

		return {
			nextState: {
				columns: state.columns.map((c) =>
					c.columnId === step.columnId
						? { ...c, inferredType: "date", inferredRole: "date" }
						: { ...c },
				),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	if (step.op === "parse_currency") {
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const cell = row.cells[step.columnId];
			if (!cell || isCellMissingByPolicy(cell, step.columnId, policy)) {
				nextRows.push(row);
				continue;
			}
			let parsedNum: number | null = null;
			if (cell.tag === "integer" || cell.tag === "decimal") {
				parsedNum = canonicalCellToNumber(cell);
			} else if (cell.tag === "text") {
				const res = parseCurrencyText(cell.value, step.locale, step.currency);
				if (res.ok) parsedNum = res.value;
			}

			if (parsedNum !== null) {
				const nextCell: CanonicalCell = {
					tag: "decimal",
					value: roundDecimal(parsedNum, step.scale, step.rounding),
					unit: step.currency,
					lexeme: canonicalCellDisplay(cell),
				};
				if (!canonicalCellEquals(cell, nextCell)) {
					nextRows.push(withUpdatedCell(row, step.columnId, nextCell));
					modifiedCellCount += 1;
				} else {
					nextRows.push(row);
				}
			} else {
				nextRows.push(row);
				flaggedCellCount += 1;
				warnings.push({
					id: `step-${step.id}-num02-r${row.rid}`,
					family: "NUM02",
					reason: "invalid_currency_kept",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "warning",
					scope: `cell:${step.columnId}:${row.rid}`,
					columnId: step.columnId,
					rid: row.rid,
					affectedRids: [row.rid],
					locator: row.locator,
					count: 1,
					messageKey: "diag.num02.currency",
					safeArgs: { columnId: step.columnId, rid: row.rid },
				});
			}
		}

		return {
			nextState: {
				columns: state.columns.map((c) =>
					c.columnId === step.columnId
						? { ...c, inferredType: "decimal", inferredRole: "currency" }
						: { ...c },
				),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	if (step.op === "filter_rows") {
		const keptRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const verdict = evaluatePredicateTriState(row, step.predicate, policy);
			if (verdict === "true") {
				keptRows.push(row);
			} else if (verdict === "unknown") {
				unknownCount += 1;
				if (step.unknownPolicy === "keep") {
					keptRows.push(row);
				}
			}
		}

		if (inputRowCount > 0 && keptRows.length === 0)
			warnings.push(
				profileDecision(
					"SCH08",
					`step:${step.id}`,
					"no_retained_rows",
					0,
					state.rows.slice(0, 500).map((row) => row.rid),
				),
			);
		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: keptRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: keptRows.length,
				removedRowCount: inputRowCount - keptRows.length,
				modifiedCellCount: 0,
				flaggedCellCount: 0,
				unknownCount,
				writtenColumns: [],
				warnings,
			},
		};
	}

	if (step.op === "derive_formula_check") {
		const nextCols = state.columns.map((c) => ({ ...c }));

		if (step.mode === "create") {
			const nextRows: CanonicalRow[] = [];
			nextCols.push({
				columnId: step.targetColumnId,
				ordinal: nextCols.length,
				sourceLabel: step.targetLabel ?? step.targetColumnId,
				displayLabel: step.targetLabel ?? step.targetColumnId,
				inferredType: "decimal",
				inferredRole: "metric",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});

			for (const row of state.rows) {
				const res = evaluateRoundedDecimal(
					step.expression,
					(id) => {
						const cell = row.cells[id];
						return cell?.tag === "integer" || cell?.tag === "decimal"
							? cell.value
							: undefined;
					},
					step.scale,
				);
				if (res.ok) {
					nextRows.push(
						withUpdatedCell(row, step.targetColumnId, {
							tag: "decimal",
							value: res.value,
						}),
					);
					modifiedCellCount += 1;
				} else {
					nextRows.push(
						withUpdatedCell(row, step.targetColumnId, {
							tag: "error",
							code: "#CALC!",
						}),
					);
					flaggedCellCount += 1;
					warnings.push({
						id: `step-${step.id}-fx06-r${row.rid}`,
						family: "FX06",
						reason: res.reason,
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `cell:${step.targetColumnId}:${row.rid}`,
						columnId: step.targetColumnId,
						rid: row.rid,
						affectedRids: [row.rid],
						locator: row.locator,
						count: 1,
						messageKey: "diag.fx06.eval_error",
						safeArgs: { reason: res.reason, rid: row.rid },
					});
				}
			}

			return {
				nextState: {
					columns: nextCols,
					rows: nextRows,
					aggregateViews: { ...state.aggregateViews },
				},
				effect: {
					stepId: step.id,
					op: step.op,
					inputRowCount,
					outputRowCount: nextRows.length,
					removedRowCount: 0,
					modifiedCellCount,
					flaggedCellCount,
					unknownCount: 0,
					writtenColumns: [step.targetColumnId],
					warnings,
				},
			};
		}

		// mode === 'check': read-only diagnostic check without mutating any column
		for (const row of state.rows) {
			if (step.businessRule) {
				const warning = compareConfirmedFormula(
					step,
					(id) => {
						const cell = row.cells[id];
						return cell?.tag === "integer" || cell?.tag === "decimal"
							? cell.value
							: undefined;
					},
					row.rid,
				);
				if (warning) {
					flaggedCellCount++;
					warnings.push({
						...warning,
						locator: row.locator,
						affectedRids: [row.rid],
					});
				}
				continue;
			}
			const expected = evaluateFormulaAstRow(step.expression, row);
			const observed = canonicalCellToNumber(row.cells[step.targetColumnId]);
			if (!expected.ok || observed === null) {
				flaggedCellCount += 1;
				continue;
			}
			if (Math.abs(expected.value - observed) > step.tolerance) {
				flaggedCellCount += 1;
				warnings.push({
					id: `step-${step.id}-fx07-r${row.rid}`,
					family: "FX07",
					reason: "derived_formula_mismatch",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "warning",
					scope: `cell:${step.targetColumnId}:${row.rid}`,
					columnId: step.targetColumnId,
					rid: row.rid,
					affectedRids: [row.rid],
					locator: row.locator,
					count: 1,
					messageKey: "diag.fx07.mismatch",
					safeArgs: {
						expected: Number(expected.value.toFixed(step.scale)),
						observed,
						rid: row.rid,
					},
				});
			}
		}

		return {
			nextState: {
				columns: nextCols,
				rows: state.rows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: state.rows.length,
				removedRowCount: 0,
				modifiedCellCount: 0,
				flaggedCellCount,
				unknownCount: 0,
				writtenColumns: [],
				warnings,
			},
		};
	}

	if (step.op === "extract_code_pattern") {
		const nextRows: CanonicalRow[] = [];
		const nextCols = state.columns.map((c) => ({ ...c }));
		nextCols.push({
			columnId: step.targetColumnId,
			ordinal: nextCols.length,
			sourceLabel: step.targetLabel ?? step.targetColumnId,
			displayLabel: step.targetLabel ?? step.targetColumnId,
			inferredType: "text",
			inferredRole: "category",
			hasLeadingZeroEvidence: false,
			derivedFromStepId: step.id,
		});

		for (const row of state.rows) {
			const src = row.cells[step.sourceColumnId];
			if (!src || isNullishCell(src)) {
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, { tag: "null" }),
				);
				continue;
			}
			const text = canonicalCellDisplay(src);
			const codePoints = Array.from(text);
			let extracted: string | null = null;
			let isUnmatched = false;

			if (step.strategy.kind === "json_dict_array") {
				const res = extractDictArrayGenres(text, {
					key: step.strategy.key,
					outputMode: step.strategy.outputMode,
					delimiter: step.strategy.delimiter,
				});
				if (res.ok) {
					extracted = res.value;
				} else {
					isUnmatched = true;
				}
			} else if (step.strategy.kind === "prefix") {
				if (codePoints.length >= step.strategy.length) {
					extracted = codePoints.slice(0, step.strategy.length).join("");
				} else {
					isUnmatched = true;
				}
			} else if (step.strategy.kind === "slice") {
				if (
					step.strategy.start < step.strategy.end &&
					codePoints.length >= step.strategy.end
				) {
					extracted = codePoints
						.slice(step.strategy.start, step.strategy.end)
						.join("");
				} else {
					isUnmatched = true;
				}
			} else if (step.strategy.kind === "split") {
				const parts = text.split(step.strategy.delimiter);
				if (step.strategy.index < parts.length && parts.length > 1) {
					extracted = parts[step.strategy.index] ?? null;
					if (extracted === null) isUnmatched = true;
				} else {
					isUnmatched = true;
				}
			}

			if (extracted !== null) {
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, {
						tag: "text",
						value: extracted,
					}),
				);
				modifiedCellCount += 1;
			} else if (isUnmatched) {
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, { tag: "null" }),
				);
				flaggedCellCount += 1;
				warnings.push({
					id: `step-${step.id}-txt10-r${row.rid}`,
					family: "TXT10",
					reason: "extract_pattern_unmatched",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "warning",
					scope: `cell:${step.sourceColumnId}:${row.rid}`,
					columnId: step.sourceColumnId,
					rid: row.rid,
					affectedRids: [row.rid],
					locator: row.locator,
					count: 1,
					messageKey: "diag.txt10.unmatched",
					safeArgs: { columnId: step.sourceColumnId, rid: row.rid },
				});
			} else {
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, { tag: "null" }),
				);
			}
		}

		return {
			nextState: {
				columns: nextCols,
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount,
				unknownCount: 0,
				writtenColumns: [step.targetColumnId],
				warnings,
			},
		};
	}

	if (step.op === "standardize_categories") {
		const clusterCanonical = new Map<string, string>();
		if (step.mode === "key_collision") {
			const clusters = new Map<string, Map<string, number>>();
			const firstSeen = new Map<string, string>();
			for (const row of state.rows) {
				const cell = row.cells[step.columnId];
				if (!cell || isCellMissingByPolicy(cell, step.columnId, policy))
					continue;
				const raw = canonicalCellDisplay(cell).trim();
				if (!raw) continue;
				const fp = foldVi(raw)
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, " ")
					.trim();
				if (!fp) continue;
				if (!firstSeen.has(fp)) firstSeen.set(fp, raw);
				const freq = clusters.get(fp) ?? new Map<string, number>();
				freq.set(raw, (freq.get(raw) ?? 0) + 1);
				clusters.set(fp, freq);
			}
			for (const [fp, freq] of clusters) {
				if (step.canonicalChoice === "first_seen") {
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
		}

		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const cell = row.cells[step.columnId];
			if (!cell || isCellMissingByPolicy(cell, step.columnId, policy)) {
				nextRows.push(row);
				continue;
			}
			const raw = canonicalCellDisplay(cell).trim();
			let replacement: string | undefined;
			if (step.mode === "explicit_map") {
				replacement = step.mappings?.[raw];
			} else {
				const fp = foldVi(raw)
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, " ")
					.trim();
				replacement = clusterCanonical.get(fp);
			}
			if (
				replacement !== undefined &&
				replacement !== canonicalCellDisplay(cell)
			) {
				modifiedCellCount += 1;
				nextRows.push(
					withUpdatedCell(row, step.columnId, {
						tag: "text",
						value: replacement,
					}),
				);
			} else {
				nextRows.push(row);
			}
		}

		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	if (step.op === "winsorize_outliers") {
		const lo = step.lowerBound;
		const hi = step.upperBound;
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const cell = row.cells[step.columnId];
			const num = canonicalCellToNumber(cell);
			if (num === null) {
				unknownCount += 1;
				nextRows.push(row);
				continue;
			}
			let clamped = num;
			if (lo !== undefined && clamped < lo) clamped = lo;
			if (hi !== undefined && clamped > hi) clamped = hi;
			if (clamped !== num) {
				modifiedCellCount += 1;
				const formatted = roundDecimal(clamped, step.scale, "half_up");
				nextRows.push(
					withUpdatedCell(row, step.columnId, {
						tag: "decimal",
						value: formatted,
					}),
				);
			} else {
				nextRows.push(row);
			}
		}

		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: 0,
				unknownCount,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	if (step.op === "split_column") {
		const nextCols = state.columns.map((c) => ({ ...c }));
		nextCols.push({
			columnId: step.targetColumnId,
			ordinal: nextCols.length,
			sourceLabel: step.targetLabel ?? step.targetColumnId,
			displayLabel: step.targetLabel ?? step.targetColumnId,
			inferredType: "text",
			inferredRole: "category",
			hasLeadingZeroEvidence: false,
			derivedFromStepId: step.id,
		});
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const src = row.cells[step.sourceColumnId];
			if (!src || isCellMissingByPolicy(src, step.sourceColumnId, policy)) {
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, { tag: "null" }),
				);
				continue;
			}
			const raw = canonicalCellDisplay(src);
			const parts = raw.split(step.delimiter);
			const picked = parts[step.partIndex];
			const val =
				picked !== undefined
					? step.trimParts
						? picked.trim()
						: picked
					: undefined;
			if (val !== undefined && val.length > 0) {
				modifiedCellCount += 1;
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, {
						tag: "text",
						value: val,
					}),
				);
			} else {
				nextRows.push(
					withUpdatedCell(row, step.targetColumnId, { tag: "null" }),
				);
			}
		}

		return {
			nextState: {
				columns: nextCols,
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.targetColumnId],
				warnings,
			},
		};
	}

	// aggregate_group: creates an analytical view without mutating the main relation
	if (step.op === "lookup_join") {
		const refTbl = state.referenceTable;
		const nextCols = state.columns.map((c) => ({ ...c }));
		const derivedIds: Array<{ sourceKey: string; targetColId: string }> = [];
		const usedIds = new Set(nextCols.map((c) => c.columnId));

		for (const colName of step.bringColumns) {
			let candidateId = lookupJoinDerivedColId(step.prefix, colName);
			let suffix = 2;
			while (usedIds.has(candidateId)) {
				candidateId = `${lookupJoinDerivedColId(step.prefix, colName)}_${suffix++}`;
			}
			usedIds.add(candidateId);
			derivedIds.push({ sourceKey: colName, targetColId: candidateId });
			nextCols.push({
				columnId: candidateId,
				ordinal: nextCols.length,
				sourceLabel: `${step.prefix}${colName}`,
				displayLabel: `${step.prefix}${colName}`,
				inferredType: "text",
				inferredRole: "text",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});
		}

		let statusColId: string | null = null;
		if (step.flagOrphans) {
			let cand = lookupJoinDerivedColId(step.prefix, "join_status");
			let suffix = 2;
			while (usedIds.has(cand)) {
				cand = `${lookupJoinDerivedColId(step.prefix, "join_status")}_${suffix++}`;
			}
			statusColId = cand;
			usedIds.add(cand);
			nextCols.push({
				columnId: cand,
				ordinal: nextCols.length,
				sourceLabel: `${step.prefix}join_status`,
				displayLabel: `${step.prefix}join_status`,
				inferredType: "text",
				inferredRole: "category",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});
		}

		const lookupIndex = new Map<string, CanonicalRow>();
		if (refTbl) {
			const rightCol =
				refTbl.columns.find(
					(c) =>
						c.columnId === step.rightKeyColumn ||
						c.displayLabel === step.rightKeyColumn ||
						c.sourceLabel === step.rightKeyColumn,
				) ?? refTbl.columns[0];
			if (rightCol) {
				for (const rRow of refTbl.rows) {
					const rawKey = canonicalCellDisplay(rRow.cells[rightCol.columnId])
						.normalize("NFC")
						.trim()
						.toLowerCase();
					if (rawKey && !lookupIndex.has(rawKey)) {
						lookupIndex.set(rawKey, rRow);
					}
				}
			}
		}

		const rightColMap = new Map<string, string>();
		if (refTbl) {
			for (const c of refTbl.columns) {
				rightColMap.set(c.columnId, c.columnId);
				rightColMap.set(c.displayLabel, c.columnId);
				rightColMap.set(c.sourceLabel, c.columnId);
			}
		}

		const orphanRids: number[] = [];
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const leftCell = row.cells[step.leftKeyColumnId];
			const leftKey =
				!leftCell ||
				isCellMissingByPolicy(leftCell, step.leftKeyColumnId, policy)
					? ""
					: canonicalCellDisplay(leftCell)
							.normalize("NFC")
							.trim()
							.toLowerCase();
			const matched = leftKey ? lookupIndex.get(leftKey) : undefined;
			const updatedCells: Record<string, CanonicalCell> = { ...row.cells };

			for (const item of derivedIds) {
				const refCid = rightColMap.get(item.sourceKey) ?? item.sourceKey;
				const refCell = matched?.cells[refCid];
				if (
					matched &&
					refCell &&
					refCell.tag !== "null" &&
					refCell.tag !== "missing"
				) {
					updatedCells[item.targetColId] = refCell;
					modifiedCellCount += 1;
				} else {
					updatedCells[item.targetColId] = { tag: "null" };
				}
			}
			if (statusColId) {
				const matchedOk = Boolean(matched);
				if (!matchedOk && orphanRids.length < 500) {
					orphanRids.push(row.rid);
				}
				updatedCells[statusColId] = {
					tag: "text",
					value: matchedOk ? "MATCHED" : "ORPHAN",
				};
				modifiedCellCount += 1;
			}
			nextRows.push({ ...row, cells: updatedCells });
		}

		const writtenCols = [
			...derivedIds.map((d) => d.targetColId),
			...(statusColId ? [statusColId] : []),
		];

		return {
			nextState: {
				columns: nextCols,
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: orphanRids.length,
				unknownCount: orphanRids.length,
				writtenColumns: writtenCols,
				warnings,
			},
		};
	}

	if (step.op === "mask_pii") {
		const nextRows: CanonicalRow[] = [];
		for (const row of state.rows) {
			const cell = row.cells[step.columnId];
			if (!cell || isCellMissingByPolicy(cell, step.columnId, policy)) {
				nextRows.push(row);
				continue;
			}
			const raw = canonicalCellDisplay(cell);
			const masked = maskPiiValue(
				raw,
				step.strategy,
				step.preserveLast,
				step.salt,
			);
			if (masked !== raw || cell.tag !== "text") {
				modifiedCellCount += 1;
				nextRows.push(
					withUpdatedCell(row, step.columnId, { tag: "text", value: masked }),
				);
			} else {
				nextRows.push(row);
			}
		}
		return {
			nextState: {
				columns: state.columns.map((c) => ({ ...c })),
				rows: nextRows,
				aggregateViews: { ...state.aggregateViews },
			},
			effect: {
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount: nextRows.length,
				removedRowCount: 0,
				modifiedCellCount,
				flaggedCellCount: 0,
				unknownCount: 0,
				writtenColumns: [step.columnId],
				warnings,
			},
		};
	}

	// aggregate_group: creates an analytical view without mutating the main relation
	const groups = new Map<
		string,
		{
			minRid: number;
			keyValues: Record<string, string | null>;
			rows: CanonicalRow[];
		}
	>();

	for (const row of state.rows) {
		const hasMissingKey = step.groupColumnIds.some((cid) =>
			isCellMissingByPolicy(row.cells[cid], cid, policy),
		);
		if (hasMissingKey && !step.includeMissingGroup) continue;

		const groupKey = step.groupColumnIds
			.map((cid) => canonicalCellKey(row.cells[cid]))
			.join("\u001f");
		const existing = groups.get(groupKey);
		if (existing) {
			existing.rows.push(row);
		} else {
			const keyValues: Record<string, string | null> = {};
			for (const cid of step.groupColumnIds) {
				const cell = row.cells[cid];
				keyValues[cid] = isNullishCell(cell)
					? null
					: canonicalCellDisplay(cell);
			}
			groups.set(groupKey, { minRid: row.rid, keyValues, rows: [row] });
		}
	}

	const sortedEntries = [...groups.entries()].sort(([kA, a], [kB, b]) => {
		if (kA !== kB) return kA < kB ? -1 : 1;
		return a.minRid - b.minRid;
	});

	const metricColName = `${step.aggregation}${step.measureColumnId ? `_${step.measureColumnId}` : ""}`;
	const viewRows: Record<string, string | number | null>[] = [];

	const dimensionId = step.dimension?.columnId;
	let blockedGroups = 0;
	const blockedRids: number[] = [];
	for (const [, grp] of sortedEntries) {
		let metricValue: number | null = null;
		if (
			dimensionId &&
			!step.aggregation.startsWith("count") &&
			grp.rows.some(
				(r) =>
					isCellMissingByPolicy(r.cells[dimensionId], dimensionId, policy) ||
					!canonicalCellEquals(
						r.cells[dimensionId],
						grp.rows[0]?.cells[dimensionId],
					),
			)
		) {
			blockedGroups++;
			for (const row of grp.rows) {
				if (blockedRids.length === 500) break;
				blockedRids.push(row.rid);
			}
		} else if (step.aggregation === "count_rows") {
			metricValue = grp.rows.length;
		} else if (step.measureColumnId) {
			const nums: number[] = [];
			for (const r of grp.rows) {
				const n = canonicalCellToNumber(r.cells[step.measureColumnId]);
				if (n !== null) nums.push(n);
			}
			if (step.aggregation === "count_valid") {
				metricValue = nums.length;
			} else if (nums.length > 0) {
				if (step.aggregation === "sum")
					metricValue = nums.reduce((a, b) => a + b, 0);
				else if (step.aggregation === "mean")
					metricValue = nums.reduce((a, b) => a + b, 0) / nums.length;
				else if (step.aggregation === "min") metricValue = Math.min(...nums);
				else if (step.aggregation === "max") metricValue = Math.max(...nums);
				else if (step.aggregation === "median") {
					nums.sort((a, b) => a - b);
					metricValue = interpolateQuantile(nums, 0.5);
				}
			}
		}
		viewRows.push({
			...grp.keyValues,
			[metricColName]: metricValue,
		});
	}

	if (blockedGroups && step.dimension)
		warnings.push(
			dimensionWarning(
				step.id,
				step.dimension.kind,
				blockedGroups,
				blockedRids,
			),
		);

	return {
		nextState: {
			columns: state.columns.map((c) => ({ ...c })),
			rows: state.rows,
			aggregateViews: {
				...state.aggregateViews,
				[step.id]: {
					stepId: step.id,
					columns: [...step.groupColumnIds, metricColName],
					rows: viewRows,
					unit: step.unit,
				},
			},
		},
		effect: {
			stepId: step.id,
			op: step.op,
			inputRowCount,
			outputRowCount: inputRowCount,
			removedRowCount: 0,
			modifiedCellCount: 0,
			flaggedCellCount: 0,
			unknownCount: 0,
			writtenColumns: [],
			warnings,
		},
	};
}
