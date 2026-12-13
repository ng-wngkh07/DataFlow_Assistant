import {
	type FilterPredicate,
	type FormulaExprAst,
	lookupJoinDerivedColId,
	type PlanStep,
} from "./plan.ts";
import type { ColumnDescriptor } from "./worker-protocol.ts";

export type FlowNodeCategory =
	| "loader"
	| "profiler"
	| "cleaner"
	| "transform"
	| "filter"
	| "aggregate"
	| "verifier";

export interface StepLineageInfo {
	stepId: string;
	op: PlanStep["op"];
	category: FlowNodeCategory;
	readsColumns: string[];
	writesColumns: string[];
	createsColumns: string[];
	changesRowset: boolean;
	upstreamStepIds: string[];
}

export interface ColumnLineageSummary {
	columnId: string;
	displayLabel: string;
	originStepId: "source_raw" | string;
	touchedByStepIds: string[];
	readByStepIds: string[];
	writtenByStepIds: string[];
}

export interface PlanLineageGraph {
	steps: StepLineageInfo[];
	columns: Record<string, ColumnLineageSummary>;
}

export function getStepCategory(op: PlanStep["op"]): FlowNodeCategory {
	switch (op) {
		case "deduplicate":
		case "fill_missing":
		case "trim_and_case":
		case "standardize_categories":
		case "mask_pii":
			return "cleaner";
		case "normalize_date":
		case "parse_currency":
		case "extract_code_pattern":
		case "split_column":
		case "winsorize_outliers":
		case "derive_formula_check":
		case "rename_column":
		case "lookup_join":
			return "transform";
		case "filter_rows":
			return "filter";
		case "aggregate_group":
			return "aggregate";
	}
}

function collectPredicateCols(pred: FilterPredicate, out: Set<string>): void {
	switch (pred.kind) {
		case "compare":
		case "in":
		case "null_check":
			out.add(pred.columnId);
			return;
		case "not":
			collectPredicateCols(pred.child, out);
			return;
		case "and":
		case "or":
			for (const c of pred.children) collectPredicateCols(c, out);
	}
}

function collectFormulaCols(ast: FormulaExprAst, out: Set<string>): void {
	switch (ast.kind) {
		case "literal":
			return;
		case "column":
			out.add(ast.columnId);
			return;
		case "unary":
			collectFormulaCols(ast.operand, out);
			return;
		case "binary":
			collectFormulaCols(ast.left, out);
			collectFormulaCols(ast.right, out);
			return;
		case "sum":
			for (const arg of ast.args) collectFormulaCols(arg, out);
	}
}

export function extractStepColumns(
	step: PlanStep,
	allKnownColumnIds: readonly string[],
): {
	reads: string[];
	writes: string[];
	creates: string[];
	changesRowset: boolean;
} {
	const reads = new Set<string>();
	const writes = new Set<string>();
	const creates = new Set<string>();
	let changesRowset = false;

	switch (step.op) {
		case "deduplicate":
			changesRowset = true;
			if (step.mode === "key" && step.columnIds?.length) {
				for (const c of step.columnIds) reads.add(c);
			} else {
				for (const c of allKnownColumnIds) reads.add(c);
			}
			break;
		case "fill_missing":
		case "normalize_date":
		case "parse_currency":
		case "trim_and_case":
		case "standardize_categories":
		case "winsorize_outliers":
		case "rename_column":
		case "mask_pii":
			reads.add(step.columnId);
			writes.add(step.columnId);
			break;
		case "filter_rows":
			changesRowset = true;
			collectPredicateCols(step.predicate, reads);
			break;
		case "extract_code_pattern":
		case "split_column":
			reads.add(step.sourceColumnId);
			creates.add(step.targetColumnId);
			writes.add(step.targetColumnId);
			break;
		case "derive_formula_check":
			collectFormulaCols(step.expression, reads);
			if (step.mode === "create") {
				creates.add(step.targetColumnId);
				writes.add(step.targetColumnId);
			} else {
				reads.add(step.targetColumnId);
				const checkCol = `${step.targetColumnId}_check`;
				creates.add(checkCol);
				writes.add(checkCol);
			}
			break;
		case "aggregate_group":
			for (const c of step.groupColumnIds) reads.add(c);
			if (step.measureColumnId) reads.add(step.measureColumnId);
			break;
		case "lookup_join": {
			reads.add(step.leftKeyColumnId);
			for (const colName of step.bringColumns) {
				const cid = lookupJoinDerivedColId(step.prefix, colName);
				creates.add(cid);
				writes.add(cid);
			}
			if (step.flagOrphans) {
				const stId = lookupJoinDerivedColId(step.prefix, "join_status");
				creates.add(stId);
				writes.add(stId);
			}
			break;
		}
	}

	return {
		reads: [...reads],
		writes: [...writes],
		creates: [...creates],
		changesRowset,
	};
}

