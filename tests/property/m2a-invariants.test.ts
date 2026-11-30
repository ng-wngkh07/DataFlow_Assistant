import { fc, test } from "@fast-check/vitest";
import { describe, expect } from "vitest";
import {
	importCsvBytes,
	inferColumnRoleAndType,
} from "../../src/adapters/csv.ts";
import { executePlanStep } from "../../src/compiler/transforms.ts";
import {
	allocateDerivedColumnId,
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellToNumber,
	createDefaultPolicy,
	FormulaExprAstSchema,
	type Plan,
	PlanStepSchema,
	parseFormulaExpression,
	parseNaturalIntentRich,
} from "../../src/domain/index.ts";
import { validateAndNormalizePlan } from "../../src/planner/planner.ts";

const PBT_SEED = 20261130;

const BASE_COLS: ColumnDescriptor[] = [
	{
		columnId: "c1",
		ordinal: 0,
		sourceLabel: "alpha",
		displayLabel: "alpha",
		inferredType: "decimal",
		inferredRole: "metric",
		hasLeadingZeroEvidence: false,
	},
	{
		columnId: "c2",
		ordinal: 1,
		sourceLabel: "beta",
		displayLabel: "beta",
		inferredType: "decimal",
		inferredRole: "metric",
		hasLeadingZeroEvidence: false,
	},
	{
		columnId: "c3",
		ordinal: 2,
		sourceLabel: "gamma",
		displayLabel: "gamma",
		inferredType: "text",
		inferredRole: "category",
		hasLeadingZeroEvidence: false,
	},
];

type ExprOracle =
	| { kind: "num"; value: number }
	| { kind: "col"; id: "c1" | "c2"; name: "alpha" | "beta" }
	| { kind: "bin"; op: "+" | "-" | "*"; left: ExprOracle; right: ExprOracle };

const exprGen: fc.Arbitrary<ExprOracle> = fc.letrec((tie) => ({
	leaf: fc.oneof(
		fc
			.integer({ min: 1, max: 500 })
			.map((n): ExprOracle => ({ kind: "num", value: n })),
		fc.constantFrom<"c1" | "c2">("c1", "c2").map(
			(id): ExprOracle => ({
				kind: "col",
				id,
				name: id === "c1" ? "alpha" : "beta",
			}),
		),
	),
	node: fc.oneof(
		{ maxDepth: 4 },
		tie("leaf") as fc.Arbitrary<ExprOracle>,
		fc
			.tuple(
				fc.constantFrom<"+" | "-" | "*">("+", "-", "*"),
				tie("node") as fc.Arbitrary<ExprOracle>,
				tie("node") as fc.Arbitrary<ExprOracle>,
			)
			.map(
				([op, left, right]): ExprOracle => ({ kind: "bin", op, left, right }),
			),
	),
})).node;

function formatExpr(node: ExprOracle): string {
	switch (node.kind) {
		case "num":
			return String(node.value);
		case "col":
			return node.name;
		case "bin":
			return `(${formatExpr(node.left)} ${node.op} ${formatExpr(node.right)})`;
	}
}

function evalOracle(node: ExprOracle, a: number, b: number): number {
	switch (node.kind) {
		case "num":
			return node.value;
		case "col":
			return node.id === "c1" ? a : b;
		case "bin": {
			const l = evalOracle(node.left, a, b);
			const r = evalOracle(node.right, a, b);
			if (node.op === "+") return l + r;
			if (node.op === "-") return l - r;
			return l * r;
		}
	}
}

