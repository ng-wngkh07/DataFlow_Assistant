import { canonicalDigestHex, canonicalJsonStringify } from "./canonical.ts";
import {
	type FilterPredicate,
	type FormulaExprAst,
	lookupJoinDerivedColId,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
} from "./plan.ts";
import type { ColumnDescriptor } from "./worker-protocol.ts";

export interface DuckDbSqlCompileOptions {
	inputPath?: string;
	outputPath?: string;
	inputFormat?: "csv" | "parquet" | "json";
	outputFormat?: "parquet" | "csv";
	planDigest?: string;
	policyDigest?: string;
}

function qIdent(id: string): string {
	return `"${id.replace(/"/g, '""')}"`;
}

function qLit(val: string): string {
	return `'${val.replace(/'/g, "''")}'`;
}

function compileFormulaSql(ast: FormulaExprAst): string {
	switch (ast.kind) {
		case "literal":
			return `CAST(${Number(ast.value)} AS DOUBLE)`;
		case "column":
			return `TRY_CAST(${qIdent(ast.columnId)} AS DOUBLE)`;
		case "unary":
			return `(${ast.op}${compileFormulaSql(ast.operand)})`;
		case "binary": {
			const l = compileFormulaSql(ast.left);
			const r = compileFormulaSql(ast.right);
			if (ast.op === "/") {
				return `(CASE WHEN (${r}) <> 0 THEN (${l}) / (${r}) ELSE NULL END)`;
			}
			return `(${l} ${ast.op} ${r})`;
		}
		case "sum":
			return `(${ast.args.map(compileFormulaSql).join(" + ")})`;
	}
}

function compileMissingSql(columnId: string, policy: PolicySnapshot): string {
	const cid = qIdent(columnId);
	const tokens = policy.missingTokensByColumn[columnId] ?? [];
	const trimmed = `TRIM(CAST(${cid} AS VARCHAR))`;
	const tokenMatch =
		tokens.length > 0
			? ` OR LOWER(${trimmed}) IN (${tokens.map((t) => qLit(t.toLowerCase())).join(", ")})`
			: "";
	return `(${cid} IS NULL OR ${trimmed} = ''${tokenMatch})`;
}

function compilePredicateSql(
	pred: FilterPredicate,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
): string {
	switch (pred.kind) {
		case "null_check": {
			const miss = compileMissingSql(pred.columnId, policy);
			return pred.op === "is_null" ? miss : `(NOT ${miss})`;
		}
		case "compare": {
			const cid = qIdent(pred.columnId);
			const type = columns.find(
				(c) => c.columnId === pred.columnId,
			)?.inferredType;
			const op = {
				eq: "=",
				neq: "<>",
				lt: "<",
				lte: "<=",
				gt: ">",
				gte: ">=",
			}[pred.op];
			const miss = compileMissingSql(pred.columnId, policy);
			const val = pred.value;
			if (
				(val.tag === "integer" || val.tag === "decimal") &&
				(type === "integer" || type === "decimal")
			) {
				return `(CASE WHEN NOT ${miss} AND isfinite(TRY_CAST(${cid} AS DOUBLE)) THEN TRY_CAST(${cid} AS DOUBLE) ${op} ${Number(val.value)} END)`;
			}
			if (val.tag === "text") {
				return `(CASE WHEN NOT ${miss} THEN CAST(${cid} AS VARCHAR) ${op} ${qLit(val.value)} END)`;
			}
			if (val.tag === "date") {
				return `(CASE WHEN NOT ${miss} AND TRY_CAST(${cid} AS DATE) IS NOT NULL THEN CAST(${cid} AS VARCHAR) ${op} ${qLit(val.value)} END)`;
			}
			if (val.tag === "boolean") {
				return `(CASE WHEN NOT ${miss} THEN TRY_CAST(${cid} AS BOOLEAN) ${op} ${val.value ? "TRUE" : "FALSE"} END)`;
			}
			return "NULL";
		}
		case "in":
			return `(${pred.values.map((v) => compilePredicateSql({ kind: "compare", columnId: pred.columnId, op: "eq", value: v }, columns, policy)).join(" OR ") || "FALSE"})`;
		case "not":
			return `(NOT ${compilePredicateSql(pred.child, columns, policy)})`;
		case "and":
			return `(${pred.children.map((c) => compilePredicateSql(c, columns, policy)).join(" AND ")})`;
		case "or":
			return `(${pred.children.map((c) => compilePredicateSql(c, columns, policy)).join(" OR ")})`;
	}
}

