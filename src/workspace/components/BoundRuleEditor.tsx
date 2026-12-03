import { useState } from "react";
import {
	type BoundCode,
	type BoundRule,
	pairRules,
	ruleLabels,
	validRule,
} from "../../domain/bound-rules.ts";
import type { PolicySnapshot } from "../../domain/index.ts";
export function BoundRuleEditor({
	columns,
	policy,
	onChange,
}: {
	columns: readonly { columnId: string; displayLabel: string }[];
	policy: PolicySnapshot;
	onChange: (p: PolicySnapshot) => void;
}) {
	const [code, setCode] = useState<BoundCode>("DAT08"),
		[column, setColumn] = useState(""),
		[other, setOther] = useState(""),
		[min, setMin] = useState(""),
		[max, setMax] = useState("");
	const range = code === "DOM09" || code === "NUM07";
	const rule: BoundRule = {
		code,
		column,
		...(pairRules.has(code) ? { other } : {}),
		...(range ? { min, max } : {}),
	};
	const rules = policy.boundRules ?? [];
	const options = columns.map((c) => (
		<option key={c.columnId} value={c.columnId}>
			{c.displayLabel}
		</option>
	));
	return (
		<details className="my-2">
			<summary>Quy tắc nghiệp vụ theo cột</summary>
			<label>
				Quy tắc{" "}
				<select
					aria-label="Quy tắc"
					value={code}
					onChange={(e) => setCode(e.target.value as BoundCode)}
				>
					{Object.entries(ruleLabels).map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			</label>
			<label>
				Cột kiểm tra{" "}
				<select
					aria-label="Cột kiểm tra"
					value={column}
					onChange={(e) => setColumn(e.target.value)}
				>
					<option value="">Chọn cột</option>
					{options}
				</select>
			</label>
			{pairRules.has(code) && (
				<label>
					Cột đối chiếu{" "}
					<select
						aria-label="Cột đối chiếu"
						value={other}
						onChange={(e) => setOther(e.target.value)}
					>
						<option value="">Chọn cột</option>
						{options}
					</select>
				</label>
			)}
			{range && (
				<>
					<label>
						Từ{" "}
						<input
							type={code === "DOM09" ? "date" : "number"}
							value={min}
							onChange={(e) => setMin(e.target.value)}
						/>
					</label>
					<label>
						Đến{" "}
						<input
							type={code === "DOM09" ? "date" : "number"}
							value={max}
							onChange={(e) => setMax(e.target.value)}
						/>
					</label>
				</>
			)}
			<button
				type="button"
				disabled={
					!column ||
					!validRule(rule) ||
					rules.length >= 32 ||
					rules.some((r) => JSON.stringify(r) === JSON.stringify(rule))
				}
				onClick={() => onChange({ ...policy, boundRules: [...rules, rule] })}
			>
				Xác nhận quy tắc
			</button>
			{rules.map((r, i) => (
				<div key={JSON.stringify(r)}>
					{ruleLabels[r.code]} ·{" "}
					{[r.column, r.other]
						.filter(Boolean)
						.map((id) => columns.find((c) => c.columnId === id)?.displayLabel)
						.join(", ")}{" "}
					{r.min} {r.max}{" "}
					<button
						type="button"
						onClick={() =>
							onChange({
								...policy,
								boundRules: rules.filter((_, n) => i !== n),
							})
						}
					>
						Bỏ quy tắc
					</button>
				</div>
			))}
		</details>
	);
}