/**
 * Computes full Column & Step Lineage Graph (dbt Cloud / Dataiku Flow style)
 * across all active or draft PlanSteps.
 */
export function computePlanLineage(
	steps: readonly PlanStep[],
	baseColumns: readonly ColumnDescriptor[],
): PlanLineageGraph {
	const knownIds = baseColumns.map((c) => c.columnId);
	const colSummaries: Record<string, ColumnLineageSummary> = {};
	const lastWriterByCol = new Map<string, string>();

	for (const col of baseColumns) {
		colSummaries[col.columnId] = {
			columnId: col.columnId,
			displayLabel: col.displayLabel,
			originStepId: "source_raw",
			touchedByStepIds: [],
			readByStepIds: [],
			writtenByStepIds: [],
		};
		lastWriterByCol.set(col.columnId, "source_raw");
	}

	const stepInfos: StepLineageInfo[] = [];

	for (const step of steps) {
		const meta = extractStepColumns(step, knownIds);
		const upstreams = new Set<string>();

		for (const r of meta.reads) {
			const w = lastWriterByCol.get(r);
			if (w) upstreams.add(w);
			const summary = colSummaries[r];
			if (summary) {
				if (!summary.readByStepIds.includes(step.id))
					summary.readByStepIds.push(step.id);
				if (!summary.touchedByStepIds.includes(step.id))
					summary.touchedByStepIds.push(step.id);
			}
		}

		for (const cr of meta.creates) {
			if (!knownIds.includes(cr)) knownIds.push(cr);
			if (!colSummaries[cr]) {
				const lbl =
					step.op === "extract_code_pattern" ||
					step.op === "derive_formula_check" ||
					step.op === "split_column"
						? (step.targetLabel ?? cr)
						: cr;
				colSummaries[cr] = {
					columnId: cr,
					displayLabel: lbl,
					originStepId: step.id,
					touchedByStepIds: [step.id],
					readByStepIds: [],
					writtenByStepIds: [step.id],
				};
			}
			lastWriterByCol.set(cr, step.id);
		}

		for (const wr of meta.writes) {
			const summary = colSummaries[wr];
			if (summary) {
				if (step.op === "rename_column") {
					summary.displayLabel = step.newLabel;
				}
				if (!summary.writtenByStepIds.includes(step.id))
					summary.writtenByStepIds.push(step.id);
				if (!summary.touchedByStepIds.includes(step.id))
					summary.touchedByStepIds.push(step.id);
			}
			lastWriterByCol.set(wr, step.id);
		}

		if (upstreams.size === 0) upstreams.add("source_raw");

		stepInfos.push({
			stepId: step.id,
			op: step.op,
			category: getStepCategory(step.op),
			readsColumns: meta.reads,
			writesColumns: meta.writes,
			createsColumns: meta.creates,
			changesRowset: meta.changesRowset,
			upstreamStepIds: [...upstreams],
		});
	}

	return { steps: stepInfos, columns: colSummaries };
}

function colLabel(colId: string, columns: readonly ColumnDescriptor[]): string {
	return columns.find((c) => c.columnId === colId)?.displayLabel ?? colId;
}