function renderStepCte(
	step: PlanStep,
	prevCte: string,
	cteName: string,
	columns: ColumnDescriptor[],
	policy: PolicySnapshot,
	extraStatements: string[],
): string {
	const selectAll = columns.map((c) => qIdent(c.columnId));

	switch (step.op) {
		case "rename_column": {
			const target = columns.find((c) => c.columnId === step.columnId);
			if (target) target.displayLabel = step.newLabel;
			return `${cteName} AS (\n  -- rename ${step.columnId} -> ${step.newLabel}\n  SELECT * FROM ${prevCte}\n)`;
		}
		case "deduplicate": {
			const keyCols =
				step.mode === "whole_row"
					? columns.map((c) => c.columnId)
					: (step.columnIds ?? []);
			const keyExprs = keyCols.map((cid) =>
				step.fuzzy
					? `TRIM(REGEXP_REPLACE(LOWER(COALESCE(CAST(${qIdent(cid)} AS VARCHAR), '')), '[^a-z0-9]+', ' ', 'g'))`
					: `COALESCE(CAST(${qIdent(cid)} AS VARCHAR), '__KN_NULL__')`,
			);
			const incompleteCond =
				step.mode === "key" && keyCols.length > 0
					? keyCols.map((cid) => compileMissingSql(cid, policy)).join(" OR ")
					: "FALSE";
			const completenessExpr = columns
				.map(
					(c) =>
						`CASE WHEN ${compileMissingSql(c.columnId, policy)} THEN 0 ELSE 1 END`,
				)
				.join(" + ");
			const orderExpr =
				step.keep === "most_complete"
					? `(${completenessExpr}) DESC, _rid ASC`
					: "_rid ASC";
			return `${cteName} AS (\n  SELECT * EXCLUDE (_kn_rn) FROM (\n    SELECT *, CASE WHEN (${incompleteCond}) THEN 1 ELSE ROW_NUMBER() OVER (PARTITION BY ${keyExprs.join(", ")} ORDER BY ${orderExpr}) END AS _kn_rn\n    FROM ${prevCte}\n  ) WHERE _kn_rn = 1\n)`;
		}
		case "fill_missing": {
			const miss = compileMissingSql(step.columnId, policy);
			let fillExpr = "NULL";
			if (step.source.kind === "literal" && step.source.value.tag !== "null") {
				fillExpr = qLit(String(step.source.value.value));
			} else if (step.source.kind === "statistic") {
				const fn = step.source.stat === "median" ? "MEDIAN" : "AVG";
				fillExpr = `(SELECT ROUND(${fn}(TRY_CAST(${qIdent(step.columnId)} AS DOUBLE)), ${step.source.scale})::VARCHAR FROM ${prevCte} WHERE NOT ${miss})`;
			}
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `CASE WHEN ${miss} THEN ${fillExpr} ELSE ${qIdent(c.columnId)} END AS ${qIdent(c.columnId)}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
		case "trim_and_case": {
			let expr = `CAST(${qIdent(step.columnId)} AS VARCHAR)`;
			if (step.nfc) expr = `NFC_NORMALIZE(${expr})`;
			if (step.trim) expr = `TRIM(${expr})`;
			if (step.collapseSpaces)
				expr = `REGEXP_REPLACE(${expr}, '\\s+', ' ', 'g')`;
			if (step.casing === "lower") expr = `LOWER(${expr})`;
			else if (step.casing === "upper") expr = `UPPER(${expr})`;
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `CASE WHEN ${qIdent(c.columnId)} IS NULL THEN NULL ELSE ${expr} END AS ${qIdent(c.columnId)}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
		case "normalize_date": {
			const cid = qIdent(step.columnId);
			const fmtMap: Record<typeof step.inputFormat, string> = {
				ISO: "%Y-%m-%d",
				DMY: "%d/%m/%Y",
				MDY: "%m/%d/%Y",
				EXCEL_1900: "%Y-%m-%d",
				EXCEL_1904: "%Y-%m-%d",
			};
			const parsed =
				step.inputFormat === "EXCEL_1900"
					? `STRFTIME(DATE '1899-12-30' + CAST(TRY_CAST(${cid} AS INTEGER) AS INTEGER), '%Y-%m-%d')`
					: step.inputFormat === "EXCEL_1904"
						? `STRFTIME(DATE '1904-01-01' + CAST(TRY_CAST(${cid} AS INTEGER) AS INTEGER), '%Y-%m-%d')`
						: `COALESCE(STRFTIME(TRY_STRPTIME(TRIM(${cid}), ${qLit(fmtMap[step.inputFormat])}), '%Y-%m-%d'), ${cid})`;
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `${parsed} AS ${qIdent(c.columnId)}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
		case "parse_currency": {
			const cid = qIdent(step.columnId);
			const clean =
				step.locale === "vi-VN"
					? `REPLACE(REPLACE(REGEXP_REPLACE(TRIM(${cid}), '(VND|USD|EUR|INR|đ|₫|\\$|€|₹|\\s)', '', 'gi'), '.', ''), ',', '.')`
					: `REPLACE(REGEXP_REPLACE(TRIM(${cid}), '(VND|USD|EUR|INR|đ|₫|\\$|€|₹|,|\\s)', '', 'gi'), '', '')`;
			const expr = `COALESCE(ROUND(TRY_CAST(${clean} AS DOUBLE), ${step.scale})::VARCHAR, ${cid})`;
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `${expr} AS ${qIdent(c.columnId)}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
		case "filter_rows": {
			const predSql = compilePredicateSql(step.predicate, columns, policy);
			return `${cteName} AS (\n  SELECT _rid, ${selectAll.join(", ")} FROM ${prevCte}\n  WHERE COALESCE((${predSql}), ${step.unknownPolicy === "keep" ? "TRUE" : "FALSE"})\n)`;
		}
		case "derive_formula_check": {
			const exprSql = compileFormulaSql(step.expression);
			if (step.mode === "create") {
				columns.push({
					columnId: step.targetColumnId,
					ordinal: columns.length,
					sourceLabel: step.targetLabel ?? step.targetColumnId,
					displayLabel: step.targetLabel ?? step.targetColumnId,
					inferredType: "decimal",
					inferredRole: "metric",
					hasLeadingZeroEvidence: false,
					derivedFromStepId: step.id,
				});
				return `${cteName} AS (\n  SELECT *, COALESCE(ROUND(${exprSql}, ${step.scale})::VARCHAR, '#CALC!') AS ${qIdent(step.targetColumnId)}\n  FROM ${prevCte}\n)`;
			}
			return `${cteName} AS (\n  -- formula check on ${step.targetColumnId} (tolerance=${step.tolerance})\n  SELECT * FROM ${prevCte}\n)`;
		}
		case "extract_code_pattern": {
			const cid = qIdent(step.sourceColumnId);
			let expr = "NULL";
			if (step.strategy.kind === "prefix") {
				expr = `SUBSTRING(${cid}, 1, ${step.strategy.length})`;
			} else if (step.strategy.kind === "slice") {
				expr = `SUBSTRING(${cid}, ${step.strategy.start + 1}, ${step.strategy.end - step.strategy.start})`;
			} else if (step.strategy.kind === "split") {
				expr = `LIST_EXTRACT(STRING_SPLIT(${cid}, ${qLit(step.strategy.delimiter)}), ${step.strategy.index + 1})`;
			} else {
				expr = `LIST_AGGREGATION(LIST_TRANSFORM(FROM_JSON(CAST(${cid} AS JSON), '["VARCHAR"]'), x -> json_extract_string(x, ${qLit(`$.${step.strategy.key}`)})), 'string_agg', ${qLit(step.strategy.delimiter)})`;
			}
			columns.push({
				columnId: step.targetColumnId,
				ordinal: columns.length,
				sourceLabel: step.targetLabel ?? step.targetColumnId,
				displayLabel: step.targetLabel ?? step.targetColumnId,
				inferredType: "text",
				inferredRole: "category",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});
			return `${cteName} AS (\n  SELECT *, ${expr} AS ${qIdent(step.targetColumnId)} FROM ${prevCte}\n)`;
		}
		case "split_column": {
			const cid = qIdent(step.sourceColumnId);
			const rawPart = `LIST_EXTRACT(STRING_SPLIT(${cid}, ${qLit(step.delimiter)}), ${step.partIndex + 1})`;
			const expr = step.trimParts ? `TRIM(${rawPart})` : rawPart;
			columns.push({
				columnId: step.targetColumnId,
				ordinal: columns.length,
				sourceLabel: step.targetLabel ?? step.targetColumnId,
				displayLabel: step.targetLabel ?? step.targetColumnId,
				inferredType: "text",
				inferredRole: "category",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});
			return `${cteName} AS (\n  SELECT *, ${expr} AS ${qIdent(step.targetColumnId)} FROM ${prevCte}\n)`;
		}
		case "standardize_categories": {
			const cid = qIdent(step.columnId);
			let expr = cid;
			if (step.mode === "explicit_map" && step.mappings) {
				const cases = Object.entries(step.mappings)
					.map(
						([k, v]) =>
							`WHEN TRIM(CAST(${cid} AS VARCHAR)) = ${qLit(k)} THEN ${qLit(v)}`,
					)
					.join(" ");
				expr = cases ? `CASE ${cases} ELSE ${cid} END` : cid;
			}
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `${expr} AS ${qIdent(c.columnId)}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
		case "winsorize_outliers": {
			const cid = qIdent(step.columnId);
			const num = `TRY_CAST(${cid} AS DOUBLE)`;
			let clamped = num;
			if (step.lowerBound !== undefined) {
				clamped = `GREATEST(${clamped}, ${step.lowerBound})`;
			}
			if (step.upperBound !== undefined) {
				clamped = `LEAST(${clamped}, ${step.upperBound})`;
			}
			const expr = `CASE WHEN isfinite(${num}) THEN ROUND(${clamped}, ${step.scale})::VARCHAR ELSE ${cid} END`;
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `${expr} AS ${qIdent(c.columnId)}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
		case "lookup_join": {
			const lk = `LOWER(TRIM(CAST(l.${qIdent(step.leftKeyColumnId)} AS VARCHAR)))`;
			const rk = `LOWER(TRIM(CAST(r.${qIdent(step.rightKeyColumn)} AS VARCHAR)))`;
			const bringExprs: string[] = [];
			for (const colName of step.bringColumns) {
				const targetId = lookupJoinDerivedColId(step.prefix, colName);
				columns.push({
					columnId: targetId,
					ordinal: columns.length,
					sourceLabel: `${step.prefix}${colName}`,
					displayLabel: `${step.prefix}${colName}`,
					inferredType: "text",
					inferredRole: "text",
					hasLeadingZeroEvidence: false,
					derivedFromStepId: step.id,
				});
				bringExprs.push(`r.${qIdent(colName)} AS ${qIdent(targetId)}`);
			}
			if (step.flagOrphans) {
				const stId = lookupJoinDerivedColId(step.prefix, "join_status");
				columns.push({
					columnId: stId,
					ordinal: columns.length,
					sourceLabel: `${step.prefix}join_status`,
					displayLabel: `${step.prefix}join_status`,
					inferredType: "text",
					inferredRole: "category",
					hasLeadingZeroEvidence: false,
					derivedFromStepId: step.id,
				});
				bringExprs.push(
					`CASE WHEN r.${qIdent(step.rightKeyColumn)} IS NOT NULL THEN 'MATCHED' ELSE 'ORPHAN' END AS ${qIdent(stId)}`,
				);
			}
			return `${cteName} AS (\n  -- Requires reference_table loaded with key ${qIdent(step.rightKeyColumn)}\n  SELECT l.*, ${bringExprs.join(", ")}\n  FROM ${prevCte} l\n  LEFT JOIN reference_table r ON ${lk} = ${rk}\n)`;
		}
		case "aggregate_group": {
			const grpCols = step.groupColumnIds.map(qIdent).join(", ");
			const aggAlias = `${step.aggregation}${step.measureColumnId ? `_${step.measureColumnId}` : ""}`;
			let aggExpr = "COUNT(*)::BIGINT";
			if (step.measureColumnId) {
				const mc = qIdent(step.measureColumnId);
				if (step.aggregation === "count_valid") {
					aggExpr = `COUNT(TRY_CAST(${mc} AS DOUBLE))::BIGINT`;
				} else if (step.aggregation !== "count_rows") {
					const fn =
						step.aggregation === "mean"
							? "AVG"
							: step.aggregation.toUpperCase();
					aggExpr = `${fn}(TRY_CAST(${mc} AS DOUBLE))`;
				}
			}
			const whereMissing = step.includeMissingGroup
				? ""
				: ` WHERE ${step.groupColumnIds.map((c) => `NOT ${compileMissingSql(c, policy)}`).join(" AND ")}`;
			extraStatements.push(
				`-- Analytical View (${step.id})\nCREATE OR REPLACE TABLE ${qIdent(`agg_${step.id}`)} AS\nSELECT ${grpCols}, ${aggExpr} AS ${qIdent(aggAlias)}\nFROM verified_output${whereMissing}\nGROUP BY ${grpCols}\nORDER BY ${grpCols};`,
			);
			return `${cteName} AS (\n  -- aggregate_group (${step.id}) emitted as analytical view\n  SELECT * FROM ${prevCte}\n)`;
		}
		case "mask_pii": {
			const cid = qIdent(step.columnId);
			const miss = compileMissingSql(step.columnId, policy);
			const maskExpr =
				step.strategy === "redact"
					? "'[REDACTED]'"
					: step.strategy === "hash_sha256"
						? `CONCAT('pii_', SUBSTR(SHA256(CONCAT(${qLit(step.salt)}, ':', CAST(${cid} AS VARCHAR))), 1, 16))`
						: `CASE WHEN REGEXP_MATCHES(TRIM(CAST(${cid} AS VARCHAR)), '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$') THEN CONCAT(SUBSTR(TRIM(CAST(${cid} AS VARCHAR)), 1, 1), '***@', SPLIT_PART(TRIM(CAST(${cid} AS VARCHAR)), '@', 2)) WHEN LENGTH(CAST(${cid} AS VARCHAR)) <= ${step.preserveLast} OR ${step.preserveLast} <= 0 THEN REPEAT('*', LENGTH(CAST(${cid} AS VARCHAR))) ELSE CONCAT(REPEAT('*', LENGTH(CAST(${cid} AS VARCHAR)) - ${step.preserveLast}), RIGHT(CAST(${cid} AS VARCHAR), ${step.preserveLast})) END`;
			const colsSql = columns
				.map((c) =>
					c.columnId === step.columnId
						? `CASE WHEN ${miss} THEN ${cid} ELSE ${maskExpr} END AS ${cid}`
						: qIdent(c.columnId),
				)
				.join(", ");
			return `${cteName} AS (\n  SELECT _rid, ${colsSql} FROM ${prevCte}\n)`;
		}
	}
}

/**
 * Compiles a validated KNdataflow Plan + PolicySnapshot into standalone deterministic DuckDB SQL.
 */
export function compilePlanToDuckDbSql(
	plan: Plan,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
	options: DuckDbSqlCompileOptions = {},
): string {
	const activeSteps = plan.steps.filter((s) => s.enabled !== false);
	const workingCols = columns.map((c) => ({ ...c }));
	const planDigest =
		options.planDigest ??
		canonicalDigestHex(
			canonicalJsonStringify({ schemaVersion: 1, steps: activeSteps }),
		);
	const policyDigest =
		options.policyDigest ?? canonicalDigestHex(canonicalJsonStringify(policy));

	const inputPath = options.inputPath ?? "input.csv";
	const inputFmt = options.inputFormat ?? "csv";
	const outputPath = options.outputPath ?? "cleaned_verified.parquet";
	const outputFmt = options.outputFormat ?? "parquet";

	const readFn =
		inputFmt === "parquet"
			? `read_parquet(${qLit(inputPath)})`
			: inputFmt === "json"
				? `read_json_auto(${qLit(inputPath)})`
				: `read_csv_auto(${qLit(inputPath)}, all_varchar=true)`;

	const ctes: string[] = [
		`raw_input AS (\n  SELECT row_number() OVER ()::BIGINT AS _rid, * FROM ${readFn}\n)`,
	];
	const extraStatements: string[] = [];
	let prevCte = "raw_input";

	activeSteps.forEach((step, idx) => {
		const cteName = `step_${idx + 1}_${step.op}`;
		ctes.push(
			renderStepCte(
				step,
				prevCte,
				cteName,
				workingCols,
				policy,
				extraStatements,
			),
		);
		prevCte = cteName;
	});

	const finalProjection = workingCols
		.map((c) => `${qIdent(c.columnId)} AS ${qIdent(c.displayLabel)}`)
		.join(", ");

	const header = [
		"-- =============================================================================",
		"-- KNdataflow Deterministic Pipeline SQL (DuckDB Dialect)",
		`-- Plan Digest   : ${planDigest}`,
		`-- Policy Digest : ${policyDigest}`,
		`-- Active Steps  : ${activeSteps.length}`,
		"-- =============================================================================",
	].join("\n");

	const mainPipeline = `CREATE OR REPLACE TABLE verified_output AS\nWITH\n${ctes.join(",\n")}\nSELECT ${finalProjection} FROM ${prevCte} ORDER BY _rid;`;

	const copyStmt =
		outputFmt === "csv"
			? `COPY verified_output TO ${qLit(outputPath)} (HEADER, DELIMITER ',');`
			: `COPY verified_output TO ${qLit(outputPath)} (FORMAT PARQUET);`;

	return [header, "", mainPipeline, "", ...extraStatements, copyStmt, ""].join(
		"\n",
	);
}
