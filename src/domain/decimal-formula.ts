import type { DiagnosticRecord, PlanStep } from "./index.ts";
import type { FormulaExprAst } from "./plan.ts";

type Fraction = { numerator: bigint; denominator: bigint };
type Failure = { ok: false; reason: string };
type Result = { ok: true; value: Fraction } | Failure;

// Bound intermediate BigInts independently of the formula's AST budget.
const maxDigits = 512;
const magnitudeLimit = 10n ** BigInt(maxDigits);

function abs(value: bigint): bigint {
	return value < 0n ? -value : value;
}

function fraction(numerator: bigint, denominator: bigint): Result {
	if (denominator === 0n) return { ok: false, reason: "division_by_zero" };
	let left = abs(numerator);
	let right = abs(denominator);
	while (right !== 0n) [left, right] = [right, left % right];
	const divisor = denominator < 0n ? -left : left;
	numerator /= divisor;
	denominator /= divisor;
	if (abs(numerator) >= magnitudeLimit || denominator >= magnitudeLimit) {
		return { ok: false, reason: "decimal_precision_limit" };
	}
	return { ok: true, value: { numerator, denominator } };
}

function parse(value: string, reason: string): Result {
	const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(
		value.trim(),
	);
	const [, sign, whole = "", decimals = "", exponent = "0"] = match ?? [];
	if (!match || !(whole || decimals)) return { ok: false, reason };
	const places = decimals.length - Number(exponent);
	if (
		whole.length + decimals.length > maxDigits ||
		Math.abs(places) > maxDigits
	) {
		return { ok: false, reason: "decimal_precision_limit" };
	}
	const digits = BigInt(sign + whole + decimals);
	return places >= 0
		? fraction(digits, 10n ** BigInt(places))
		: fraction(digits * 10n ** BigInt(-places), 1n);
}

function operation(
	left: Fraction,
	op: "+" | "-" | "*" | "/",
	right: Fraction,
): Result {
	const { numerator: a, denominator: b } = left;
	const { numerator: c, denominator: d } = right;
	if (op === "/") return fraction(a * d, b * c);
	if (op === "*") return fraction(a * c, b * d);
	return fraction(op === "+" ? a * d + c * b : a * d - c * b, b * d);
}

function evaluate(
	ast: FormulaExprAst,
	read: (columnId: string) => string | undefined,
): Result {
	switch (ast.kind) {
		case "literal":
			return parse(ast.value, "non_finite_literal");
		case "column":
			return parse(read(ast.columnId) ?? "", "non_numeric_operand");
		case "unary": {
			const operand = evaluate(ast.operand, read);
			if (!operand.ok || ast.op === "+") return operand;
			return fraction(-operand.value.numerator, operand.value.denominator);
		}
		case "binary": {
			const left = evaluate(ast.left, read);
			if (!left.ok) return left;
			const right = evaluate(ast.right, read);
			return right.ok ? operation(left.value, ast.op, right.value) : right;
		}
		case "sum": {
			let total: Result = fraction(0n, 1n);
			for (const arg of ast.args) {
				if (!total.ok) return total;
				const next = evaluate(arg, read);
				if (!next.ok) return next;
				total = operation(total.value, "+", next.value);
			}
			return total;
		}
	}
}

export function evaluateRoundedDecimal(
	ast: FormulaExprAst,
	read: (columnId: string) => string | undefined,
	scale: number,
): { ok: true; value: string } | Failure {
	const result = evaluate(ast, read);
	if (!result.ok) return result;
	const { numerator, denominator } = result.value;
	const scaled = abs(numerator) * 10n ** BigInt(scale);
	const rounded =
		scaled / denominator +
		(2n * (scaled % denominator) >= denominator ? 1n : 0n);
	const sign = numerator < 0n && rounded !== 0n ? "-" : "";
	const digits = rounded.toString().padStart(scale + 1, "0");
	return {
		ok: true,
		value:
			sign +
			(scale === 0
				? digits
				: `${digits.slice(0, -scale)}.${digits.slice(-scale)}`),
	};
}

export function compareConfirmedFormula(
	step: Extract<PlanStep, { op: "derive_formula_check" }>,
	read: (columnId: string) => string | undefined,
	rid: number,
): DiagnosticRecord | undefined {
	const rule = step.businessRule;
	if (!rule) return;
	const result = evaluateRoundedDecimal(step.expression, read, step.scale);
	const observed = read(step.targetColumnId);
	const actual = parse(observed ?? "", "non_numeric_target");
	let failure = !result.ok
		? result.reason
		: !actual.ok
			? actual.reason
			: undefined;
	if (result.ok && actual.ok) {
		const expected = parse(result.value, "decimal_precision_limit");
		const tolerance = parse(String(step.tolerance), "invalid_tolerance");
		if (expected.ok && tolerance.ok) {
			const a = actual.value,
				b = expected.value,
				t = tolerance.value;
			if (
				abs(a.numerator * b.denominator - b.numerator * a.denominator) *
					t.denominator <=
				t.numerator * a.denominator * b.denominator
			)
				return;
		} else failure = "decimal_precision_limit";
	}
	const family = failure
		? failure === "division_by_zero"
			? "NUM08"
			: "FX06"
		: rule;
	return {
		id: `step-${step.id}-${family}-r${rid}`,
		family,
		reason: failure ?? "confirmed_formula_mismatch",
		ruleVersion: 1,
		status: "VIOLATION",
		severity: "warning",
		scope: `cell:${step.targetColumnId}:${rid}`,
		columnId: step.targetColumnId,
		rid,
		count: 1,
		messageKey: `diag.${family.toLowerCase()}`,
		safeArgs: {
			rule: rule,
			expected: result.ok ? result.value : "",
			observed: observed ?? "",
			rid,
		},
	};
}