function describePredicateHuman(
	pred: FilterPredicate,
	columns: readonly ColumnDescriptor[],
	locale: "vi" | "en",
): string {
	switch (pred.kind) {
		case "compare": {
			const opStr =
				pred.op === "eq"
					? "="
					: pred.op === "neq"
						? "≠"
						: pred.op === "lt"
							? "<"
							: pred.op === "lte"
								? "≤"
								: pred.op === "gt"
									? ">"
									: "≥";
			const valStr =
				pred.value.tag === "null" ? "NULL" : String(pred.value.value);
			return `${colLabel(pred.columnId, columns)} ${opStr} ${valStr}`;
		}
		case "null_check":
			return pred.op === "is_null"
				? `${colLabel(pred.columnId, columns)} ${locale === "vi" ? "rỗng" : "is empty"}`
				: `${colLabel(pred.columnId, columns)} ${locale === "vi" ? "không rỗng" : "is not empty"}`;
		case "in": {
			const vals = pred.values
				.map((v) => (v.tag === "null" ? "NULL" : String(v.value)))
				.slice(0, 4)
				.join(", ");
			return `${colLabel(pred.columnId, columns)} ∈ [${vals}]`;
		}
		case "not":
			return `NOT (${describePredicateHuman(pred.child, columns, locale)})`;
		case "and":
			return pred.children
				.map((c) => describePredicateHuman(c, columns, locale))
				.join(locale === "vi" ? " VÀ " : " AND ");
		case "or":
			return pred.children
				.map((c) => describePredicateHuman(c, columns, locale))
				.join(locale === "vi" ? " HOẶC " : " OR ");
	}
}

function describeFormulaAst(
	ast: FormulaExprAst,
	columns: readonly ColumnDescriptor[],
): string {
	switch (ast.kind) {
		case "literal":
			return ast.value;
		case "column":
			return colLabel(ast.columnId, columns);
		case "unary":
			return `${ast.op}${describeFormulaAst(ast.operand, columns)}`;
		case "binary":
			return `(${describeFormulaAst(ast.left, columns)} ${ast.op} ${describeFormulaAst(ast.right, columns)})`;
		case "sum":
			return `SUM(${ast.args.map((a) => describeFormulaAst(a, columns)).join(", ")})`;
	}
}

/**
 * Plain-language Vietnamese / English description of any PlanStep for node cards & suggestions.
 */
