import { SlidersHorizontal } from "lucide-react";
import type { ColumnDescriptor, PlanStep } from "../../domain/index.ts";

interface StepInspectorProps {
	step: PlanStep | null;
	columns: readonly ColumnDescriptor[];
	onChange: (updated: PlanStep) => void;
}

export function StepInspector({ step, columns, onChange }: StepInspectorProps) {
	if (!step) {
		return (
			<div
				className="rounded-lg border p-3 text-xs flex items-center gap-2"
				style={{
					borderColor: "var(--border-subtle)",
					color: "var(--text-muted)",
				}}
			>
				<SlidersHorizontal className="w-4 h-4 shrink-0" />
				<span>
					Select any step node on the workflow canvas to edit its columns &amp;
					parameters.
				</span>
			</div>
		);
	}

	const inputStyle = {
		backgroundColor: "var(--bg-canvas)",
		borderColor: "var(--border-subtle)",
		color: "var(--text-primary)",
	};

	return (
		<div
			className="rounded-lg border p-3 flex flex-col gap-2.5 text-xs"
			style={{
				backgroundColor: "var(--bg-muted)",
				borderColor: "var(--accent-primary)",
			}}
		>
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-1.5 font-bold">
					<SlidersHorizontal
						className="w-3.5 h-3.5"
						style={{ color: "var(--accent-primary)" }}
					/>
					<span>
						Inspector: <code>{step.op}</code> ({step.id})
					</span>
				</div>
			</div>

			{step.op === "trim_and_case" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1 col-span-2">
						<span>Column</span>
						<select
							value={step.columnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => onChange({ ...step, columnId: e.target.value })}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel} ({c.columnId})
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Casing</span>
						<select
							value={step.casing}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									casing: e.target.value as typeof step.casing,
								})
							}
						>
							<option value="none">Keep</option>
							<option value="lower">lowercase</option>
							<option value="upper">UPPERCASE</option>
							<option value="title">Title Case</option>
						</select>
					</label>
					<div className="flex flex-col justify-center gap-1">
						<label className="flex items-center gap-1.5">
							<input
								type="checkbox"
								checked={step.trim}
								onChange={(e) => onChange({ ...step, trim: e.target.checked })}
							/>
							Trim spaces
						</label>
						<label className="flex items-center gap-1.5">
							<input
								type="checkbox"
								checked={step.collapseSpaces}
								onChange={(e) =>
									onChange({ ...step, collapseSpaces: e.target.checked })
								}
							/>
							Collapse multi-spaces
						</label>
						<label className="flex items-center gap-1.5">
							<input
								type="checkbox"
								checked={step.nfc}
								onChange={(e) => onChange({ ...step, nfc: e.target.checked })}
							/>
							Unicode NFC
						</label>
					</div>
				</div>
			)}

			{step.op === "deduplicate" && (
				<div className="flex flex-col gap-2">
					<label className="flex flex-col gap-1">
						<span>Mode</span>
						<select
							value={step.mode}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => {
								const mode = e.target.value as "whole_row" | "key";
								onChange({
									...step,
									mode,
									columnIds:
										mode === "key" ? [columns[0]?.columnId ?? "c1"] : undefined,
								});
							}}
						>
							<option value="whole_row">Exact Whole Row</option>
							<option value="key">By Key Column(s)</option>
						</select>
					</label>
					{step.mode === "key" && (
						<label className="flex flex-col gap-1">
							<span>Key Column</span>
							<select
								value={step.columnIds?.[0] ?? columns[0]?.columnId ?? "c1"}
								style={inputStyle}
								className="px-2 py-1.5 rounded border"
								onChange={(e) =>
									onChange({ ...step, columnIds: [e.target.value] })
								}
							>
								{columns.map((c) => (
									<option key={c.columnId} value={c.columnId}>
										{c.displayLabel} ({c.columnId})
									</option>
								))}
							</select>
						</label>
					)}
				</div>
			)}

			{step.op === "fill_missing" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1 col-span-2">
						<span>Column</span>
						<select
							value={step.columnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => onChange({ ...step, columnId: e.target.value })}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel} ({c.columnId})
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Strategy</span>
						<select
							value={
								step.source.kind === "statistic" ? step.source.stat : "literal"
							}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => {
								const v = e.target.value;
								if (v === "median" || v === "mean") {
									onChange({
										...step,
										source: { kind: "statistic", stat: v, scale: 2 },
									});
								} else {
									onChange({
										...step,
										source: {
											kind: "literal",
											value: { tag: "text", value: "0" },
										},
									});
								}
							}}
						>
							<option value="median">Median (Statistic)</option>
							<option value="mean">Mean (Statistic)</option>
							<option value="literal">Custom Literal</option>
						</select>
					</label>
					{step.source.kind === "literal" && (
						<label className="flex flex-col gap-1">
							<span>Literal Value</span>
							<input
								value={
									step.source.value.tag !== "null"
										? String(step.source.value.value)
										: ""
								}
								style={inputStyle}
								className="px-2 py-1.5 rounded border"
								onChange={(e) => {
									const val = e.target.value;
									const lit = /^-?\d+$/.test(val)
										? { tag: "integer" as const, value: val }
										: /^-?\d+\.\d+$/.test(val)
											? { tag: "decimal" as const, value: val }
											: { tag: "text" as const, value: val };
									onChange({
										...step,
										source: { kind: "literal", value: lit },
									});
								}}
							/>
						</label>
					)}
				</div>
			)}

			{step.op === "normalize_date" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1">
						<span>Column</span>
						<select
							value={step.columnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => onChange({ ...step, columnId: e.target.value })}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Source Format</span>
						<select
							value={step.inputFormat}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									inputFormat: e.target.value as typeof step.inputFormat,
								})
							}
						>
							<option value="DMY">DD/MM/YYYY (DMY)</option>
							<option value="MDY">MM/DD/YYYY (MDY)</option>
							<option value="ISO">YYYY-MM-DD (ISO)</option>
							<option value="EXCEL_1900">Excel Serial (1900)</option>
							<option value="EXCEL_1904">Excel Serial (1904)</option>
						</select>
					</label>
				</div>
			)}

			{step.op === "parse_currency" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1 col-span-2">
						<span>Column</span>
						<select
							value={step.columnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => onChange({ ...step, columnId: e.target.value })}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Locale</span>
						<select
							value={step.locale}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									locale: e.target.value as "vi-VN" | "en-US",
								})
							}
						>
							<option value="vi-VN">vi-VN (1.000,50)</option>
							<option value="en-US">en-US (1,000.50)</option>
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Currency Unit</span>
						<input
							value={step.currency}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({ ...step, currency: e.target.value || "VND" })
							}
						/>
					</label>
				</div>
			)}

			{step.op === "filter_rows" && step.predicate.kind === "compare" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1">
						<span>Column</span>
						<select
							value={step.predicate.columnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									predicate: {
										...step.predicate,
										columnId: e.target.value,
									} as typeof step.predicate,
								})
							}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Operator</span>
						<select
							value={step.predicate.op}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									predicate: {
										...step.predicate,
										op: e.target.value,
									} as typeof step.predicate,
								})
							}
						>
							<option value="gt">&gt;</option>
							<option value="gte">&gt;=</option>
							<option value="lt">&lt;</option>
							<option value="lte">&lt;=</option>
							<option value="eq">=</option>
							<option value="neq">!=</option>
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Value</span>
						<input
							value={
								step.predicate.value.tag !== "null"
									? String(step.predicate.value.value)
									: ""
							}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => {
								const raw = e.target.value;
								const lit = /^-?\d+$/.test(raw)
									? { tag: "integer" as const, value: raw }
									: /^-?\d+\.\d+$/.test(raw)
										? { tag: "decimal" as const, value: raw }
										: { tag: "text" as const, value: raw };
								onChange({
									...step,
									predicate: {
										...step.predicate,
										value: lit,
									} as typeof step.predicate,
								});
							}}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span>Unknown Policy</span>
						<select
							value={step.unknownPolicy}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									unknownPolicy: e.target.value as "keep" | "drop",
								})
							}
						>
							<option value="keep">Keep Unknown</option>
							<option value="drop">Drop Unknown</option>
						</select>
					</label>
				</div>
			)}

			{step.op === "extract_code_pattern" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1">
						<span>Source Column</span>
						<select
							value={step.sourceColumnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({ ...step, sourceColumnId: e.target.value })
							}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>New Target Label</span>
						<input
							value={step.targetLabel ?? step.targetColumnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({ ...step, targetLabel: e.target.value })
							}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span>Strategy</span>
						<select
							value={step.strategy.kind}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => {
								const k = e.target.value;
								if (k === "prefix")
									onChange({
										...step,
										strategy: { kind: "prefix", length: 3 },
									});
								else if (k === "slice")
									onChange({
										...step,
										strategy: { kind: "slice", start: 0, end: 4 },
									});
								else
									onChange({
										...step,
										strategy: { kind: "split", delimiter: "-", index: 0 },
									});
							}}
						>
							<option value="split">Split by delimiter</option>
							<option value="prefix">Prefix length</option>
							<option value="slice">Slice [start, end)</option>
						</select>
					</label>
					{step.strategy.kind === "split" && (
						<label className="flex flex-col gap-1">
							<span>Delimiter / Index</span>
							<div className="flex gap-1">
								<input
									value={step.strategy.delimiter}
									style={inputStyle}
									className="px-2 py-1.5 rounded border w-1/2"
									onChange={(e) =>
										onChange({
											...step,
											strategy: {
												kind: "split",
												delimiter: e.target.value || "-",
												index:
													step.strategy.kind === "split"
														? step.strategy.index
														: 0,
											},
										})
									}
								/>
								<input
									type="number"
									min={0}
									value={step.strategy.index}
									style={inputStyle}
									className="px-2 py-1.5 rounded border w-1/2"
									onChange={(e) =>
										onChange({
											...step,
											strategy: {
												kind: "split",
												delimiter:
													step.strategy.kind === "split"
														? step.strategy.delimiter
														: "-",
												index: Math.max(0, Number(e.target.value)),
											},
										})
									}
								/>
							</div>
						</label>
					)}
				</div>
			)}

			{step.op === "derive_formula_check" &&
				step.expression.kind === "binary" && (
					<div className="grid grid-cols-2 gap-2">
						<label className="flex flex-col gap-1">
							<span>Left Column</span>
							<select
								value={
									step.expression.left.kind === "column"
										? step.expression.left.columnId
										: (columns[0]?.columnId ?? "c1")
								}
								style={inputStyle}
								className="px-2 py-1.5 rounded border"
								onChange={(e) =>
									onChange({
										...step,
										expression: {
											...step.expression,
											left: { kind: "column", columnId: e.target.value },
										} as typeof step.expression,
									})
								}
							>
								{columns.map((c) => (
									<option key={c.columnId} value={c.columnId}>
										{c.displayLabel}
									</option>
								))}
							</select>
						</label>
						<label className="flex flex-col gap-1">
							<span>Op &amp; Right Column</span>
							<div className="flex gap-1">
								<select
									value={step.expression.op}
									style={inputStyle}
									className="px-1.5 py-1.5 rounded border"
									onChange={(e) =>
										onChange({
											...step,
											expression: {
												...step.expression,
												op: e.target.value as "+" | "-" | "*" | "/",
											} as typeof step.expression,
										})
									}
								>
									<option value="*">×</option>
									<option value="+">+</option>
									<option value="-">−</option>
									<option value="/">÷</option>
								</select>
								<select
									value={
										step.expression.right.kind === "column"
											? step.expression.right.columnId
											: (columns[0]?.columnId ?? "c1")
									}
									style={inputStyle}
									className="px-1.5 py-1.5 rounded border flex-1"
									onChange={(e) =>
										onChange({
											...step,
											expression: {
												...step.expression,
												right: { kind: "column", columnId: e.target.value },
											} as typeof step.expression,
										})
									}
								>
									{columns.map((c) => (
										<option key={c.columnId} value={c.columnId}>
											{c.displayLabel}
										</option>
									))}
								</select>
							</div>
						</label>
					</div>
				)}

			{step.op === "aggregate_group" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1">
						<span>Group By</span>
						<select
							value={step.groupColumnIds[0] ?? columns[0]?.columnId ?? "c1"}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({ ...step, groupColumnIds: [e.target.value] })
							}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>Aggregation</span>
						<select
							value={step.aggregation}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) =>
								onChange({
									...step,
									aggregation: e.target.value as typeof step.aggregation,
								})
							}
						>
							<option value="sum">SUM</option>
							<option value="mean">MEAN</option>
							<option value="median">MEDIAN</option>
							<option value="count_rows">COUNT ROWS</option>
							<option value="min">MIN</option>
							<option value="max">MAX</option>
						</select>
					</label>
					{step.aggregation !== "count_rows" && (
						<label className="flex flex-col gap-1 col-span-2">
							<span>Measure Column</span>
							<select
								value={step.measureColumnId ?? columns[0]?.columnId ?? "c1"}
								style={inputStyle}
								className="px-2 py-1.5 rounded border"
								onChange={(e) =>
									onChange({ ...step, measureColumnId: e.target.value })
								}
							>
								{columns.map((c) => (
									<option key={c.columnId} value={c.columnId}>
										{c.displayLabel}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
			)}

			{step.op === "rename_column" && (
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1">
						<span>Column</span>
						<select
							value={step.columnId}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => onChange({ ...step, columnId: e.target.value })}
						>
							{columns.map((c) => (
								<option key={c.columnId} value={c.columnId}>
									{c.displayLabel}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span>New Label</span>
						<input
							value={step.newLabel}
							style={inputStyle}
							className="px-2 py-1.5 rounded border"
							onChange={(e) => onChange({ ...step, newLabel: e.target.value })}
						/>
					</label>
				</div>
			)}
		</div>
	);
}
