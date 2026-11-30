import { describe, expect, it } from "vitest";
import { executePlanStep } from "../../src/compiler/transforms.ts";
import {
	allocateDerivedColumnId,
	BUDGET_LIMITS,
	type CanonicalRow,
	type ColumnDescriptor,
	createDefaultPolicy,
	FormulaExprAstSchema,
	normalizeDecimalLiteral,
	type Plan,
	type PlanStep,
	parseFormulaExpression,
	percentToFactor,
	splitFormulaClause,
} from "../../src/domain/index.ts";
import { validateAndNormalizePlan } from "../../src/planner/planner.ts";

function makeCol(
	columnId: string,
	label: string,
	ordinal: number,
	inferredType: ColumnDescriptor["inferredType"] = "decimal",
	inferredRole: ColumnDescriptor["inferredRole"] = "metric",
): ColumnDescriptor {
	return {
		columnId,
		ordinal,
		sourceLabel: label,
		displayLabel: label,
		inferredType,
		inferredRole,
		hasLeadingZeroEvidence: false,
	};
}

const COLS: ColumnDescriptor[] = [
	makeCol("c1", "Quantity", 0, "integer", "metric"),
	makeCol("c2", "Price per Unit", 1, "decimal", "currency"),
	makeCol("c3", "Total Amount", 2, "decimal", "currency"),
	makeCol("c4", "Price", 3, "decimal", "currency"),
	makeCol("c5", "SibSp", 4, "integer", "metric"),
	makeCol("c6", "Parch", 5, "integer", "metric"),
	makeCol("c7", "col-1", 6, "decimal", "metric"),
];

function makeRow(values: Record<string, number>): CanonicalRow {
	const cells: CanonicalRow["cells"] = {};
	for (const [k, v] of Object.entries(values)) {
		cells[k] = { tag: "decimal", value: String(v), lexeme: String(v) };
	}
	return {
		rid: 1,
		locator: { kind: "csv", record: 2, startLine: 2 },
		cells,
	};
}

