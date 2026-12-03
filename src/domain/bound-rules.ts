import type { DiagnosticRecord, PolicySnapshot } from "./index.ts";

export const ruleLabels = {
	DAT05: "XLSX · xác nhận cột ngày có số serial chưa định dạng",
	DAT07: "Ngày · cảnh báo mất phần giờ",
	DAT10: "Khoảng giờ cùng ngày · giờ đầu ≤ giờ cuối",
	DAT11: "Ngày · yêu cầu năm bốn chữ số và đủ ngày tháng",
	NUM01: "Số · kiểm tra chuỗi chưa chốt dấu phân cách",
	NUM03: "Số · kiểm tra NaN hoặc vô cực",
	NUM04: "Số nguyên · yêu cầu phạm vi nguyên an toàn",
	DAT08: "Ngày sinh không sau ngày tham chiếu",
	DAT09: "Ngày bắt đầu ≤ ngày kết thúc",
	DOM05: "CRM · ngày sinh không sau ngày tham chiếu",
	DOM07: "Marketing · số click ≤ lượt hiển thị cùng kỳ",
	DOM11: "Kho · tồn không âm",
	DOM01: "Bán hàng · khóa đơn và dòng là duy nhất",
	DOM06: "CRM · cùng định danh có thuộc tính nhất quán",
	DOM09: "Tài chính · ngày hạch toán trong kỳ",
	NUM07: "Số phải thuộc khoảng đã chọn",
} as const;
export type BoundCode = keyof typeof ruleLabels;
export const pairRules = new Set<BoundCode>([
	"DAT09",
	"DAT10",
	"DOM07",
	"DOM01",
	"DOM06",
]);
export type BoundRule = {
	code: BoundCode;
	column: string;
	other?: string;
	min?: string;
	max?: string;
};

export function isoDay(value: string) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(value + "T00:00:00Z");
	return (
		Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
	);
}
const numericSyntax = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
function numeric(s: string) {
	return numericSyntax.test(s) && Number.isFinite(Number(s));
}
export function validRule(rule: BoundRule) {
	if (pairRules.has(rule.code))
		return Boolean(rule.other && rule.other !== rule.column);
	if (rule.code === "DOM09")
		return (
			isoDay(rule.min ?? "") &&
			isoDay(rule.max ?? "") &&
			(rule.min ?? "") <= (rule.max ?? "")
		);
	if (rule.code === "NUM07")
		return (
			numeric(rule.min ?? "") &&
			numeric(rule.max ?? "") &&
			Number(rule.min) <= Number(rule.max)
		);
	return true;
}
export function createBoundScan(policy: PolicySnapshot, format: string) {
	const rules = (policy.boundRules ?? [])
		.filter((r) => validRule(r) && (r.code !== "DAT05" || format === "xlsx"))
		.map((rule) => ({
			rule,
			seen: new Map<string, string>(),
			count: 0,
			eligible: 0,
			rids: [] as number[],
		}));
	return {
		visit(rid: number, read: (column: string) => string | undefined) {
			for (const r of rules) {
				const { rule } = r;
				const a = read(rule.column);
				const b = rule.other ? read(rule.other) : undefined;
				if (
					a === undefined ||
					a === "" ||
					(pairRules.has(rule.code) && (b === undefined || b === ""))
				)
					continue;
				let bad = false;
				switch (rule.code) {
					case "DAT05":
						bad = /^[0-9]{1,7}(?:\.\d+)?$/.test(a);
						break;
					case "DAT07":
						bad = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(a);
						break;
					case "DAT10": {
						const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
						if (!b || !time.test(a) || !time.test(b)) continue;
						bad = a > b;
						break;
					}
					case "DAT11":
						bad = /^\d{1,2}[/-]\d{1,2}[/-]\d{2}$|^\d{4}-\d{2}$/.test(a);
						break;
					case "NUM01":
						bad = /^[+-]?\d{1,3}[,.]\d{3}$/.test(a);
						break;
					case "NUM03":
						bad =
							/^[+-]?(?:nan|inf(?:inity)?)$/i.test(a) ||
							(numericSyntax.test(a) && !Number.isFinite(Number(a)));
						break;
					case "NUM04":
						bad = /^[+-]?\d+$/.test(a) && !Number.isSafeInteger(Number(a));
						break;
					case "DAT08":
					case "DOM05":
						if (!isoDay(a)) continue;
						bad = a > policy.referenceDate;
						break;
					case "DAT09":
						if (!isoDay(a) || !b || !isoDay(b)) continue;
						bad = a > b;
						break;
					case "DOM09":
						if (!isoDay(a)) continue;
						bad = a < (rule.min ?? "") || a > (rule.max ?? "");
						break;
					case "NUM07":
						if (!numeric(a)) continue;
						bad = Number(a) < Number(rule.min) || Number(a) > Number(rule.max);
						break;
					case "DOM11":
						if (!numeric(a)) continue;
						bad = Number(a) < 0;
						break;
					case "DOM07":
						if (!numeric(a) || !b || !numeric(b)) continue;
						bad = Number(a) < 0 || Number(b) < 0 || Number(a) > Number(b);
						break;
					case "DOM01": {
						const key = JSON.stringify([a, b]);
						bad = r.seen.has(key);
						r.seen.set(key, "");
						break;
					}
					case "DOM06":
						if (r.seen.has(a)) bad = r.seen.get(a) !== b;
						else if (b !== undefined) r.seen.set(a, b);
						break;
				}
				r.eligible++;
				if (bad) {
					r.count++;
					if (r.rids.length < 500) r.rids.push(rid);
				}
			}
		},
		diagnostics(): DiagnosticRecord[] {
			return rules.flatMap(({ rule, count, eligible, rids }, index) =>
				count
					? [
							{
								id: `bound-${index}-${rule.code}`,
								family: rule.code,
								reason: "confirmed_business_rule_violation",
								ruleVersion: 1,
								status: "VIOLATION",
								severity: "warning",
								scope: `column:${rule.column}`,
								columnId: rule.column,
								affectedRids: rids,
								count,
								denominator: eligible,
								messageKey: `diag.${rule.code.toLowerCase()}`,
								safeArgs: { count },
							},
						]
					: [],
			);
		},
	};
}
