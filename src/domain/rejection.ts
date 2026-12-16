import type { FilterPredicate, PlanStep, TypedLiteral } from "./plan.ts";

export function rejectionReason(
	step: PlanStep | undefined,
	columns: readonly { columnId: string; displayLabel: string }[],
	lang: "vi" | "en",
) {
	const vi = lang === "vi";
	const label = (id: string) =>
		JSON.stringify(
			(columns.find((c) => c.columnId === id)?.displayLabel || id).slice(0, 80),
		);
	const value = (v: TypedLiteral) =>
		v.tag === "null"
			? "NULL"
			: JSON.stringify(String(v.value).slice(0, 80)) +
				(String(v.value).length > 80 ? "…" : "");
	function describeFilter(p: FilterPredicate): string {
		switch (p.kind) {
			case "and":
			case "or":
				return (
					"(" +
					p.children
						.map(describeFilter)
						.join(
							p.kind === "and"
								? vi
									? " và "
									: " AND "
								: vi
									? " hoặc "
									: " OR ",
						) +
					")"
				);
			case "not":
				return (vi ? "không " : "NOT ") + describeFilter(p.child);
			case "null_check":
				return (
					label(p.columnId) +
					(p.op === "is_null"
						? vi
							? " trống"
							: " is empty"
						: vi
							? " có dữ liệu"
							: " is present")
				);
			case "in":
				return (
					label(p.columnId) +
					(vi ? " thuộc " : " in ") +
					p.values.slice(0, 5).map(value).join(", ") +
					(p.values.length > 5 ? "…" : "")
				);
			case "compare":
				return (
					label(p.columnId) +
					" " +
					{ eq: "=", neq: "≠", lt: "<", gt: ">", lte: "≤", gte: "≥" }[p.op] +
					" " +
					value(p.value)
				);
		}
	}
	if (step?.op === "deduplicate") {
		const keys =
			step.mode === "whole_row"
				? vi
					? "toàn bộ dòng"
					: "whole row"
				: step.columnIds?.map(label).join(", ");
		const keep =
			step.keep === "first_source"
				? vi
					? "dòng đầu"
					: "first row"
				: vi
					? "dòng đầy đủ nhất"
					: "most complete row";
		return vi
			? `Trùng${step.fuzzy ? " gần đúng" : ""} theo ${keys}. Giữ ${keep}. Kiểm tra khóa và cách chọn dòng giữ lại.`
			: `${step.fuzzy ? "Approximate duplicate" : "Duplicate"} by ${keys}. Kept ${keep}. Check key columns and retention rule.`;
	}
	if (step?.op !== "filter_rows")
		return vi ? "Kiểm tra lại bước loại dòng." : "Review the removal step.";
	const condition = describeFilter(step.predicate);
	const rule =
		condition.length > 360 ? condition.slice(0, 360) + "…" : condition;
	const unknown =
		step.unknownPolicy === "drop"
			? vi
				? " Loại cả kết quả chưa xác định."
				: " Unknown results also removed."
			: "";
	return vi
		? `Không đạt điều kiện giữ dòng ${rule}.${unknown} Kiểm tra giá trị và bộ lọc.`
		: `Row did not pass ${rule}.${unknown} Check values and filter.`;
}