describe("M2-A Recursive-Descent FormulaExprAst Parser & Allocator", () => {
	it("parses binary ops, operator precedence, parentheses, unary +/-, 3+ terms, and SUM(...)", () => {
		const r1 = parseFormulaExpression("Quantity + Price * 2", COLS);
		expect(r1.ok).toBe(true);
		if (r1.ok) {
			expect(FormulaExprAstSchema.safeParse(r1.ast).success).toBe(true);
			expect(r1.ast).toEqual({
				kind: "binary",
				op: "+",
				left: { kind: "column", columnId: "c1" },
				right: {
					kind: "binary",
					op: "*",
					left: { kind: "column", columnId: "c4" },
					right: { kind: "literal", value: "2" },
				},
			});
		}

		const r2 = parseFormulaExpression("(Quantity + Price) * 2", COLS);
		expect(r2.ok).toBe(true);
		if (r2.ok) {
			expect(r2.ast).toEqual({
				kind: "binary",
				op: "*",
				left: {
					kind: "binary",
					op: "+",
					left: { kind: "column", columnId: "c1" },
					right: { kind: "column", columnId: "c4" },
				},
				right: { kind: "literal", value: "2" },
			});
		}

		const r3 = parseFormulaExpression("-Price + 10", COLS);
		expect(r3.ok).toBe(true);
		if (r3.ok) {
			expect(r3.ast).toEqual({
				kind: "binary",
				op: "+",
				left: {
					kind: "unary",
					op: "-",
					operand: { kind: "column", columnId: "c4" },
				},
				right: { kind: "literal", value: "10" },
			});
		}

		const r4 = parseFormulaExpression("SibSp + Parch + 1", COLS);
		expect(r4.ok).toBe(true);
		if (r4.ok) {
			expect(FormulaExprAstSchema.safeParse(r4.ast).success).toBe(true);
			const row = makeRow({ c5: 1, c6: 0 });
			const out = executePlanStep(
				{ columns: COLS, rows: [row], aggregateViews: {} },
				{
					id: "s1",
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: r4.ast,
					targetColumnId: "d_calc_family_size_1",
					targetLabel: "family_size",
					scale: 2,
					tolerance: 0,
				},
				createDefaultPolicy(),
			);
			expect(out.nextState.rows[0]?.cells.d_calc_family_size_1).toEqual({
				tag: "decimal",
				value: "2.00",
			});
		}

		const r5 = parseFormulaExpression("SUM(Quantity * 2, Price, 10)", COLS);
		expect(r5.ok).toBe(true);
		if (r5.ok) {
			expect(r5.ast.kind).toBe("sum");
			if (r5.ast.kind === "sum") {
				expect(r5.ast.args).toHaveLength(3);
			}
		}

		const rHyphenCol = parseFormulaExpression("col-1 + 5", COLS);
		expect(rHyphenCol.ok).toBe(true);
		if (rHyphenCol.ok) {
			expect(rHyphenCol.referencedColumnIds).toEqual(["c7"]);
		}
	});

	it("handles percentage shorthands cleanly with exact decimal arithmetic (no IEEE-754 noise)", () => {
		expect(percentToFactor("10", "raw")).toBe("0.1");
		expect(percentToFactor("10", "+")).toBe("1.1");
		expect(percentToFactor("15", "-")).toBe("0.85");
		expect(percentToFactor("29", "-")).toBe("0.71");

		const rPctOf = parseFormulaExpression("10% của Total Amount", COLS);
		expect(rPctOf.ok).toBe(true);
		if (rPctOf.ok) {
			expect(rPctOf.ast).toEqual({
				kind: "binary",
				op: "*",
				left: { kind: "literal", value: "0.1" },
				right: { kind: "column", columnId: "c3" },
			});
		}

		const rPlusPct = parseFormulaExpression("Price + 10%", COLS);
		expect(rPlusPct.ok).toBe(true);
		if (rPlusPct.ok) {
			expect(rPlusPct.ast).toEqual({
				kind: "binary",
				op: "*",
				left: { kind: "column", columnId: "c4" },
				right: { kind: "literal", value: "1.1" },
			});
		}

		const rMinusPct = parseFormulaExpression("Price - 29%", COLS);
		expect(rMinusPct.ok).toBe(true);
		if (rMinusPct.ok) {
			expect(rMinusPct.ast).toEqual({
				kind: "binary",
				op: "*",
				left: { kind: "column", columnId: "c4" },
				right: { kind: "literal", value: "0.71" },
			});
		}
	});

	it("parses bilingual VI/EN verbal operators", () => {
		const cases: [string, "+" | "-" | "*" | "/"][] = [
			["Quantity nhân với Price per Unit", "*"],
			["Quantity cộng Price", "+"],
			["Total Amount trừ đi Price", "-"],
			["Total Amount chia cho Quantity", "/"],
			["Price times 1.1", "*"],
			["Total Amount divided by Quantity", "/"],
			["Quantity plus 5", "+"],
			["Price minus 2", "-"],
		];
		for (const [expr, expectedOp] of cases) {
			const res = parseFormulaExpression(expr, COLS);
			expect(res.ok).toBe(true);
			if (res.ok) {
				expect(res.ast.kind).toBe("binary");
				if (res.ast.kind === "binary") {
					expect(res.ast.op).toBe(expectedOp);
				}
			}
		}
	});

	it("normalizes scientific notation and leading-dot decimals to FormulaExprAstSchema format", () => {
		expect(normalizeDecimalLiteral("1.01e-06")).toBe("0.00000101");
		expect(normalizeDecimalLiteral("-2.5E+3")).toBe("-2500");
		expect(normalizeDecimalLiteral("0e0")).toBe("0");
		expect(normalizeDecimalLiteral(".5")).toBe("0.5");
		expect(normalizeDecimalLiteral("-.25")).toBe("-0.25");
		expect(normalizeDecimalLiteral("1e500")).toBeNull();

		const res = parseFormulaExpression("Quantity * 1.01e-06 + .5", COLS);
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(FormulaExprAstSchema.safeParse(res.ast).success).toBe(true);
		}
	});

	it("separates LHS and RHS before column matching so target names never pollute RHS lookup", () => {
		const split = splitFormulaClause(
			"Tạo cột Price_total = Price * Quantity",
			COLS,
		);
		expect(split.matched).toBe(true);
		expect(split.mode).toBe("create");
		expect(split.targetLabel).toBe("Price_total");
		expect(split.rhsText).toBe("Price * Quantity");

		const parsed = parseFormulaExpression(split.rhsText, COLS);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.referencedColumnIds).toEqual(["c4", "c1"]);
		}

		// Trailing "cho tất cả dòng" stripped cleanly from RHS
		const splitScope = splitFormulaClause(
			"Tạo cột Thoi_luong_giay = Quantity / 1000 cho tất cả dòng",
			COLS,
		);
		expect(splitScope.rhsText).toBe("Quantity / 1000");

		// Check mode preserved cleanly
		const splitCheck = splitFormulaClause(
			"kiểm tra công thức Quantity * Price per Unit = Total Amount",
			COLS,
		);
		expect(splitCheck.matched).toBe(true);
		expect(splitCheck.mode).toBe("check");
		expect(splitCheck.targetColumnHint).toBe("Total Amount");
		expect(splitCheck.rhsText).toBe("Quantity * Price per Unit");
	});

	it("allocates collision-free ASCII targetColumnId across columns, steps, and deleted-step gaps", () => {
		const existingCols: ColumnDescriptor[] = [
			...COLS,
			makeCol("d_calc_doanh_thu_1", "Doanh thu cũ", 7),
		];
		const existingSteps: PlanStep[] = [
			{
				id: "s_existing",
				enabled: true,
				op: "derive_formula_check",
				mode: "create",
				expression: { kind: "column", columnId: "c1" },
				targetColumnId: "d_calc_doanh_thu_3",
				targetLabel: "Doanh thu",
				scale: 2,
				tolerance: 0,
			},
		];
		const reserved = new Set<string>(["d_calc_doanh_thu_2"]);
		const id = allocateDerivedColumnId(
			"Doanh thu (VNĐ)",
			existingCols,
			existingSteps,
			reserved,
		);
		expect(id).toBe("d_calc_doanh_thu_vnd_1");

		const idColliding = allocateDerivedColumnId(
			"Doanh_thu",
			existingCols,
			existingSteps,
			reserved,
		);
		expect(idColliding).toBe("d_calc_doanh_thu_4");
		expect(idColliding).toMatch(/^[A-Za-z0-9_-]{1,64}$/);

		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				...existingSteps,
				{
					id: "s_next",
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: { kind: "column", columnId: "c1" },
					targetColumnId: idColliding,
					targetLabel: "Doanh_thu",
					scale: 2,
					tolerance: 0,
				},
			],
		};
		const valid = validateAndNormalizePlan(
			plan,
			existingCols,
			createDefaultPolicy(),
		);
		expect(valid.ok).toBe(true);
	});

	it("returns structured errors for syntax faults, AST budget overflow, and ambiguous/unresolved columns", () => {
		const badParens = parseFormulaExpression("(Quantity + Price", COLS);
		expect(badParens.ok).toBe(false);
		if (!badParens.ok) expect(badParens.code).toBe("SYNTAX_ERROR");

		// Depth > 16 triggers AST_BUDGET_EXCEEDED
		let deepExpr = "Quantity";
		for (let k = 0; k < BUDGET_LIMITS.maxFormulaAstDepth + 2; k++) {
			deepExpr = `${deepExpr} + 1`;
		}
		const tooDeep = parseFormulaExpression(deepExpr, COLS);
		expect(tooDeep.ok).toBe(false);
		if (!tooDeep.ok) expect(tooDeep.code).toBe("AST_BUDGET_EXCEEDED");

		const unknownCol = parseFormulaExpression("nonexistent_col * 2", COLS);
		expect(unknownCol.ok).toBe(false);
		if (!unknownCol.ok) {
			expect(unknownCol.code).toBe("UNRESOLVED_COLUMN");
			expect(unknownCol.disambiguations[0]?.token).toBe("nonexistent_col");
		}

		const ambigCols: ColumnDescriptor[] = [
			makeCol("c1", "actual_price", 0),
			makeCol("c2", "discounted_price", 1),
		];
		const ambigRes = parseFormulaExpression("giá * 2", ambigCols);
		expect(ambigRes.ok).toBe(false);
		if (!ambigRes.ok) {
			expect(ambigRes.code).toBe("AMBIGUOUS_COLUMN");
			expect(ambigRes.disambiguations[0]?.candidates).toHaveLength(2);
		}
	});
});