describe("M2-A Property-Based Invariants (fixed seed)", () => {
	test.prop(
		[
			exprGen,
			fc.integer({ min: -100, max: 100 }),
			fc.integer({ min: -100, max: 100 }),
		],
		{ seed: PBT_SEED, numRuns: 60 },
	)(
		"FormulaExprAst round-trip passes schema and matches independent oracle",
		(expr, a, b) => {
			const str = formatExpr(expr);
			const parsed = parseFormulaExpression(str, BASE_COLS);
			expect(parsed.ok).toBe(true);
			if (!parsed.ok) return;

			expect(FormulaExprAstSchema.safeParse(parsed.ast).success).toBe(true);
			const row: CanonicalRow = {
				rid: 1,
				locator: { kind: "csv", record: 2, startLine: 2 },
				cells: {
					c1: { tag: "integer", value: String(a), lexeme: String(a) },
					c2: { tag: "integer", value: String(b), lexeme: String(b) },
					c3: { tag: "text", value: "cat", lexeme: "cat" },
				},
			};
			const eff = executePlanStep(
				{ columns: BASE_COLS, rows: [row], aggregateViews: {} },
				{
					id: "p_eval",
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: parsed.ast,
					targetColumnId: "d_calc_out_1",
					targetLabel: "out",
					scale: 0,
					tolerance: 0,
				},
				createDefaultPolicy(),
			);
			const outCell = eff.nextState.rows[0]?.cells.d_calc_out_1;
			expect(outCell?.tag).toBe("decimal");
			expect(canonicalCellToNumber(outCell)).toBe(evalOracle(expr, a, b));
		},
	);

	test.prop(
		[
			fc.array(fc.string({ minLength: 1, maxLength: 32 }), {
				minLength: 1,
				maxLength: 8,
			}),
		],
		{ seed: PBT_SEED, numRuns: 60 },
	)(
		"allocateDerivedColumnId always produces collision-free AsciiId passing validateAndNormalizePlan",
		(labels) => {
			const reserved = new Set<string>(BASE_COLS.map((c) => c.columnId));
			const steps: Plan["steps"] = [];

			for (let idx = 0; idx < labels.length; idx++) {
				const label = labels[idx] ?? "col";
				const newId = allocateDerivedColumnId(
					label,
					BASE_COLS,
					steps,
					reserved,
				);
				expect(newId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
				expect(reserved.has(newId)).toBe(false);
				reserved.add(newId);
				steps.push({
					id: `s_${idx}`,
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: { kind: "column", columnId: "c1" },
					targetColumnId: newId,
					targetLabel: label.slice(0, 64) || "col",
					scale: 2,
					tolerance: 0,
				});
			}

			const check = validateAndNormalizePlan(
				{ schemaVersion: 1, steps },
				BASE_COLS,
				createDefaultPolicy(),
			);
			expect(check.ok).toBe(true);
		},
	);

	test.prop([fc.string({ minLength: 0, maxLength: 140 })], {
		seed: PBT_SEED,
		numRuns: 60,
	})(
		"parseNaturalIntentRich always emits PlanStepSchema-valid steps and never overwrites existing columns",
		(prompt) => {
			const res = parseNaturalIntentRich(
				prompt,
				BASE_COLS,
				[],
				createDefaultPolicy(),
			);
			expect(res.steps).toHaveLength(res.suggestions.length);
			const baseIds = new Set(BASE_COLS.map((c) => c.columnId));
			for (const step of res.steps) {
				expect(PlanStepSchema.safeParse(step).success).toBe(true);
				if (step.op === "derive_formula_check" && step.mode === "create") {
					expect(baseIds.has(step.targetColumnId)).toBe(false);
				}
			}
		},
	);

	test.prop(
		[
			fc.array(
				fc.oneof(
					fc
						.double({
							min: -1e6,
							max: 1e6,
							noNaN: true,
							noDefaultInfinity: true,
						})
						.map((v) => v.toExponential(4)),
					fc.constantFrom("N/A", "NULL", "NA", "None", "NaN", "-"),
				),
				{ minLength: 1, maxLength: 12 },
			),
		],
		{ seed: PBT_SEED, numRuns: 60 },
	)(
		"CSV inference treats finite scientific literals + missing tokens as decimal/metric",
		(tokens) => {
			const hasRealNum = tokens.some(
				(t) => !/^(?:n\/a|null|na|none|nan|-)$/i.test(t),
			);
			const cells: CanonicalCell[] = tokens.map((t) => ({
				tag: "text",
				value: t,
				lexeme: t,
			}));
			const inferred = inferColumnRoleAndType("metric_col", cells);
			expect(inferred.inferredType).toBe(hasRealNum ? "decimal" : "text");
		},
	);

	test.prop(
		[
			fc.array(
				fc.oneof(
					fc.stringMatching(/^0[0-9]{2,5}$/),
					fc
						.tuple(
							fc.stringMatching(/^0[0-9]{1,3}$/),
							fc.constantFrom("e1", "e2", "E0"),
						)
						.map(([a, b]) => `${a}${b}`),
				),
				{ minLength: 1, maxLength: 10 },
			),
		],
		{ seed: PBT_SEED, numRuns: 60 },
	)(
		"CSV import strictly preserves leading-zero and exponential-lookalike IDs as text",
		(ids) => {
			const csv = ["id,val", ...ids.map((id, idx) => `${id},${idx + 1}`)].join(
				"\n",
			);
			const imp = importCsvBytes(new TextEncoder().encode(csv));
			expect(imp.kind).toBe("ok");
			if (imp.kind !== "ok") return;
			expect(imp.snapshot.descriptor.columns[0]?.inferredType).toBe("text");
			for (let idx = 0; idx < ids.length; idx++) {
				const cell = imp.snapshot.rows[idx]?.cells.c1;
				expect(cell?.tag).toBe("text");
				if (cell?.tag === "text") {
					expect(cell.value).toBe(ids[idx]);
				}
			}
		},
	);
});