export function describeStepHuman(
	step: PlanStep,
	columns: readonly ColumnDescriptor[],
	locale: "vi" | "en",
): { title: string; subtitle: string } {
	switch (step.op) {
		case "deduplicate": {
			const keys =
				step.mode === "key" && step.columnIds?.length
					? step.columnIds.map((id) => colLabel(id, columns)).join(", ")
					: locale === "vi"
						? "toàn bộ cột"
						: "whole row";
			return {
				title: locale === "vi" ? "Xóa dòng trùng lặp" : "Remove Duplicates",
				subtitle:
					locale === "vi"
						? `Theo ${keys} · giữ bản ghi đầu tiên`
						: `By ${keys} · keep first occurrence`,
			};
		}
		case "trim_and_case": {
			const c = colLabel(step.columnId, columns);
			const ops: string[] = [];
			if (step.trim) ops.push(locale === "vi" ? "cắt đầu/cuối" : "trim");
			if (step.collapseSpaces)
				ops.push(locale === "vi" ? "gộp khoảng trắng" : "collapse spaces");
			if (step.casing !== "none") ops.push(step.casing.toUpperCase());
			return {
				title:
					locale === "vi" ? `Chuẩn hóa văn bản (${c})` : `Clean Text (${c})`,
				subtitle: ops.join(" · ") || "NFC",
			};
		}
		case "fill_missing": {
			const c = colLabel(step.columnId, columns);
			const fill =
				step.source.kind === "statistic"
					? step.source.stat === "median"
						? locale === "vi"
							? "Trung vị (Median)"
							: "Median"
						: locale === "vi"
							? "Trung bình (Mean)"
							: "Mean"
					: step.source.value.tag === "null"
						? "NULL"
						: `"${String(step.source.value.value)}"`;
			return {
				title: locale === "vi" ? `Điền ô trống (${c})` : `Fill Missing (${c})`,
				subtitle: locale === "vi" ? `Bằng ${fill}` : `With ${fill}`,
			};
		}
		case "normalize_date": {
			const c = colLabel(step.columnId, columns);
			return {
				title:
					locale === "vi" ? `Chuẩn hóa ngày (${c})` : `Normalize Date (${c})`,
				subtitle: `${step.inputFormat} → YYYY-MM-DD`,
			};
		}
		case "parse_currency": {
			const c = colLabel(step.columnId, columns);
			return {
				title:
					locale === "vi" ? `Tách số tiền tệ (${c})` : `Parse Currency (${c})`,
				subtitle: `${step.currency} (${step.locale}, scale ${step.scale})`,
			};
		}
		case "filter_rows": {
			const expr = describePredicateHuman(step.predicate, columns, locale);
			const unk =
				step.unknownPolicy === "keep"
					? locale === "vi"
						? "giữ ô trống"
						: "keep unknown"
					: locale === "vi"
						? "bỏ ô trống"
						: "drop unknown";
			return {
				title: locale === "vi" ? "Lọc dòng theo điều kiện" : "Filter Rows",
				subtitle: `${expr} (${unk})`,
			};
		}
		case "extract_code_pattern": {
			const src = colLabel(step.sourceColumnId, columns);
			const dst = step.targetLabel ?? step.targetColumnId;
			const detail =
				step.strategy.kind === "json_dict_array"
					? `json_dict_array(key="${step.strategy.key}", mode=${step.strategy.outputMode})`
					: step.strategy.kind === "split"
						? `split("${step.strategy.delimiter}")[${step.strategy.index}]`
						: step.strategy.kind === "prefix"
							? `prefix(${step.strategy.length})`
							: `slice(${step.strategy.start}..${step.strategy.end})`;
			return {
				title:
					step.strategy.kind === "json_dict_array"
						? locale === "vi"
							? `Tách thể loại/JSON ${src} → ${dst}`
							: `Extract Dict Array ${src} → ${dst}`
						: locale === "vi"
							? `Tách mã ${src} → ${dst}`
							: `Extract ${src} → ${dst}`,
				subtitle: detail,
			};
		}
		case "derive_formula_check": {
			const expr = describeFormulaAst(step.expression, columns);
			const dst = step.targetLabel ?? colLabel(step.targetColumnId, columns);
			return {
				title:
					step.mode === "create"
						? locale === "vi"
							? `Tạo cột công thức (${dst})`
							: `Derive Column (${dst})`
						: locale === "vi"
							? `Kiểm chứng công thức (${dst})`
							: `Verify Formula (${dst})`,
				subtitle:
					step.mode === "create"
						? `${dst} = ${expr}`
						: `|${dst} - (${expr})| ≤ ${step.tolerance}`,
			};
		}
		case "aggregate_group": {
			const grps = step.groupColumnIds
				.map((id) => colLabel(id, columns))
				.join(", ");
			const meas = step.measureColumnId
				? `(${colLabel(step.measureColumnId, columns)})`
				: "(*)";
			return {
				title: locale === "vi" ? "Tổng hợp theo nhóm" : "Group & Aggregate",
				subtitle: `${step.aggregation.toUpperCase()}${meas} BY ${grps}`,
			};
		}
		case "rename_column": {
			const c = colLabel(step.columnId, columns);
			return {
				title: locale === "vi" ? "Đổi tên cột" : "Rename Column",
				subtitle: `${c} → ${step.newLabel}`,
			};
		}
		case "standardize_categories": {
			const c = colLabel(step.columnId, columns);
			return {
				title:
					locale === "vi"
						? `Chuẩn hóa danh mục (${c})`
						: `Standardize Categories (${c})`,
				subtitle:
					step.mode === "explicit_map"
						? locale === "vi"
							? "Ánh xạ thủ công"
							: "Explicit mapping"
						: locale === "vi"
							? `Gom biến thể (${step.canonicalChoice})`
							: `Key collision (${step.canonicalChoice})`,
			};
		}
		case "winsorize_outliers": {
			const c = colLabel(step.columnId, columns);
			const lo = step.lowerBound !== undefined ? String(step.lowerBound) : "-∞";
			const hi = step.upperBound !== undefined ? String(step.upperBound) : "+∞";
			return {
				title:
					locale === "vi" ? `Chặn biên ngoại lai (${c})` : `Winsorize (${c})`,
				subtitle: `[${lo}, ${hi}]`,
			};
		}
		case "split_column": {
			const src = colLabel(step.sourceColumnId, columns);
			const dst = step.targetLabel ?? step.targetColumnId;
			return {
				title:
					locale === "vi"
						? `Tách cột ${src} → ${dst}`
						: `Split ${src} → ${dst}`,
				subtitle: `split("${step.delimiter}")[${step.partIndex}]`,
			};
		}
		case "lookup_join": {
			const left = colLabel(step.leftKeyColumnId, columns);
			return {
				title:
					locale === "vi"
						? `Nối bảng tham chiếu (${left} = ${step.rightKeyColumn})`
						: `Lookup Join (${left} = ${step.rightKeyColumn})`,
				subtitle: `+ ${step.bringColumns.join(", ")}`,
			};
		}
		case "mask_pii": {
			const c = colLabel(step.columnId, columns);
			return {
				title: locale === "vi" ? `Ẩn danh PII (${c})` : `Mask PII (${c})`,
				subtitle:
					step.strategy === "hash_sha256"
						? "SHA-256 hash"
						: step.strategy === "redact"
							? "[REDACTED]"
							: `Partial mask (last ${step.preserveLast})`,
			};
		}
	}
}

