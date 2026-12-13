import type {
	ColumnDescriptor,
	DiagnosticRecord,
	PolicySnapshot,
} from "../domain/index.ts";

type Rule = Pick<
	DiagnosticRecord,
	"family" | "reason" | "status" | "severity" | "messageKey" | "suggestedOp"
> & { predicate: string };

export function columnRules(
	col: ColumnDescriptor,
	cid: string,
	policy: PolicySnapshot,
) {
	const value = `trim(${cid})`;
	const rules: Rule[] = [
		{
			family: "SCH04",
			predicate: `lower(${value}) IN ('n/a','#n/a','na','null','none','nan','-','--')`,
			reason: "candidate_missing_tokens_unconfirmed",
			status: "NEEDS_DECISION",
			severity: "info",
			messageKey: "diag.sch04.tokens",
		},
		{
			family: "TXT02",
			predicate: `${cid} <> nfc_normalize(${cid})`,
			reason: "non_nfc_unicode",
			status: "VIOLATION",
			severity: "warning",
			messageKey: "diag.txt02.nfc",
			suggestedOp: "trim_and_case",
		},
		{
			family: "TXT04",
			predicate: `regexp_matches(${cid}, '[\\x{200B}-\\x{200D}\\x{FEFF}\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]')`,
			reason: "invisible_or_control_chars",
			status: "VIOLATION",
			severity: "warning",
			messageKey: "diag.txt04.control",
		},
	];
	const target = policy.columnTargetTypes[col.columnId];
	if (target) {
		const integer = `regexp_full_match(${cid}, '-?(0|[1-9][0-9]*)')`;
		const fixed = `regexp_full_match(${cid}, '-?(0|[1-9][0-9]*)[.][0-9]+')`;
		const scientific = `(regexp_full_match(${cid}, '-?(0|[1-9][0-9]*)([.][0-9]+)?[eE][+-]?[0-9]+') AND coalesce(isfinite(try_cast(${cid} AS DOUBLE)),false))`;
		const numeric = `(${integer} OR ${fixed} OR ${scientific})`;
		const valid = {
			integer,
			decimal: numeric,
			text: `NOT ${numeric}`,
			date: `regexp_full_match(trim(${cid}), '[0-9]{4}-[0-9]{2}-[0-9]{2}') AND try_cast(trim(${cid}) AS DATE) IS NOT NULL`,
			boolean: "false",
			timestamp: "false",
		}[target];
		rules.push({
			family: "SCH06",
			reason: "confirmed_target_type_mismatch",
			predicate: `NOT (${valid})`,
			status: "VIOLATION",
			severity: "warning",
			messageKey: "diag.sch06.type",
		});
	}
	const label = col.sourceLabel.toLowerCase();
	if (/qty|quantity|số lượng|luong|price|đơn giá|gia|stock|tồn/.test(label)) {
		rules.push({
			family: "DOM02",
			predicate: `try_cast(${value} AS DOUBLE) < 0`,
			reason: "negative_quantity_or_price",
			status: "NEEDS_DECISION",
			severity: "warning",
			messageKey: "diag.dom02.negative",
			suggestedOp: "filter_rows",
		});
	}
	const contacts: string[] = [];
	if (/email/.test(label))
		contacts.push(
			`NOT regexp_full_match(${value}, '[^\\s@]+@[^\\s@]+\\.[^\\s@]+')`,
		);
	if (/phone|sdt|sđt|tel|mobile/.test(label))
		contacts.push(`NOT regexp_full_match(${value}, '\\+?[0-9\\s().-]{7,18}')`);
	if (contacts.length)
		rules.push({
			family: "DOM04",
			predicate: `${value} <> '' AND (${contacts.join(" OR ")})`,
			reason: "invalid_email_or_phone_format",
			status: "VIOLATION",
			severity: "warning",
			messageKey: "diag.dom04.contact",
		});
	const date =
		(policy.columnRoles[col.columnId] ?? col.inferredRole) === "date" ||
		policy.columnTargetTypes[col.columnId] === "date" ||
		col.inferredType === "date";
	return { rules, date };
}

export function collectColumnRules(
	rules: Rule[],
	stats: Record<string, unknown>,
	columnId: string,
	denominator: number,
): DiagnosticRecord[] {
	const found: DiagnosticRecord[] = [];
	for (const { predicate: _predicate, ...rule } of rules) {
		const count = Number(stats[rule.family] ?? 0);
		if (count) {
			const rawRids = stats[`${rule.family}_rids`];
			const affectedRids = rawRids
				? Array.from(rawRids as Iterable<bigint | number>, Number)
				: [];
			found.push({
				...rule,
				id: `col-${rule.family}-${columnId}`,
				ruleVersion: 1,
				scope: `column:${columnId}`,
				columnId,
				count,
				denominator,
				rid: affectedRids[0],
				affectedRids,
				safeArgs: { columnId, count },
			});
		}
	}
	return found;
}
