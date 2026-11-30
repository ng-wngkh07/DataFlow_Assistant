import type {
	BusinessOperation,
	ColumnDescriptor,
	PlanStep,
	PolicySnapshot,
} from "../domain/index.ts";

export function createAiDraftStep(
	op: BusinessOperation,
	column: ColumnDescriptor,
	policy: PolicySnapshot,
): PlanStep | null {
	const { columnId, inferredRole, inferredType } = column;
	const id = `ai_${crypto.randomUUID()}`;
	const pending = { id, enabled: false } as const;

	switch (op) {
		case "remove_duplicates":
			return {
				id,
				enabled: true,
				op: "deduplicate",
				mode: "key",
				columnIds: [columnId],
				keep: "first_source",
				incompleteKey: "keep",
			};
		case "trim_and_case":
			return {
				id,
				enabled: true,
				op,
				columnId,
				nfc: true,
				trim: true,
				collapseSpaces: true,
				casing: "none",
				locale: policy.locale,
			};
		case "handle_missing":
			return {
				...pending,
				op: "fill_missing",
				columnId,
				source:
					inferredType === "integer" || inferredType === "decimal"
						? { kind: "statistic", stat: "median", scale: 2 }
						: { kind: "literal", value: { tag: "text", value: "" } },
			};
		case "fix_data_type":
			if (inferredRole === "date" || inferredType === "date") {
				return {
					...pending,
					op: "normalize_date",
					columnId,
					inputFormat: "ISO",
					onInvalid: "keep_and_flag",
				};
			}
			if (inferredRole === "currency") {
				return {
					...pending,
					op: "parse_currency",
					columnId,
					locale: policy.locale,
					currency: policy.locale === "vi-VN" ? "VND" : "USD",
					scale: policy.locale === "vi-VN" ? 0 : 2,
					rounding: "half_up",
					onInvalid: "keep_and_flag",
				};
			}
			return null;
		case "filter_rows":
			return {
				...pending,
				op,
				predicate: {
					kind: "compare",
					columnId,
					op: "eq",
					value: { tag: "text", value: "" },
				},
				unknownPolicy: "keep",
			};
		case "create_calculated_column":
			return {
				...pending,
				op: "derive_formula_check",
				mode: "create",
				expression: { kind: "column", columnId },
				targetColumnId: `d_${id}`,
				targetLabel: "calc",
				scale: 2,
				tolerance: 0,
			};
		case "extract_code_pattern":
			return {
				...pending,
				op,
				sourceColumnId: columnId,
				targetColumnId: `d_${id}`,
				targetLabel: `${column.displayLabel.slice(0, 123)}_part`,
				strategy: { kind: "split", delimiter: "-", index: 0 },
			};
		case "group_and_aggregate":
			return {
				...pending,
				op: "aggregate_group",
				groupColumnIds: [columnId],
				aggregation: "count_rows",
				includeMissingGroup: true,
			};
		case "load_data":
			return null;
	}
}