function qId(id: string): string {
	return `"${id.replace(/"/g, '""')}"`;
}

function qLit(v: string): string {
	return `'${v.replace(/'/g, "''")}'`;
}

function predToSql(pred: FilterPredicate, unk: "keep" | "drop"): string {
	const u = unk === "keep" ? "TRUE" : "FALSE";
	switch (pred.kind) {
		case "null_check":
			return pred.op === "is_null"
				? `${qId(pred.columnId)} IS NULL`
				: `${qId(pred.columnId)} IS NOT NULL`;
		case "compare": {
			const op =
				pred.op === "eq"
					? "="
					: pred.op === "neq"
						? "<>"
						: pred.op === "lt"
							? "<"
							: pred.op === "lte"
								? "<="
								: pred.op === "gt"
									? ">"
									: ">=";
			const val =
				pred.value.tag === "integer" || pred.value.tag === "decimal"
					? Number(pred.value.value)
					: qLit(pred.value.tag === "null" ? "" : String(pred.value.value));
			return `COALESCE(${qId(pred.columnId)} ${op} ${val}, ${u})`;
		}
		case "in": {
			const items = pred.values
				.filter((v) => v.tag !== "null")
				.map((v) => qLit(String(v.value)))
				.join(", ");
			return `COALESCE(${qId(pred.columnId)} IN (${items}), ${u})`;
		}
		case "not":
			return `NOT (${predToSql(pred.child, unk)})`;
		case "and":
			return `(${pred.children.map((c) => predToSql(c, unk)).join(" AND ")})`;
		case "or":
			return `(${pred.children.map((c) => predToSql(c, unk)).join(" OR ")})`;
	}
}

function formulaToSql(ast: FormulaExprAst): string {
	switch (ast.kind) {
		case "literal":
			return ast.value;
		case "column":
			return `TRY_CAST(${qId(ast.columnId)} AS DOUBLE)`;
		case "unary":
			return `${ast.op}(${formulaToSql(ast.operand)})`;
		case "binary":
			return `(${formulaToSql(ast.left)} ${ast.op} ${formulaToSql(ast.right)})`;
		case "sum":
			return `(${ast.args.map((a) => `COALESCE(${formulaToSql(a)}, 0)`).join(" + ")})`;
	}
}

/**
 * Generates deterministic, human-readable DuckDB SQL preview for node transparency (Mage.ai / dbt / n8n).
 */
