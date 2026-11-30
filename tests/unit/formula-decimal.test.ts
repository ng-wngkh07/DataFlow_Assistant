import { describe, expect, it } from "vitest";
import { executePlanStep } from "../../src/compiler/transforms.ts";
import {
	createDefaultPolicy,
	type FormulaExprAst,
} from "../../src/domain/index.ts";

describe("exact decimal formula output", () => {
	for (const [left, right, expected] of [
		["430.67", "2", "215.34"],
		["-430.67", "2", "-215.34"],
		["1106.61", "2", "553.31"],
		["0.00999999999999999", "2", "0.00"],
		["1", "0", "#CALC!"],
		["9007199254740993", "1", "9007199254740993.00"],
	] as const) {
		it(`${left} / ${right} yields ${expected}`, () => {
			const expression: FormulaExprAst = {
				kind: "binary",
				op: "/",
				left: { kind: "literal", value: left },
				right: { kind: "literal", value: right },
			};
			const result = executePlanStep(
				{
					columns: [],
					rows: [
						{
							rid: 1,
							locator: { kind: "csv", record: 2, startLine: 2 },
							cells: {},
						},
					],
					aggregateViews: {},
				},
				{
					id: "step",
					enabled: true,
					tolerance: 0,
					op: "derive_formula_check",
					mode: "create",
					targetColumnId: "derived",
					expression,
					scale: 2,
				},
				createDefaultPolicy(),
			);
			const cell = result.nextState.rows[0]?.cells.derived;
			expect(cell).toEqual(
				expected === "#CALC!"
					? { tag: "error", code: expected }
					: { tag: "decimal", value: expected },
			);
		});
	}
});
