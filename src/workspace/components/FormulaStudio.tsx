import { useState } from "react";
import { evaluateRoundedDecimal } from "../../domain/decimal-formula.ts";
import { parseFormulaExpression } from "../../domain/formula-parser.ts";
import type {
	ColumnDescriptor,
	FormulaExprAst,
	PlanStep,
	PreviewRowSample,
} from "../../domain/index.ts";

type FormulaStep = Extract<PlanStep, { op: "derive_formula_check" }>;

export function FormulaStudio({
	step,
	columns,
	samples,
	onChange,
}: {
	step: FormulaStep;
	columns: readonly ColumnDescriptor[];
	samples: readonly PreviewRowSample[];
	onChange: (step: FormulaStep) => void;
}) {
	function print(expr: FormulaExprAst): string {
		if (expr.kind === "column") return `[${expr.columnId}]`;
		if (expr.kind === "literal") return String(expr.value);
		if (expr.kind === "unary") return `${expr.op}(${print(expr.operand)})`;
		if (expr.kind === "binary")
			return `(${print(expr.left)} ${expr.op} ${print(expr.right)})`;
		return `SUM(${expr.args.map(print).join(", ")})`;
	}

	const [editor, setEditor] = useState<string | null>(null);
	const input = editor ?? print(step.expression);
	const parsed = parseFormulaExpression(input, columns);
	const numeric = columns.filter((col) =>
		["decimal", "integer"].includes(col.inferredType),
	);
	const first = numeric[0];
	return (
		<div className="flex flex-col gap-2">
			<label>
				Chế độ{" "}
				<select
					data-testid="formula-mode"
					value={step.mode}
					onChange={(event) => {
						if (event.target.value === "check" && first) {
							onChange({
								...step,
								mode: "check",
								targetColumnId: first.columnId,
							});
						} else {
							const targetColumnId = `${step.id}_calc`;
							onChange({
								...step,
								mode: "create",
								businessRule: undefined,
								targetColumnId,
							});
						}
					}}
				>
					<option value="create">Tạo cột</option>
					<option value="check" disabled={!first}>
						Kiểm tra
					</option>
				</select>
			</label>
			{step.mode === "check" && (
				<label>
					Quy tắc đối chiếu đã xác nhận{" "}
					<select
						data-testid="formula-rule"
						value={step.businessRule ?? ""}
						onChange={(event) =>
							onChange({
								...step,
								businessRule:
									(event.target.value as FormulaStep["businessRule"]) ||
									undefined,
							})
						}
					>
						<option value="">Công thức chung</option>
						<option value="DOM03">Thành tiền bán hàng</option>
						<option value="DOM08">Tỷ lệ marketing</option>
						<option value="DOM10">Tổng tài chính</option>
						<option value="DOM12">Phương trình tồn kho</option>
					</select>
				</label>
			)}
			{step.mode === "check" && (
				<label>
					Cột đối chiếu{" "}
					<select
						value={step.targetColumnId}
						onChange={(event) =>
							onChange({ ...step, targetColumnId: event.target.value })
						}
					>
						{numeric.map((col) => (
							<option key={col.columnId} value={col.columnId}>
								{col.displayLabel}
							</option>
						))}
					</select>
				</label>
			)}
			<label className="flex flex-col gap-1">
				Công thức
				<textarea
					data-testid="formula-studio-input"
					value={input}
					onChange={(event) => setEditor(event.target.value)}
					className="w-full rounded border p-1.5 font-mono"
				/>
			</label>
			{input.trim() === "/" ? (
				<div data-testid="formula-var-picker" className="flex flex-wrap gap-1">
					{numeric.map((col) => (
						<button
							key={col.columnId}
							type="button"
							className="df-btn-secondary"
							onClick={() => setEditor(`[${col.columnId}]`)}
						>
							{col.displayLabel}
						</button>
					))}
				</div>
			) : parsed.ok ? (
				<ol className="list-decimal pl-5 font-mono">
					{samples.slice(0, 5).map((row) => {
						const result = evaluateRoundedDecimal(
							parsed.ast,
							(id) => {
								const tag = row.tags[id];
								return tag === "integer" || tag === "decimal"
									? row.values[id]
									: undefined;
							},
							step.scale,
						);
						return <li key={row.rid}>{result.ok ? result.value : "#CALC!"}</li>;
					})}
				</ol>
			) : (
				<p role="status">
					{parsed.code === "UNSUPPORTED_FUNCTION"
						? "[FX04] "
						: parsed.code === "SYNTAX_ERROR"
							? "[FX03] "
							: ""}
					{parsed.messageVi}
				</p>
			)}
			<button
				type="button"
				className="df-btn-secondary"
				disabled={!parsed.ok || editor === null}
				onClick={() => {
					if (!parsed.ok) return;
					onChange({ ...step, expression: parsed.ast });
					setEditor(null);
				}}
			>
				Áp dụng công thức
			</button>
		</div>
	);
}