export function describeStepSql(
	step: PlanStep,
	columns: readonly ColumnDescriptor[],
): string {
	const nameComment = `-- Step: ${step.id} (${step.op})`;
	switch (step.op) {
		case "deduplicate": {
			const keys =
				step.mode === "key" && step.columnIds?.length
					? step.columnIds.map(qId).join(", ")
					: columns.map((c) => qId(c.columnId)).join(", ");
			return `${nameComment}\nSELECT * EXCLUDE (_rn)\nFROM (\n  SELECT *, ROW_NUMBER() OVER (PARTITION BY ${keys} ORDER BY _rid) AS _rn\n  FROM working_table\n)\nWHERE _rn = 1\nORDER BY _rid;`;
		}
		case "trim_and_case": {
			let expr = qId(step.columnId);
			if (step.trim) expr = `TRIM(${expr})`;
			if (step.collapseSpaces)
				expr = `regexp_replace(${expr}, '\\\\s+', ' ', 'g')`;
			if (step.casing === "lower") expr = `LOWER(${expr})`;
			else if (step.casing === "upper") expr = `UPPER(${expr})`;
			return `${nameComment}\nUPDATE working_table\nSET ${qId(step.columnId)} = ${expr}\nWHERE ${qId(step.columnId)} IS NOT NULL;`;
		}
		case "fill_missing": {
			const valSql =
				step.source.kind === "statistic"
					? `(SELECT ${step.source.stat === "median" ? "MEDIAN" : "AVG"}(TRY_CAST(${qId(step.columnId)} AS DOUBLE)) FROM working_table)`
					: step.source.value.tag === "null"
						? "NULL"
						: qLit(String(step.source.value.value));
			return `${nameComment}\nUPDATE working_table\nSET ${qId(step.columnId)} = ${valSql}\nWHERE ${qId(step.columnId)} IS NULL OR TRIM(${qId(step.columnId)}) = '';`;
		}
		case "normalize_date":
			return `${nameComment}\nUPDATE working_table\nSET ${qId(step.columnId)} = strftime(try_strptime(TRIM(${qId(step.columnId)}), '${step.inputFormat === "MDY" ? "%m/%d/%Y" : step.inputFormat === "ISO" ? "%Y-%m-%d" : "%d/%m/%Y"}'), '%Y-%m-%d')\nWHERE ${qId(step.columnId)} IS NOT NULL;`;
		case "parse_currency":
			return `${nameComment}\nUPDATE working_table\nSET ${qId(step.columnId)} = ROUND(TRY_CAST(regexp_replace(${qId(step.columnId)}, '[^0-9.,-]', '', 'g') AS DOUBLE), ${step.scale})\nWHERE ${qId(step.columnId)} IS NOT NULL;`;
		case "filter_rows":
			return `${nameComment}\nDELETE FROM working_table\nWHERE NOT (${predToSql(step.predicate, step.unknownPolicy)});`;
		case "extract_code_pattern": {
			const src = qId(step.sourceColumnId);
			const dst = qId(step.targetColumnId);
			const expr =
				step.strategy.kind === "json_dict_array"
					? `-- Safe strict dict-array extract key=${qLit(step.strategy.key)} mode=${step.strategy.outputMode} delimiter=${qLit(step.strategy.delimiter)}\nNULL`
					: step.strategy.kind === "split"
						? `split_part(${src}, ${qLit(step.strategy.delimiter)}, ${step.strategy.index + 1})`
						: step.strategy.kind === "prefix"
							? `SUBSTRING(${src}, 1, ${step.strategy.length})`
							: `SUBSTRING(${src}, ${step.strategy.start + 1}, ${Math.max(1, step.strategy.end - step.strategy.start)})`;
			return `${nameComment}\nALTER TABLE working_table ADD COLUMN ${dst} VARCHAR;\nUPDATE working_table SET ${dst} = ${expr};`;
		}
		case "derive_formula_check": {
			const expr = formulaToSql(step.expression);
			if (step.mode === "create") {
				return `${nameComment}\nALTER TABLE working_table ADD COLUMN ${qId(step.targetColumnId)} DOUBLE;\nUPDATE working_table SET ${qId(step.targetColumnId)} = ROUND(${expr}, ${step.scale});`;
			}
			const checkCol = qId(`${step.targetColumnId}_check`);
			return `${nameComment}\nALTER TABLE working_table ADD COLUMN ${checkCol} VARCHAR;\nUPDATE working_table\nSET ${checkCol} = CASE\n  WHEN ABS(TRY_CAST(${qId(step.targetColumnId)} AS DOUBLE) - (${expr})) <= ${step.tolerance} THEN 'MATCH'\n  ELSE 'MISMATCH'\nEND;`;
		}
		case "aggregate_group": {
			const grps = step.groupColumnIds.map(qId).join(", ");
			const aggFn =
				step.aggregation === "count_rows"
					? "COUNT(*)"
					: step.aggregation === "count_valid"
						? `COUNT(${qId(step.measureColumnId ?? "*")})`
						: `${step.aggregation === "mean" ? "AVG" : step.aggregation.toUpperCase()}(TRY_CAST(${qId(step.measureColumnId ?? "")} AS DOUBLE))`;
			return `${nameComment}\nSELECT ${grps}, ${aggFn} AS ${qId(step.aggregation)}\nFROM working_table\nGROUP BY ${grps}\nORDER BY ${grps};`;
		}
		case "rename_column":
			return `${nameComment}\n-- Metadata display label projection\nALTER TABLE working_table RENAME COLUMN ${qId(step.columnId)} TO ${qId(step.newLabel)};`;
		case "standardize_categories":
			return `${nameComment}\n-- Deterministic clustering & canonical mapping on ${qId(step.columnId)} (mode=${step.mode}, canonicalChoice=${step.canonicalChoice})\nUPDATE working_table SET ${qId(step.columnId)} = COALESCE(canonical_map(${qId(step.columnId)}), ${qId(step.columnId)});`;
		case "winsorize_outliers": {
			const loExpr =
				step.lowerBound !== undefined
					? String(step.lowerBound)
					: `TRY_CAST(${qId(step.columnId)} AS DOUBLE)`;
			const hiExpr =
				step.upperBound !== undefined
					? String(step.upperBound)
					: `TRY_CAST(${qId(step.columnId)} AS DOUBLE)`;
			return `${nameComment}\n-- Winsorize / clamp ${qId(step.columnId)} [${step.lowerBound ?? "-inf"}, ${step.upperBound ?? "+inf"}]\nUPDATE working_table SET ${qId(step.columnId)} = ROUND(GREATEST(${loExpr}, LEAST(${hiExpr}, TRY_CAST(${qId(step.columnId)} AS DOUBLE))), ${step.scale}) WHERE ${qId(step.columnId)} IS NOT NULL;`;
		}
		case "split_column": {
			const expr = step.trimParts
				? `TRIM(split_part(${qId(step.sourceColumnId)}, ${qLit(step.delimiter)}, ${step.partIndex + 1}))`
				: `split_part(${qId(step.sourceColumnId)}, ${qLit(step.delimiter)}, ${step.partIndex + 1})`;
			return `${nameComment}\nALTER TABLE working_table ADD COLUMN ${qId(step.targetColumnId)} VARCHAR;\nUPDATE working_table SET ${qId(step.targetColumnId)} = ${expr};`;
		}
		case "lookup_join": {
			const cols = step.bringColumns
				.map(
					(c) =>
						`r.${qId(c)} AS ${qId(lookupJoinDerivedColId(step.prefix, c))}`,
				)
				.join(", ");
			const statusExpr = step.flagOrphans
				? `, CASE WHEN r.${qId(step.rightKeyColumn)} IS NULL THEN 'ORPHAN' ELSE 'MATCHED' END AS ${qId(lookupJoinDerivedColId(step.prefix, "join_status"))}`
				: "";
			return `${nameComment}\nSELECT w.*, ${cols}${statusExpr}\nFROM working_table w\nLEFT JOIN ref_lookup_table r\n  ON LOWER(TRIM(CAST(w.${qId(step.leftKeyColumnId)} AS VARCHAR))) = LOWER(TRIM(CAST(r.${qId(step.rightKeyColumn)} AS VARCHAR)));`;
		}
		case "mask_pii": {
			const col = qId(step.columnId);
			const maskExpr =
				step.strategy === "redact"
					? "'[REDACTED]'"
					: step.strategy === "hash_sha256"
						? `CONCAT('pii_', SUBSTR(sha256(CONCAT(${qLit(step.salt)}, ':', CAST(${col} AS VARCHAR))), 1, 16))`
						: `CASE WHEN regexp_matches(TRIM(CAST(${col} AS VARCHAR)), '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$') THEN CONCAT(SUBSTR(TRIM(CAST(${col} AS VARCHAR)), 1, 1), '***@', split_part(TRIM(CAST(${col} AS VARCHAR)), '@', 2)) ELSE CONCAT(REPEAT('*', GREATEST(0, LENGTH(CAST(${col} AS VARCHAR)) - ${step.preserveLast})), RIGHT(CAST(${col} AS VARCHAR), ${step.preserveLast})) END`;
			return `${nameComment}\nUPDATE working_table\nSET ${col} = ${maskExpr}\nWHERE ${col} IS NOT NULL AND TRIM(CAST(${col} AS VARCHAR)) <> '';`;
		}
	}
}
