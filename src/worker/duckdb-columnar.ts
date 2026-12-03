import * as duckdb from "@duckdb/duckdb-wasm";
import { binaryInputFault } from "../adapters/binary-input.ts";
import { inferColumnRoleAndType, inferTableContext } from "../adapters/csv.ts";
import {
	parseCurrencyText,
	parseDateWithFormat,
	roundDecimal,
} from "../compiler/transforms.ts";
import { createBoundScan } from "../domain/bound-rules.ts";
import {
	compareConfirmedFormula,
	evaluateRoundedDecimal,
} from "../domain/decimal-formula.ts";
import {
	BUDGET_LIMITS,
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	type ColumnProfileStats,
	canonicalCellToNumber,
	canonicalDigestHex,
	canonicalJsonStringify,
	createFault,
	type DiagnosticRecord,
	extractDictArrayGenres,
	type Fault,
	type FormulaExprAst,
	type OutlierSummary,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type ProfileReport,
	type SnapshotDescriptor,
	type StepEffectSummary,
} from "../domain/index.ts";
import {
	dimensionWarning,
	normalizationCollisionWarning,
	profileDecision,
	textRuleWarning,
} from "../domain/normalization-warning.ts";
import { classifyDateString } from "../profiler/profile.ts";
import {
	type ColumnarReadback,
	decodeColumnarCell,
	type PhysicalRow,
	verifyColumnarReadback,
} from "../verifier/columnar.ts";
import {
	quoteCsvField,
	rejectedCsvColumns,
	startsWithFormulaTrigger,
} from "../views/export-csv.ts";
import { collectColumnRules, columnRules } from "./columnar-diagnostics.ts";
import { oversizedQuotedCsv } from "./csv-size-preflight.ts";
import { indexCsvSourceLines } from "./csv-source-lines.ts";
import {
	createLocalDuckDbRuntime,
	type DuckDbRuntime,
} from "./duckdb-runtime.ts";

type ReadbackMetadata = Pick<
	ColumnarReadback,
	"columns" | "rowCount" | "stepEffects" | "aggregateViews"
>;
type VerifiedInput = { columns: ColumnDescriptor[]; rowCount: number };
type StepReadback = (
	prefix: Plan,
	metadata: ReadbackMetadata,
	input?: VerifiedInput,
) => Promise<void>;

// These operations preserve every RID and every canonical tag after physical decoding.
function canReuseVerifiedInput(
	step: PlanStep,
	columns: ColumnDescriptor[],
): boolean {
	if (step.op === "rename_column") return true;
	if (step.op !== "trim_and_case" && step.op !== "fill_missing") return false;
	if (
		columns.find((col) => col.columnId === step.columnId)?.inferredType !==
		"text"
	)
		return false;
	return (
		step.op === "trim_and_case" ||
		(step.source.kind === "literal" &&
			step.source.value.tag === "text" &&
			step.source.value.value.trim().length > 0)
	);
}

// RE2's ASCII whitespace class differs from ECMAScript trim and /\s/.
const jsSpace = String.raw`[\x09-\x0D\x20\x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]`;
function trimSql(expr: string) {
	return `regexp_replace(${expr}, '^${jsSpace}+|${jsSpace}+$', '', 'g')`;
}

function quoteIdent(id: string): string {
	return `"${id.replace(/"/g, '""')}"`;
}

function quoteLiteral(val: string): string {
	return `'${val.replace(/'/g, "''")}'`;
}

// All queries supplied here select original _rid values, including rows removed by a step.
async function sourceRows(rt: DuckDbRuntime, selectRids: string) {
	const rows = await rt.conn.query(
		`SELECT _rid FROM (${selectRids}) evidence ORDER BY _rid LIMIT 500`,
	);
	const affectedRids = Array.from(rows, (row) => Number(row._rid));
	return { rid: affectedRids[0], affectedRids };
}

function collectRowWarning(
	warnings: DiagnosticRecord[],
	warning: DiagnosticRecord,
	rid: number,
) {
	const existing = warnings.find(
		(w) => w.family === warning.family && w.reason === warning.reason,
	);
	if (existing) {
		existing.count++;
		if (existing.affectedRids && existing.affectedRids.length < 500)
			existing.affectedRids.push(rid);
	} else {
		warnings.push({
			...warning,
			scope: `column:${warning.columnId}`,
			affectedRids: [rid],
		});
	}
}

/**
 * Vectorized DuckDB-WASM Columnar Streaming Engine for large CSV files (up to 200 MiB / 2M rows).
 * Uses zero-copy BROWSER_FILEREADER handles so 200 MiB files never bloat V8 JS heap.
 */
export class DuckDbColumnarSession {
	private runtime: DuckDbRuntime | null = null;
	private descriptor: SnapshotDescriptor | null = null;
	private sourceLines: Awaited<ReturnType<typeof indexCsvSourceLines>> | null =
		null;
	private registeredFileName: string | null = null;
	private importDiagnostics: DiagnosticRecord[] = [];

	async ensureRuntime(): Promise<DuckDbRuntime> {
		if (!this.runtime) {
			this.runtime = await createLocalDuckDbRuntime();
		}
		return this.runtime;
	}

	getDescriptor(): SnapshotDescriptor | null {
		return this.descriptor;
	}

	async reset(): Promise<void> {
		if (this.runtime) {
			try {
				await this.runtime.conn.query("DROP TABLE IF EXISTS working_table;");
				await this.runtime.conn.query("DROP TABLE IF EXISTS verified_table;");
				await this.runtime.conn.query("DROP TABLE IF EXISTS raw_table;");
				if (this.registeredFileName) {
					await this.runtime.db.dropFile(this.registeredFileName);
				}
			} catch {
				// Ignore cleanup errors on reset
			}
		}
		this.descriptor = null;
		this.sourceLines = null;
		this.importDiagnostics = [];
		this.registeredFileName = null;
	}

	async importCsvFile(
		file: File,
		options: {
			delimiter?: "," | ";" | "\t";
			hasHeader?: boolean;
			headerRowIndex?: number;
		} = {},
		workspace: { generation: number; epoch: number },
	): Promise<
		| {
				kind: "ok";
				descriptor: SnapshotDescriptor;
				importDiagnostics: DiagnosticRecord[];
		  }
		| { kind: "error"; fault: Fault }
	> {
		if (file.size === 0) {
			return {
				kind: "error",
				fault: createFault({
					code: "EMPTY_TABLE",
					family: "IMP03",
					reason: "empty_file_zero_bytes",
					phase: "IMPORT",
				}),
			};
		}
		if (file.size > BUDGET_LIMITS.maxCsvBytes) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "csv_file_exceeds_byte_budget",
					phase: "IMPORT",
					safeArgs: {
						bytes: file.size,
						limit: BUDGET_LIMITS.maxCsvBytes,
						actualMiB: Number((file.size / (1024 * 1024)).toFixed(2)),
						limitMiB: Math.round(BUDGET_LIMITS.maxCsvBytes / (1024 * 1024)),
					},
				}),
			};
		}

		const binaryFault = binaryInputFault(
			new Uint8Array(await file.slice(0, 8).arrayBuffer()),
		);
		if (binaryFault) return { kind: "error", fault: binaryFault };

		const oversize = await oversizedQuotedCsv(
			file,
			options.delimiter,
			options.hasHeader,
		);
		if (oversize) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "row_or_cell_limit_exceeded",
					phase: "IMPORT",
					safeArgs: {
						...oversize,
						limitRows: BUDGET_LIMITS.maxRows,
						limitCells: BUDGET_LIMITS.maxLogicalCells,
					},
				}),
			};
		}
		await this.reset();
		let rt: DuckDbRuntime;
		try {
			rt = await this.ensureRuntime();
		} catch {
			return {
				kind: "error",
				fault: createFault({
					code: "BROWSER_UNSUPPORTED",
					reason: "duckdb_wasm_bootstrap_failed",
					phase: "IMPORT",
				}),
			};
		}

		const vfile = `input_${workspace.generation}_${workspace.epoch}.csv`;
		this.registeredFileName = vfile;

		try {
			await rt.db.registerFileHandle(
				vfile,
				file,
				duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
				true,
			);
			const delimClause = options.delimiter
				? `, delim=${quoteLiteral(options.delimiter)}`
				: "";
			const offset = options.headerRowIndex ?? 0;
			if (
				!Number.isSafeInteger(offset) ||
				offset < 0 ||
				offset > BUDGET_LIMITS.maxRows
			)
				throw new Error("invalid_header_offset");
			const skipClause = offset ? `, skip=${offset}` : "";
			const headerClause =
				options.hasHeader === false ? ", header=false" : ", header=true";

			await rt.conn.query(`
        CREATE OR REPLACE TABLE raw_stage AS
        SELECT * FROM read_csv_auto(${quoteLiteral(vfile)}, all_varchar=true, ignore_errors=false${delimClause}${headerClause}${skipClause});
      `);

			const schemaRes = await rt.conn.query("DESCRIBE raw_stage;");
			const rawCols = schemaRes
				.toArray()
				.map((row) => String(row.toJSON().column_name ?? ""));
			if (rawCols.length === 0) {
				return {
					kind: "error",
					fault: createFault({
						code: "EMPTY_TABLE",
						family: "IMP03",
						reason: "header_only_or_no_columns",
						phase: "IMPORT",
					}),
				};
			}
			if (rawCols.length > BUDGET_LIMITS.maxColumns) {
				return {
					kind: "error",
					fault: createFault({
						code: "RESOURCE_LIMIT",
						family: "IMP04",
						reason: "column_limit_exceeded",
						phase: "IMPORT",
						safeArgs: {
							columns: rawCols.length,
							limit: BUDGET_LIMITS.maxColumns,
						},
					}),
				};
			}

			const countRes = await rt.conn.query(
				"SELECT COUNT(*)::BIGINT AS cnt FROM raw_stage;",
			);
			const rowCount = Number(countRes.toArray()[0]?.toJSON().cnt ?? 0);
			if (rowCount === 0) {
				return {
					kind: "error",
					fault: createFault({
						code: "EMPTY_TABLE",
						family: "IMP03",
						reason: "header_only_zero_data_rows",
						phase: "IMPORT",
					}),
				};
			}
			if (
				rowCount > BUDGET_LIMITS.maxRows ||
				rowCount * rawCols.length > BUDGET_LIMITS.maxLogicalCells
			) {
				return {
					kind: "error",
					fault: createFault({
						code: "RESOURCE_LIMIT",
						family: "IMP04",
						reason: "row_or_cell_limit_exceeded",
						phase: "IMPORT",
						safeArgs: {
							rows: rowCount,
							columns: rawCols.length,
							cells: rowCount * rawCols.length,
							limitRows: BUDGET_LIMITS.maxRows,
							limitCells: BUDGET_LIMITS.maxLogicalCells,
						},
					}),
				};
			}

			// Project into canonical internal ASCII column names (c1..cN) with 1-based _rid
			const selectCols = rawCols
				.map((orig, idx) => `${quoteIdent(orig)} AS c${idx + 1}`)
				.join(", ");
			await rt.conn.query(`
        CREATE OR REPLACE TABLE raw_table AS
        SELECT row_number() OVER ()::BIGINT AS _rid, ${selectCols}
        FROM raw_stage;
        DROP TABLE raw_stage;
      `);

			// Sample first 200 rows for type/role & leading-zero evidence inference
			const sampleRes = await rt.conn.query(
				"SELECT * FROM raw_table LIMIT 200;",
			);
			const sampleObjects = sampleRes
				.toArray()
				.map((r) => r.toJSON() as Record<string, unknown>);

			const importDiagnostics: DiagnosticRecord[] = [];
			const labelCounts = new Map<string, number>();
			// DuckDB's physical names are unique/non-empty. Read the actual header
			// record separately to preserve empty and duplicated source labels.
			const header =
				options.hasHeader === false
					? null
					: (
							await rt.conn.query(
								`SELECT * FROM read_csv_auto(${quoteLiteral(vfile)}, all_varchar=true, header=false${delimClause}${skipClause}) LIMIT 1;`,
							)
						).toArray()[0];
			const sourceLabels = header
				? Object.values(header.toJSON()).map((value) =>
						value == null ? "" : String(value),
					)
				: rawCols;

			const columns: ColumnDescriptor[] = sourceLabels.map(
				(sourceLabel, ordinal) => {
					const columnId = `c${ordinal + 1}`;
					const trimmed = sourceLabel.trim();
					const base = trimmed.length > 0 ? trimmed : `Column ${ordinal + 1}`;
					const seen = labelCounts.get(base) ?? 0;
					labelCounts.set(base, seen + 1);
					const displayLabel = seen === 0 ? base : `${base} (${seen + 1})`;

					if (trimmed.length === 0 || seen > 0) {
						importDiagnostics.push({
							id: `imp-sch01-${columnId}`,
							family: "SCH01",
							reason:
								trimmed.length === 0 ? "empty_header" : "duplicate_header",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `column:${columnId}`,
							columnId,
							count: 1,
							messageKey:
								trimmed.length === 0
									? "diag.sch01.empty"
									: "diag.sch01.duplicate",
							safeArgs: { columnId, displayLabel },
							suggestedOp: "rename_column",
						});
					}

					const sampleCells: CanonicalCell[] = sampleObjects.map((obj) => {
						const v = obj[columnId];
						if (v === null || v === undefined) return { tag: "null" };
						const s = String(v);
						if (s.trim().length === 0) return { tag: "blank", lexeme: s };
						return { tag: "text", value: s, lexeme: s };
					});

					const inferred = inferColumnRoleAndType(sourceLabel, sampleCells);
					return {
						columnId,
						ordinal,
						sourceLabel,
						displayLabel,
						inferredType: inferred.inferredType,
						inferredRole: inferred.inferredRole,
						hasLeadingZeroEvidence: inferred.hasLeadingZeroEvidence,
					};
				},
			);

			const settingsDigest = canonicalDigestHex(
				canonicalJsonStringify({
					format: "csv_columnar",
					delimiter: options.delimiter ?? "auto",
				}),
			);
			const revision = canonicalDigestHex(
				`${file.name}:${file.size}:${file.lastModified}:${settingsDigest}`,
			);

			const sniff = await rt.conn.query(
				`SELECT Delimiter, Quote, Escape, Comment, SkipRows FROM sniff_csv(${quoteLiteral(vfile)}${delimClause}${headerClause}${skipClause})`,
			);
			const dialect = sniff.toArray()[0];
			this.sourceLines = await indexCsvSourceLines(
				file,
				{
					Delimiter: dialect.Delimiter,
					Quote: dialect.Quote,
					Escape: dialect.Escape,
					Comment: dialect.Comment,
					SkipRows: Number(dialect.SkipRows),
				},
				options.hasHeader !== false,
				columns.length,
				rowCount,
			);
			this.descriptor = {
				workspaceKey: {
					generation: workspace.generation,
					epoch: workspace.epoch,
					revision,
				},
				format: "csv",
				parserSettingsDigest: settingsDigest,
				fileByteLength: file.size,
				columns,
				rowCount,
				inferredContext: inferTableContext(columns),
			};

			this.importDiagnostics = importDiagnostics;
			return { kind: "ok", descriptor: this.descriptor, importDiagnostics };
		} catch (err) {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP06",
					reason:
						err instanceof Error
							? err.message.slice(0, 120)
							: "duckdb_csv_parse_failed",
					phase: "IMPORT",
				}),
			};
		}
	}

	async profile(policy: PolicySnapshot): Promise<ProfileReport> {
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		return this.profileTable(policy, "raw_table", desc.columns, "raw_full", 0);
	}

	async profileWorkingTable(
		policy: PolicySnapshot,
		columns: readonly ColumnDescriptor[],
		verifiedRowCount: number,
	): Promise<ProfileReport> {
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		const removedRatio =
			desc.rowCount > 0
				? Math.max(0, (desc.rowCount - verifiedRowCount) / desc.rowCount)
				: 0;
		return this.profileTable(
			policy,
			"working_table",
			columns,
			"retained_after",
			removedRatio,
		);
	}

	private async profileTable(
		policy: PolicySnapshot,
		tableName: "raw_table" | "working_table",
		columns: readonly ColumnDescriptor[],
		scope: "raw_full" | "retained_after",
		removedRatio: number,
	): Promise<ProfileReport> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");

		const cntRes = await rt.conn.query(
			`SELECT COUNT(*)::BIGINT AS c FROM ${tableName};`,
		);
		const totalRows = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
		const diagnostics: DiagnosticRecord[] = [...this.importDiagnostics];
		if (policy.boundRules?.length) {
			const scan = createBoundScan(policy, desc.format);
			const ids = [
				...new Set(
					policy.boundRules.flatMap((r) =>
						r.other ? [r.column, r.other] : [r.column],
					),
				),
			].filter((id) => columns.some((c) => c.columnId === id));
			if (ids.length) {
				let last = 0;
				while (true) {
					const batch = await rt.conn.query(
						`SELECT _rid,${ids.map((id) => `CASE WHEN ${this.missingSql(id, policy)} THEN NULL ELSE ${quoteIdent(id)} END AS ${quoteIdent(id)}`).join(",")} FROM ${tableName} WHERE _rid > ${last} ORDER BY _rid LIMIT 4096`,
					);
					if (!batch.numRows) break;
					for (const row of batch) {
						last = Number(row._rid);
						scan.visit(last, (id) =>
							row[id] == null ? undefined : String(row[id]),
						);
					}
				}
				diagnostics.push(...scan.diagnostics());
			}
		}
		const columnProfiles: ColumnProfileStats[] = [];

		let totalNonMissing = 0;
		let totalValidityChecked = 0;
		let totalValidityPassed = 0;

		for (const col of columns) {
			const cid = quoteIdent(col.columnId);
			const target =
				policy.columnTargetTypes[col.columnId] ??
				(col.inferredType === "integer" || col.inferredType === "decimal"
					? col.inferredType
					: undefined);

			const missing = this.missingSql(col.columnId, policy);
			const numeric = target === "integer" || target === "decimal";
			const { rules, date } = columnRules(col, cid, policy);
			const metrics = rules
				.map(
					(rule) =>
						`count(*) FILTER (WHERE NOT ${missing} AND (${rule.predicate})) AS "${rule.family}",
				 min(_rid, 500) FILTER (WHERE NOT ${missing} AND (${rule.predicate})) AS "${rule.family}_rids"`,
				)
				.join(", ");
			const leadingZero = `regexp_matches(COALESCE(${cid}, ''), '^0[0-9]+$')`;
			const finite = `try_cast(${cid} AS DOUBLE)`;
			const outlierMetrics =
				col.inferredType === "integer" || col.inferredType === "decimal"
					? `, count(*) FILTER (WHERE isfinite(${finite})) AS finite_n,
				min(${finite}) FILTER (WHERE isfinite(${finite})) AS lo,
				max(${finite}) FILTER (WHERE isfinite(${finite})) AS hi,
				quantile_cont(${finite}, 0.25) FILTER (WHERE isfinite(${finite})) AS q1,
				quantile_cont(${finite}, 0.75) FILTER (WHERE isfinite(${finite})) AS q3`
					: "";
			const invalidMetric = numeric
				? `COUNT(*) FILTER (WHERE NOT ${missing} AND NOT coalesce(isfinite(try_cast(${cid} AS DOUBLE)), false))`
				: "0";
			const res = await rt.conn.query(`
        SELECT
          COUNT(*) FILTER (WHERE ${missing})::BIGINT AS missing_cnt,
          COUNT(DISTINCT ${cid}) FILTER (WHERE NOT ${missing})::BIGINT AS distinct_cnt,
          COUNT(*) FILTER (WHERE ${leadingZero})::BIGINT AS lz_cnt,
          COUNT(*) FILTER (WHERE ${cid} IS NOT NULL AND ${cid} <> TRIM(${cid}))::BIGINT AS ws_cnt,
          MIN(${cid}) AS min_v,
          MAX(${cid}) AS max_v,
          ${invalidMetric} AS bad_cnt,
          ${metrics} ${outlierMetrics}
        FROM ${tableName};
      `);
			const stats = res.toArray()[0]?.toJSON() ?? {};
			diagnostics.push(
				...collectColumnRules(rules, stats, col.columnId, totalRows),
			);
			const n = Number(stats.finite_n ?? 0);
			if (n > 0) {
				const q1 = Number(stats.q1),
					q3 = Number(stats.q3);
				const iqr = q3 - q1;
				const base = {
					ruleVersion: 1,
					columnId: col.columnId,
					scope: `column:${col.columnId}`,
				};
				if (n < 20 || iqr === 0) {
					diagnostics.push({
						...base,
						id: `col-num10-${col.columnId}`,
						family: "NUM10",
						reason:
							n < 20 ? "sample_too_small_for_tukey" : "iqr_zero_degenerate",
						status: "NOT_APPLICABLE",
						severity: "info",
						messageKey: "diag.num10.insufficient",
						count: n,
						denominator: totalRows,
						safeArgs: { columnId: col.columnId, n },
					});
				} else {
					const lower = q1 - 1.5 * iqr,
						upper = q3 + 1.5 * iqr;
					if (Number(stats.lo) < lower || Number(stats.hi) > upper) {
						const q =
							await rt.conn.query(`SELECT count(*) AS n, min(_rid, 500) AS rids FROM ${tableName}
							WHERE isfinite(${finite}) AND (${finite} < cast('${lower}' AS DOUBLE) OR ${finite} > cast('${upper}' AS DOUBLE))`);
						const v = q.toArray()[0]?.toJSON();
						if (v && Number(v.n) > 0)
							diagnostics.push({
								...base,
								id: `col-num09-${col.columnId}`,
								family: "NUM09",
								reason: "tukey_iqr_outliers_detected",
								status: "NEEDS_DECISION",
								severity: "warning",
								messageKey: "diag.num09.outliers",
								count: Number(v.n),
								affectedRids: Array.from(v.rids, Number),
								rid: Number(v.rids.get(0)),
								denominator: n,
								safeArgs: { columnId: col.columnId, count: Number(v.n), upper },
								suggestedOp: "filter_rows",
							});
					}
				}
			}
			if (date) {
				const result =
					await rt.conn.send(`SELECT _rid, trim(${cid}) AS v FROM ${tableName}
					WHERE regexp_full_match(trim(${cid}), '[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{4}') ORDER BY _rid`);
				const counts = {
					dmy_only: 0,
					mdy_only: 0,
					ambiguous: 0,
					invalid_calendar: 0,
				};
				const rows: Record<keyof typeof counts, number[]> = {
					dmy_only: [],
					mdy_only: [],
					ambiguous: [],
					invalid_calendar: [],
				};
				for await (const batch of result) {
					for (const row of batch) {
						const kind = classifyDateString(String(row.v));
						if (kind === "unsupported" || kind === "iso_valid") continue;
						counts[kind]++;
						if (rows[kind].length < 500) rows[kind].push(Number(row._rid));
					}
				}
				const mixed = counts.dmy_only > 0 && counts.mdy_only > 0;
				const dateRules = [
					{
						family: "DAT04",
						count: mixed ? counts.dmy_only + counts.mdy_only : 0,
						affectedRids: [...rows.dmy_only, ...rows.mdy_only]
							.sort((a, b) => a - b)
							.slice(0, 500),
						reason: "mixed_dmy_and_mdy_conventions",
						status: "NEEDS_DECISION",
						severity: "error",
						messageKey: "diag.dat04.mixed",
					},
					{
						family: "DAT03",
						count: mixed ? 0 : counts.ambiguous,
						affectedRids: rows.ambiguous,
						reason: "ambiguous_dmy_mdy",
						status: "NEEDS_DECISION",
						severity: "warning",
						messageKey: "diag.dat03.ambiguous",
					},
					{
						family: "DAT02",
						count: counts.invalid_calendar,
						affectedRids: rows.invalid_calendar,
						reason: "invalid_calendar_date",
						status: "VIOLATION",
						severity: "error",
						messageKey: "diag.dat02.invalid_calendar",
					},
				] as const;
				for (const rule of dateRules)
					if (rule.count > 0)
						diagnostics.push({
							...rule,
							rid: rule.affectedRids[0],
							id: `col-${rule.family}-${col.columnId}`,
							ruleVersion: 1,
							scope: `column:${col.columnId}`,
							columnId: col.columnId,
							denominator: totalRows,
							safeArgs: { columnId: col.columnId, count: rule.count },
						});
			}
			const missingCount = Number(stats.missing_cnt ?? 0);
			const distinctCount = Number(stats.distinct_cnt ?? 0);
			const leadingZeroCount = Number(stats.lz_cnt ?? 0);
			const wsCount = Number(stats.ws_cnt ?? 0);
			totalNonMissing += totalRows - missingCount;

			let invalidCount = 0;

			if (
				policy.columnTargetTypes[col.columnId] ||
				(numeric && !Object.keys(policy.columnTargetTypes).length)
			) {
				invalidCount = Number(stats.SCH06 ?? stats.bad_cnt ?? 0);
				const nonMissing = totalRows - missingCount;
				totalValidityChecked += nonMissing;
				totalValidityPassed += Math.max(0, nonMissing - invalidCount);
			}

			if (missingCount > 0) {
				const required = policy.requiredColumns.includes(col.columnId);
				diagnostics.push({
					id: `col-sch03-${col.columnId}`,
					family: required ? "SCH05" : "SCH03",
					reason: required
						? "required_column_missing"
						: "missing_or_blank_values",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: required ? "error" : "info",
					scope: `column:${col.columnId}`,
					columnId: col.columnId,
					count: missingCount,
					...(await sourceRows(
						rt,
						`SELECT _rid FROM ${tableName} WHERE ${missing}`,
					)),
					denominator: totalRows,
					messageKey: required ? "diag.sch05.required" : "diag.sch03.missing",
					safeArgs: { columnId: col.columnId, count: missingCount },
					suggestedOp: "handle_missing",
				});
			}
			if (wsCount > 0) {
				diagnostics.push({
					id: `col-txt01-${col.columnId}`,
					family: "TXT01",
					reason: "extra_whitespace",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "warning",
					scope: `column:${col.columnId}`,
					columnId: col.columnId,
					count: wsCount,
					...(await sourceRows(
						rt,
						`SELECT _rid FROM ${tableName} WHERE ${cid} <> TRIM(${cid})`,
					)),
					denominator: totalRows,
					messageKey: "diag.txt01.whitespace",
					safeArgs: { columnId: col.columnId, count: wsCount },
					suggestedOp: "trim_and_case",
				});
			}

			const sampleRes = await rt.conn.query(
				`SELECT DISTINCT ${cid} AS v FROM ${tableName} WHERE ${cid} IS NOT NULL AND TRIM(${cid}) <> '' LIMIT 5;`,
			);
			const sampleValues = sampleRes
				.toArray()
				.map((r) => String(r.toJSON().v ?? "").slice(0, 100));

			if (
				(policy.columnRoles[col.columnId] ?? col.inferredRole) === "id" &&
				leadingZeroCount > 0
			)
				diagnostics.push({
					...profileDecision(
						"TXT05",
						`column:${col.columnId}`,
						"identifier_leading_zero",
						leadingZeroCount,
					),
					...(await sourceRows(
						rt,
						`SELECT _rid FROM ${tableName} WHERE ${leadingZero}`,
					)),
					columnId: col.columnId,
				});
			if (
				!policy.columnRoles[col.columnId] &&
				/^(?:field|value|column|cột)(?:[ _-]*\d+)?$/i.test(col.sourceLabel)
			)
				diagnostics.push({
					...profileDecision(
						"SCH02",
						`column:${col.columnId}`,
						"generic_column_label",
						1,
					),
					columnId: col.columnId,
				});
			columnProfiles.push({
				columnId: col.columnId,
				sourceLabel: col.sourceLabel,
				displayLabel: col.displayLabel,
				inferredType: col.inferredType,
				inferredRole: col.inferredRole,
				totalRows,
				missingCount,
				distinctCount,
				invalidCount,
				leadingZeroCount,
				minValue:
					stats.min_v != null ? String(stats.min_v).slice(0, 100) : null,
				maxValue:
					stats.max_v != null ? String(stats.max_v).slice(0, 100) : null,
				sampleValues,
			});
		}

		// Whole-row distinct count via DuckDB vectorized hash aggregation
		const colList = columns.map((c) => quoteIdent(c.columnId)).join(", ");
		const uniqRes =
			totalRows > 0 && columns.length > 0
				? await rt.conn.query(
						`SELECT COUNT(*)::BIGINT AS dcnt FROM (SELECT DISTINCT ${colList} FROM ${tableName});`,
					)
				: null;
		const distinctRows = uniqRes
			? Number(uniqRes.toArray()[0]?.toJSON().dcnt ?? totalRows)
			: 0;
		if (distinctRows < totalRows) {
			diagnostics.push({
				id: "col-txt07-wholerow",
				...(await sourceRows(
					rt,
					`SELECT _rid FROM ${tableName} QUALIFY row_number() OVER (PARTITION BY ${colList} ORDER BY _rid) > 1`,
				)),
				family: "TXT07",
				reason: "exact_duplicate_rows",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: "table",
				count: totalRows - distinctRows,
				denominator: totalRows,
				messageKey: "diag.txt07.duplicates",
				safeArgs: { count: totalRows - distinctRows },
				suggestedOp: "remove_duplicates",
			});
		}

		const totalCells = totalRows * columns.length;
		const compRatio = totalCells > 0 ? totalNonMissing / totalCells : null;
		const uniqRatio = totalRows > 0 ? distinctRows / totalRows : null;
		const valRatio =
			totalValidityChecked > 0
				? totalValidityPassed / totalValidityChecked
				: null;

		let weightedSum = 0;
		let activeWeight = 0;
		if (compRatio !== null) {
			weightedSum += policy.healthWeights.completeness * compRatio;
			activeWeight += policy.healthWeights.completeness;
		}
		if (uniqRatio !== null) {
			weightedSum += policy.healthWeights.uniqueness * uniqRatio;
			activeWeight += policy.healthWeights.uniqueness;
		}
		if (valRatio !== null) {
			weightedSum += policy.healthWeights.validity * valRatio;
			activeWeight += policy.healthWeights.validity;
		}

		const policyDigest = canonicalDigestHex(canonicalJsonStringify(policy));
		return {
			workspaceKey: desc.workspaceKey,
			policyDigest,
			engineMode: "duckdb_columnar",
			health: {
				policyDigest,
				scope,
				rowCount: totalRows,
				removedRatio,
				score: activeWeight > 0 ? (100 * weightedSum) / activeWeight : null,
				completeness: {
					numerator: totalNonMissing,
					denominator: totalCells,
					ratio: compRatio,
					weight: policy.healthWeights.completeness,
					available: compRatio !== null,
				},
				uniqueness: {
					numerator: distinctRows,
					denominator: totalRows,
					ratio: uniqRatio,
					weight: policy.healthWeights.uniqueness,
					available: uniqRatio !== null,
				},
				validity: {
					numerator: totalValidityPassed,
					denominator: totalValidityChecked,
					ratio: valRatio,
					weight: policy.healthWeights.validity,
					available: valRatio !== null,
				},
				consistency: {
					numerator: 0,
					denominator: 0,
					ratio: null,
					weight: policy.healthWeights.consistency,
					available: false,
				},
			},
			diagnostics,
			columnProfiles,
			formulaAudits: [],
			checkedCount: totalCells,
			uncheckedCount: 0,
			excludedCount: 0,
		};
	}

	async getOutlierSummary(columnId: string): Promise<{
		summary: OutlierSummary;
		sortedFinite: number[];
		unknownCount: number;
	}> {
		const rt = await this.ensureRuntime();
		const cid = quoteIdent(columnId);
		const res = await rt.conn.query(`
      WITH nums AS (
        SELECT TRY_CAST(${cid} AS DOUBLE) AS v FROM raw_table
      )
      SELECT
        COUNT(v)::BIGINT AS n,
        COUNT(*) FILTER (WHERE v IS NULL)::BIGINT AS unk,
        MIN(v) AS min_v,
        MAX(v) AS max_v,
        QUANTILE_CONT(v, 0.25) AS q1,
        QUANTILE_CONT(v, 0.50) AS med,
        QUANTILE_CONT(v, 0.75) AS q3,
        QUANTILE_CONT(v, 0.95) AS p95,
        QUANTILE_CONT(v, 0.99) AS p99
      FROM nums;
    `);
		const row = res.toArray()[0]?.toJSON() ?? {};
		const n = Number(row.n ?? 0);
		const unknownCount = Number(row.unk ?? 0);
		const q1 = row.q1 != null ? Number(row.q1) : null;
		const median = row.med != null ? Number(row.med) : null;
		const q3 = row.q3 != null ? Number(row.q3) : null;
		const iqr = q1 !== null && q3 !== null ? q3 - q1 : null;
		const p95 = row.p95 != null ? Number(row.p95) : null;
		const p99 = row.p99 != null ? Number(row.p99) : null;
		const min = row.min_v != null ? Number(row.min_v) : null;
		const max = row.max_v != null ? Number(row.max_v) : null;
		const p99Available = n >= 20;
		const tukeyAvailable = n >= 20 && iqr !== null && iqr > 0;

		// Sample up to 20,000 sorted values for instant UI slider preview
		const sampleRes = await rt.conn.query(`
      SELECT TRY_CAST(${cid} AS DOUBLE) AS v
      FROM raw_table
      WHERE TRY_CAST(${cid} AS DOUBLE) IS NOT NULL
      ORDER BY v
      LIMIT 20000;
    `);
		const sortedFinite = sampleRes.toArray().map((r) => Number(r.toJSON().v));

		return {
			summary: {
				n,
				unknownCount,
				min,
				max,
				q1,
				median,
				q3,
				iqr,
				p95,
				p99,
				tukeyLower:
					tukeyAvailable && q1 !== null && iqr !== null ? q1 - 1.5 * iqr : null,
				tukeyUpper:
					tukeyAvailable && q3 !== null && iqr !== null ? q3 + 1.5 * iqr : null,
				tukeyAvailable,
				p99Available,
				reasonCode: tukeyAvailable || p99Available ? "OK" : "NUM10",
				distributionShape: "unknown",
			},
			sortedFinite,
			unknownCount,
		};
	}

	private csvLocator(rid: number) {
		const startLine = this.sourceLines?.starts[rid - 1];
		if (!startLine || !this.sourceLines) throw new Error("unknown_source_row");
		return {
			kind: "csv" as const,
			record: this.sourceLines.firstRecord + rid - 1,
			startLine,
		};
	}

	async getPagedRawRows(
		offset: number,
		limit: number,
		filterRids?: number[] | null,
	): Promise<{ total: number; rows: PreviewRowSample[] }> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) return { total: 0, rows: [] };
		const safeLimit = Math.min(200, Math.max(1, limit));
		const safeOffset = Math.max(0, offset);

		let whereClause = "";
		let total = desc.rowCount;
		if (filterRids && filterRids.length > 0) {
			const safeIds = filterRids
				.filter((n) => Number.isInteger(n) && n > 0)
				.slice(0, 500)
				.join(", ");
			if (safeIds.length > 0) {
				whereClause = `WHERE _rid IN (${safeIds})`;
				const cntRes = await rt.conn.query(
					`SELECT COUNT(*)::BIGINT AS c FROM raw_table ${whereClause};`,
				);
				total = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
			}
		}

		const res = await rt.conn.query(
			`SELECT * FROM raw_table ${whereClause} ORDER BY _rid LIMIT ${safeLimit} OFFSET ${safeOffset};`,
		);
		const rows: PreviewRowSample[] = res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			for (const c of desc.columns) {
				const v = obj[c.columnId];
				if (v === null || v === undefined) {
					values[c.columnId] = "";
					tags[c.columnId] = "null";
				} else {
					const s = String(v);
					values[c.columnId] = s;
					tags[c.columnId] =
						c.derivedFromStepId && s === "#CALC!"
							? "error"
							: s.trim().length === 0
								? "blank"
								: c.inferredType;
				}
			}
			return {
				rid,
				locator: this.csvLocator(rid),
				values,
				tags,
				diffs: {},
			};
		});
		return { total, rows };
	}

	async getPagedWorkingRows(
		offset: number,
		limit: number,
		columns: readonly ColumnDescriptor[],
	): Promise<{ total: number; rows: PreviewRowSample[] }> {
		const rt = await this.ensureRuntime();
		const safeLimit = Math.min(200, Math.max(1, limit));
		const safeOffset = Math.max(0, offset);
		const cntRes = await rt.conn.query(
			"SELECT COUNT(*)::BIGINT AS c FROM verified_table;",
		);
		const total = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
		const res = await rt.conn.query(
			`SELECT * FROM verified_table ORDER BY _rid LIMIT ${safeLimit} OFFSET ${safeOffset};`,
		);
		const rows: PreviewRowSample[] = res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			for (const c of columns) {
				const v = obj[c.columnId];
				if (v === null || v === undefined) {
					values[c.columnId] = "";
					tags[c.columnId] = "null";
				} else {
					const s = String(v);
					values[c.columnId] = s;
					tags[c.columnId] =
						c.derivedFromStepId && s === "#CALC!"
							? "error"
							: s.trim().length === 0
								? "blank"
								: c.inferredType;
				}
			}
			return {
				rid,
				locator: this.csvLocator(rid),
				values,
				tags,
				diffs: {},
			};
		});
		return { total, rows };
	}

	async verifyWorkingTable(
		plan: Plan,
		policy: PolicySnapshot,
		metadata: ReadbackMetadata,
		checkCancelled: () => void,
		input?: VerifiedInput,
	): Promise<Fault | null> {
		const desc = this.descriptor;
		if (!desc)
			return createFault({
				code: "UNVERIFIABLE",
				reason: "raw_snapshot_missing",
				phase: "VERIFY",
			});
		const { conn } = await this.ensureRuntime();

		const readRows = async (
			sql: string,
			columns: readonly ColumnDescriptor[],
		): Promise<PhysicalRow[]> => {
			const batch = await conn.query(sql);
			return Array.from(batch, (row) => ({
				rid: Number(row._rid),
				values: columns.map(({ columnId }) =>
					row[columnId] === null ? null : String(row[columnId]),
				),
			}));
		};
		const schema = await conn.query("DESCRIBE working_table;");
		const physicalColumns = schema.toArray();
		if (
			physicalColumns.some(
				(field, index) =>
					field.column_type !== (index === 0 ? "BIGINT" : "VARCHAR"),
			)
		) {
			return createFault({
				code: "VERIFY_FAILED",
				phase: "VERIFY",
				reason: "physical_column_type_mismatch",
			});
		}
		const rowCount = await conn.query(
			"SELECT count(*) AS c FROM working_table;",
		);
		const { columns } = metadata;
		const source = input ? { ...desc, ...input } : desc;
		const inputTable = input ? "verified_step_input" : "raw_table";
		const fault = await verifyColumnarReadback(
			source,
			plan,
			policy,
			{
				columnNames: physicalColumns.map((field) => String(field.column_name)),
				columns,
				rowCount: Number(rowCount.toArray()[0]?.c ?? 0),
				stepEffects: metadata.stepEffects,
				aggregateViews: metadata.aggregateViews,
				readRaw: (afterRid, limit) =>
					readRows(
						`SELECT * FROM ${inputTable} WHERE _rid > ${afterRid} ORDER BY _rid LIMIT ${limit};`,
						source.columns,
					),
				readStage: (afterRid, throughRid) =>
					readRows(
						`SELECT * FROM working_table WHERE _rid > ${afterRid} AND _rid <= ${throughRid} ORDER BY _rid LIMIT ${throughRid - afterRid + 1};`,
						columns,
					),
			},
			checkCancelled,
		);
		if (fault) return fault;
		if (metadata.rowCount !== Number(rowCount.toArray()[0]?.c ?? 0)) {
			return createFault({
				code: "VERIFY_FAILED",
				reason: "reported_row_count_mismatch",
				phase: "VERIFY",
			});
		}
		return null;
	}

	async discardWorkingTable(): Promise<void> {
		const { conn } = await this.ensureRuntime();
		await conn.query(
			"DROP TABLE IF EXISTS working_table; DROP TABLE IF EXISTS working_next; DROP TABLE IF EXISTS verified_step_input;",
		);
	}

	async publishVerifiedTable(): Promise<void> {
		const rt = await this.ensureRuntime();
		await rt.conn.query(
			"CREATE OR REPLACE TABLE verified_table AS SELECT * FROM working_table;",
		);
	}

	/**
	 * Compiles all 9 allowlist operations + rename_column directly into DuckDB-WASM SQL on working_table.
	 */
	async executePlanSql(
		plan: Plan,
		policy: PolicySnapshot,
		draftSeq: number,
		checkCancelled: () => void = () => {},
		verifyStep?: StepReadback,
	): Promise<{
		report: PreviewReport;
		verifiedRowCount: number;
		stepEffects: StepEffectSummary[];
		aggregateViews: Record<
			string,
			{
				stepId: string;
				columns: string[];
				rows: Record<string, string | number | null>[];
				unit?: string;
			}
		>;
	}> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");

		await rt.conn.query(
			"CREATE OR REPLACE TABLE working_table AS SELECT * FROM raw_table;",
		);

		const activeSteps = plan.steps.filter((s) => s.enabled !== false);
		const checkpointPlan =
			activeSteps.length > 1 &&
			activeSteps
				.slice(0, -1)
				.every((step) => canReuseVerifiedInput(step, desc.columns));
		const prefixes = checkpointPlan
			? activeSteps.length
			: Math.max(1, (activeSteps.length * (activeSteps.length + 1)) / 2);
		const maxColumns =
			desc.columns.length +
			activeSteps.filter(
				(step) =>
					step.op === "extract_code_pattern" ||
					(step.op === "derive_formula_check" && step.mode === "create"),
			).length;
		if (verifyStep && desc.rowCount * maxColumns * prefixes > 80_000_000) {
			throw createFault({
				code: "UNVERIFIABLE",
				phase: "VERIFY",
				reason: "verifier_budget_exhausted",
			});
		}

		const stepEffects: StepEffectSummary[] = [];
		const columns = desc.columns.map((c) => ({ ...c }));
		const aggregateViews: Record<
			string,
			{
				stepId: string;
				columns: string[];
				rows: Record<string, string | number | null>[];
				unit?: string;
			}
		> = {};

		const ensureDerivedCol = async (
			colId: string,
			label: string,
			inferredType: ColumnDescriptor["inferredType"],
		) => {
			if (!columns.some((c) => c.columnId === colId)) {
				await rt.conn.query(
					`ALTER TABLE working_table ADD COLUMN ${quoteIdent(colId)} VARCHAR;`,
				);
				columns.push({
					columnId: colId,
					ordinal: columns.length,
					sourceLabel: label,
					displayLabel: label,
					inferredType,
					inferredRole: "text",
					hasLeadingZeroEvidence: false,
				});
			}
		};

		for (const step of activeSteps) {
			checkCancelled();
			const beforeCntRes = await rt.conn.query(
				"SELECT COUNT(*)::BIGINT AS c FROM working_table;",
			);
			const inputRowCount = Number(beforeCntRes.toArray()[0]?.toJSON().c ?? 0);
			let input: VerifiedInput | undefined;
			if (verifyStep && checkpointPlan && stepEffects.length) {
				input = {
					columns: columns.map((col) => ({ ...col })),
					rowCount: inputRowCount,
				};
				await rt.conn.query(
					"CREATE OR REPLACE TEMP TABLE verified_step_input AS SELECT * FROM working_table;",
				);
			}
			const warnings: DiagnosticRecord[] = [];
			let writtenColumns: string[] = [];
			let modifiedCellCount = 0;
			let flaggedCellCount = 0;
			let unknownCount = 0;

			if (step.op === "trim_and_case") {
				const cid = quoteIdent(step.columnId);
				let expr = step.nfc ? `nfc_normalize(${cid})` : cid;
				if (step.trim) expr = trimSql(expr);
				if (step.collapseSpaces)
					expr = `regexp_replace(${expr}, '${jsSpace}+', ' ', 'g')`;
				const beforeCase = expr;
				if (step.casing === "lower") expr = `LOWER(${expr})`;
				else if (step.casing === "upper") expr = `UPPER(${expr})`;
				else if (step.casing === "title") {
					expr = `array_to_string(list_transform(regexp_extract_all(${expr}, '\\s+|\\S+'), word -> upper(substr(word, 1, 1)) || lower(substr(word, 2))), '')`;
				}
				if (step.nfc) expr = `nfc_normalize(${expr})`;
				const changed = `NOT regexp_full_match(${cid}, '${jsSpace}*') AND ${cid} <> (${expr})`;
				const diffRes = await rt.conn.query(
					`SELECT COUNT(*) FILTER (WHERE changed) AS modified,
						COUNT(*) FILTER (WHERE case_changed) AS recased, COUNT(DISTINCT original) - COUNT(DISTINCT normalized) AS merged
					 FROM (SELECT ${cid} AS original, ${changed} AS changed, (${beforeCase}) <> (${expr}) AS case_changed,
						CASE WHEN ${changed} THEN ${expr} ELSE ${cid} END AS normalized FROM working_table);`,
				);
				const counts = diffRes.toArray()[0].toJSON();
				modifiedCellCount = Number(counts.modified);
				if (step.casing && step.casing !== "none" && Number(counts.recased) > 0)
					warnings.push({
						...textRuleWarning(
							"TXT03",
							step.id,
							Number(counts.recased),
							inputRowCount,
						),
						...(await sourceRows(
							rt,
							`SELECT _rid FROM working_table WHERE (${beforeCase}) <> (${expr})`,
						)),
					});
				const mergedGroups = Number(counts.merged);
				if (mergedGroups > 0) {
					warnings.push({
						...normalizationCollisionWarning(
							step.id,
							step.columnId,
							mergedGroups,
						),
						...(await sourceRows(
							rt,
							`WITH normalized AS (SELECT _rid, ${cid} AS original, CASE WHEN ${changed} THEN ${expr} ELSE ${cid} END AS result FROM working_table)
						    SELECT _rid FROM normalized WHERE result IN (SELECT result FROM normalized GROUP BY result HAVING count(DISTINCT original) > 1)`,
						)),
					});
				}
				if (modifiedCellCount > 0) {
					await rt.conn.query(
						`UPDATE working_table SET ${cid} = ${expr} WHERE ${changed};`,
					);
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "normalize_date" || step.op === "parse_currency") {
				const column = columns.find((c) => c.columnId === step.columnId);
				if (!column) throw new Error("unknown_transform_column");
				const cid = quoteIdent(step.columnId);
				const invalid = new Map<
					DiagnosticRecord["family"],
					{ count: number; rid: number; affectedRids: number[] }
				>();
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, ${cid} AS raw FROM working_table WHERE _rid > ${cursor} AND NOT ${this.missingSql(step.columnId, policy)} ORDER BY _rid LIMIT 4096`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [],
						values: string[] = [];
					for (const row of batch) {
						cursor = Number(row._rid);
						const raw = String(row.raw),
							cell = decodeColumnarCell(raw, column);
						let value: string | undefined,
							family: DiagnosticRecord["family"] | undefined;
						if (step.op === "normalize_date") {
							const parsed = parseDateWithFormat(cell, step.inputFormat);
							if (parsed.ok) value = parsed.iso;
							else family = parsed.family;
						} else {
							const parsed =
								cell.tag === "text"
									? parseCurrencyText(cell.value, step.locale, step.currency)
									: undefined;
							const amount = parsed?.ok
								? parsed.value
								: canonicalCellToNumber(cell);
							if (amount === null) family = "NUM02";
							else value = roundDecimal(amount, step.scale, step.rounding);
						}
						if (family) {
							const stat = invalid.get(family) ?? {
								count: 0,
								rid: cursor,
								affectedRids: [],
							};
							stat.count++;
							if (stat.affectedRids.length < 500)
								stat.affectedRids.push(cursor);
							invalid.set(family, stat);
							flaggedCellCount++;
						} else if (value !== undefined && raw !== value) {
							ids.push(cursor);
							values.push(quoteLiteral(value));
						}
					}
					if (ids.length) {
						await rt.conn.query(
							`UPDATE working_table SET ${cid}=patch.value FROM (SELECT unnest([${ids}]) AS rid,unnest([${values}]) AS value) patch WHERE working_table._rid=patch.rid`,
						);
						modifiedCellCount += ids.length;
					}
				}
				for (const [family, stat] of invalid) {
					warnings.push({
						id: `step-${step.id}-${family}`,
						family,
						reason:
							family === "NUM02"
								? "invalid_currency_kept"
								: "invalid_date_kept",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `column:${step.columnId}`,
						columnId: step.columnId,
						...stat,
						messageKey:
							family === "NUM02"
								? "diag.num02.currency"
								: `diag.${family.toLowerCase()}.invalid_date`,
						safeArgs: { columnId: step.columnId, rid: stat.rid },
					});
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "deduplicate") {
				const keyCols =
					step.mode === "key" && step.columnIds?.length
						? step.columnIds.map(quoteIdent).join(", ")
						: columns.map((c) => quoteIdent(c.columnId)).join(", ");
				const missingKey =
					step.mode === "key"
						? (step.columnIds ?? [])
								.map((id) => this.missingSql(id, policy))
								.join(" OR ")
						: "";
				if (missingKey) {
					const missing = await rt.conn.query(
						`SELECT count(*) AS n FROM working_table WHERE ${missingKey}`,
					);
					unknownCount = Number(missing.toArray()[0].toJSON().n);
					if (unknownCount)
						warnings.push({
							id: `step-${step.id}-txt06`,
							family: "TXT06",
							...(await sourceRows(
								rt,
								`SELECT _rid FROM working_table WHERE ${missingKey}`,
							)),
							reason: "incomplete_key_kept",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "info",
							scope: `step:${step.id}`,
							count: unknownCount,
							denominator: inputRowCount,
							messageKey: "diag.txt06.incomplete_key",
							safeArgs: { count: unknownCount },
						});
				}
				const partition = missingKey
					? `${keyCols}, CASE WHEN ${missingKey} THEN _rid END`
					: keyCols;
				await rt.conn.query(`
          CREATE OR REPLACE TABLE working_next AS
          SELECT * EXCLUDE (_rn) FROM (
            SELECT *, row_number() OVER (PARTITION BY ${partition} ORDER BY _rid) AS _rn
            FROM working_table
          ) WHERE _rn = 1
          ORDER BY _rid;
        `);
				if (step.mode === "key") {
					const removed = await sourceRows(
						rt,
						"SELECT _rid FROM working_table ANTI JOIN working_next USING (_rid)",
					);
					if (removed.affectedRids.length) {
						const kept = await rt.conn.query(
							"SELECT count(*) AS n FROM working_next",
						);
						warnings.push({
							...textRuleWarning(
								"TXT08",
								step.id,
								inputRowCount - Number(kept.toArray()[0].n),
								inputRowCount,
							),
							...removed,
						});
					}
				}
				await rt.conn.query(`
          DROP TABLE working_table;
          ALTER TABLE working_next RENAME TO working_table;
        `);
			} else if (step.op === "fill_missing") {
				const cid = quoteIdent(step.columnId);
				const missing = this.missingSql(step.columnId, policy);
				let fillLiteral: string | null = null;
				if (
					step.source.kind === "literal" &&
					step.source.value.tag !== "null"
				) {
					fillLiteral = String(step.source.value.value);
				} else if (step.source.kind === "statistic") {
					const fn = step.source.stat === "median" ? "MEDIAN" : "AVG";
					const statRes = await rt.conn.query(
						`SELECT ${fn}(TRY_CAST(${cid} AS DOUBLE)) FILTER (WHERE NOT ${missing} AND isfinite(TRY_CAST(${cid} AS DOUBLE))) AS s, count(*) FILTER (WHERE ${missing}) AS n FROM working_table;`,
					);
					const s = statRes.toArray()[0]?.toJSON().s;
					if (s != null) fillLiteral = Number(s).toFixed(step.source.scale);
					else
						warnings.push({
							id: `step-${step.id}-sch07`,
							family: "SCH07",
							reason: "no_valid_numeric_values_for_statistic",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "error",
							scope: `column:${step.columnId}`,
							columnId: step.columnId,
							count: Number(statRes.toArray()[0].n),
							...(await sourceRows(
								rt,
								`SELECT _rid FROM working_table WHERE ${missing}`,
							)),
							messageKey: "diag.sch07.no_stat",
							safeArgs: { columnId: step.columnId },
						});
				}
				if (fillLiteral !== null) {
					const diffRes = await rt.conn.query(
						`SELECT COUNT(*)::BIGINT AS m FROM working_table WHERE ${missing};`,
					);
					modifiedCellCount = Number(diffRes.toArray()[0]?.toJSON().m ?? 0);
					await rt.conn.query(
						`UPDATE working_table SET ${cid} = ${quoteLiteral(fillLiteral)} WHERE ${missing};`,
					);
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "filter_rows") {
				const predSql = this.compilePredicateSql(
					step.predicate,
					columns,
					policy,
				);
				const unknown = await rt.conn.query(
					`SELECT count(*) FILTER (WHERE (${predSql}) IS NULL) AS c, count(*) FILTER (WHERE COALESCE((${predSql}), ${step.unknownPolicy === "keep"})) AS kept FROM working_table;`,
				);
				unknownCount = Number(unknown.toArray()[0]?.c ?? 0);
				if (inputRowCount && Number(unknown.toArray()[0].kept) === 0) {
					warnings.push({
						...profileDecision(
							"SCH08",
							`step:${step.id}`,
							"no_retained_rows",
							inputRowCount,
						),
						...(await sourceRows(rt, "SELECT _rid FROM working_table")),
					});
				}
				await rt.conn.query(
					`DELETE FROM working_table WHERE NOT COALESCE((${predSql}), ${step.unknownPolicy === "keep"});`,
				);
			} else if (step.op === "derive_formula_check") {
				if (step.mode === "create") {
					await ensureDerivedCol(
						step.targetColumnId,
						step.targetLabel ?? step.targetColumnId,
						"decimal",
					);
					const outCid = quoteIdent(step.targetColumnId);
					const column = columns.find(
						(c) => c.columnId === step.targetColumnId,
					);
					if (column) {
						column.derivedFromStepId = step.id;
						column.inferredRole = "metric";
					}
					let afterRid = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT * FROM working_table WHERE _rid > ${afterRid} ORDER BY _rid LIMIT 4096;`,
						);
						if (batch.numRows === 0) break;
						const ids: number[] = [];
						const values: string[] = [];
						for (const row of batch) {
							const output = evaluateRoundedDecimal(
								step.expression,
								(id) => {
									const raw = row[id];
									const type = columns.find(
										(c) => c.columnId === id,
									)?.inferredType;
									return typeof raw === "string" &&
										(type === "integer" || type === "decimal")
										? raw
										: undefined;
								},
								step.scale,
							);
							afterRid = Number(row._rid);
							ids.push(afterRid);
							values.push(quoteLiteral(output.ok ? output.value : "#CALC!"));
							if (!output.ok) {
								flaggedCellCount++;
								collectRowWarning(
									warnings,
									{
										id: `step-${step.id}-fx06-${output.reason}`,
										family: "FX06",
										reason: output.reason,
										ruleVersion: 1,
										status: "VIOLATION",
										severity: "warning",
										scope: `column:${step.targetColumnId}`,
										columnId: step.targetColumnId,
										rid: afterRid,
										count: 1,
										messageKey: "diag.fx06.eval_error",
										safeArgs: { reason: output.reason, rid: afterRid },
									},
									afterRid,
								);
							}
						}
						await rt.conn.query(`
							UPDATE working_table SET ${outCid} = patch.value
							FROM (SELECT unnest([${ids}]) AS rid, unnest([${values}]) AS value) patch
							WHERE working_table._rid = patch.rid;
						`);
					}
					modifiedCellCount = inputRowCount - flaggedCellCount;
					writtenColumns = [step.targetColumnId];
				} else if (step.businessRule) {
					let cursor = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT * FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 4096`,
						);
						if (!batch.numRows) break;
						for (const row of batch) {
							cursor = Number(row._rid);
							const warning = compareConfirmedFormula(
								step,
								(id) => (row[id] == null ? undefined : String(row[id])),
								cursor,
							);
							if (warning) {
								collectRowWarning(warnings, warning, cursor);
								flaggedCellCount++;
							}
						}
					}
				} else {
					const exprSql = this.compileFormulaExprSql(step.expression);
					const t = `TRY_CAST(${quoteIdent(step.targetColumnId)} AS DOUBLE)`;
					const checked = `WITH comparison AS (
							SELECT _rid, ${exprSql} AS expected, ${t} AS observed FROM working_table
						), checked AS (
							SELECT *, COALESCE(isfinite(expected) AND isfinite(observed), false) AS comparable,
								abs(expected - observed) > ${Number(step.tolerance)} AS differs
							FROM comparison
						)`;
					const result =
						await rt.conn.query(`${checked} SELECT count(*) FILTER (WHERE NOT comparable OR differs) AS flagged,
							count(*) FILTER (WHERE comparable AND differs) AS mismatches,
							min(_rid) FILTER (WHERE comparable AND differs) AS rid,
							arg_min(expected, _rid) FILTER (WHERE comparable AND differs) AS expected,
							arg_min(observed, _rid) FILTER (WHERE comparable AND differs) AS observed
						FROM checked`);
					const facts = result.toArray()[0].toJSON();
					flaggedCellCount = Number(facts.flagged);
					if (Number(facts.mismatches) > 0) {
						const rid = Number(facts.rid);
						warnings.push({
							id: `step-${step.id}-fx07`,
							family: "FX07",
							reason: "derived_formula_mismatch",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `column:${step.targetColumnId}`,
							columnId: step.targetColumnId,
							...(await sourceRows(
								rt,
								`${checked} SELECT _rid FROM checked WHERE comparable AND differs`,
							)),
							count: Number(facts.mismatches),
							messageKey: "diag.fx07.mismatch",
							safeArgs: {
								rid,
								expected: Number(Number(facts.expected).toFixed(step.scale)),
								observed: Number(facts.observed),
							},
						});
					}
				}
			} else if (step.op === "extract_code_pattern") {
				await ensureDerivedCol(
					step.targetColumnId,
					step.targetLabel ?? step.targetColumnId,
					"text",
				);
				const target = columns.find((c) => c.columnId === step.targetColumnId);
				if (target) {
					target.inferredRole = "category";
					target.derivedFromStepId = step.id;
				}
				const cid = quoteIdent(step.sourceColumnId);
				const outCid = quoteIdent(step.targetColumnId);
				if (step.strategy.kind === "json_dict_array") {
					let cursor = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT _rid, ${cid} AS raw FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 4096`,
						);
						if (!batch.numRows) break;
						const patchIds: number[] = [];
						const patchValues: string[] = [];
						for (const row of batch) {
							cursor = Number(row._rid);
							const raw = row.raw;
							if (raw === null || raw === undefined) continue;
							const text = String(raw);
							if (text.trim() === "") continue;
							const res = extractDictArrayGenres(text, {
								key: step.strategy.key,
								outputMode: step.strategy.outputMode,
								delimiter: step.strategy.delimiter,
							});
							if (res.ok) {
								if (res.value !== null) {
									patchIds.push(cursor);
									patchValues.push(quoteLiteral(res.value));
									modifiedCellCount += 1;
								}
							} else {
								flaggedCellCount += 1;
								collectRowWarning(
									warnings,
									{
										id: `step-${step.id}-txt10`,
										family: "TXT10",
										reason: "extract_pattern_unmatched",
										ruleVersion: 1,
										status: "VIOLATION",
										severity: "warning",
										scope: `column:${step.sourceColumnId}`,
										columnId: step.sourceColumnId,
										rid: cursor,
										count: 1,
										messageKey: "diag.txt10.unmatched",
										safeArgs: { columnId: step.sourceColumnId },
									},
									cursor,
								);
							}
						}
						if (patchIds.length > 0) {
							await rt.conn.query(`
								UPDATE working_table SET ${outCid} = patch.value
								FROM (SELECT unnest([${patchIds.join(",")}]) AS rid, unnest([${patchValues.join(",")}]) AS value) patch
								WHERE working_table._rid = patch.rid;
							`);
						}
					}
					const txtWarn = warnings.find(
						(w) =>
							w.family === "TXT10" && w.reason === "extract_pattern_unmatched",
					);
					if (txtWarn) {
						txtWarn.safeArgs = {
							columnId: step.sourceColumnId,
							count: flaggedCellCount,
						};
					}
				} else {
					const present = `${cid} IS NOT NULL AND trim(${cid}) <> ''`;
					let extracted: string;
					if (step.strategy.kind === "split") {
						const delim = quoteLiteral(step.strategy.delimiter);
						const idx = step.strategy.index + 1;
						const parts = `string_split(${cid}, ${delim})`;
						extracted = `CASE WHEN len(${parts}) > 1 THEN list_extract(${parts}, ${idx}) END`;
					} else {
						const start =
							step.strategy.kind === "prefix" ? 0 : step.strategy.start;
						const end =
							step.strategy.kind === "prefix"
								? step.strategy.length
								: step.strategy.end;
						extracted = `CASE WHEN ${end} > ${start} AND length(${cid}) >= ${end} THEN substring(${cid}, ${start + 1}, ${end - start}) END`;
					}
					await rt.conn.query(
						`UPDATE working_table SET ${outCid} = ${extracted} WHERE ${present};`,
					);
					const counters = await rt.conn.query(`
						SELECT count(${outCid}) AS modified, count(*) FILTER (WHERE ${present} AND ${outCid} IS NULL) AS flagged
						FROM working_table;
					`);
					modifiedCellCount = Number(counters.toArray()[0]?.modified ?? 0);
					flaggedCellCount = Number(counters.toArray()[0]?.flagged ?? 0);
					if (flaggedCellCount)
						warnings.push({
							id: `step-${step.id}-txt10`,
							family: "TXT10",
							reason: "extract_pattern_unmatched",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `column:${step.sourceColumnId}`,
							columnId: step.sourceColumnId,
							count: flaggedCellCount,
							...(await sourceRows(
								rt,
								`SELECT _rid FROM working_table WHERE ${present} AND ${outCid} IS NULL`,
							)),
							messageKey: "diag.txt10.unmatched",
							safeArgs: {
								columnId: step.sourceColumnId,
								count: flaggedCellCount,
							},
						});
				}
				writtenColumns = [step.targetColumnId];
			} else if (step.op === "aggregate_group") {
				const grpCols = step.groupColumnIds.map(quoteIdent).join(", ");
				const aggAlias = `${step.aggregation}${step.measureColumnId ? `_${step.measureColumnId}` : ""}`;
				let aggExpr = `COUNT(*)::BIGINT`;
				if (step.measureColumnId) {
					const mCid = quoteIdent(step.measureColumnId);
					if (step.aggregation === "count_valid") {
						aggExpr = `COUNT(TRY_CAST(${mCid} AS DOUBLE))::BIGINT`;
					} else if (step.aggregation !== "count_rows") {
						const sqlFn =
							step.aggregation === "mean"
								? "AVG"
								: step.aggregation.toUpperCase();
						aggExpr = `${sqlFn}(TRY_CAST(${mCid} AS DOUBLE))`;
					}
				}
				const whereMissing = step.includeMissingGroup
					? ""
					: `WHERE ${step.groupColumnIds.map((c) => `${quoteIdent(c)} IS NOT NULL AND TRIM(${quoteIdent(c)}) <> ''`).join(" AND ")}`;
				if (step.dimension && !step.aggregation.startsWith("count")) {
					const dimension = quoteIdent(step.dimension.columnId);
					const invalid = `count(*) FILTER (WHERE ${this.missingSql(step.dimension.columnId, policy)}) > 0 OR count(DISTINCT ${dimension}) > 1`;
					const blocked = await rt.conn.query(
						`SELECT count(*) AS n FROM (SELECT 1 FROM working_table ${whereMissing} GROUP BY ${grpCols} HAVING ${invalid})`,
					);
					const count = Number(blocked.toArray()[0]?.toJSON().n ?? 0);
					if (count)
						warnings.push({
							...dimensionWarning(step.id, step.dimension.kind, count),
							...(await sourceRows(
								rt,
								`WITH blocked AS (SELECT ${grpCols} FROM working_table ${whereMissing} GROUP BY ${grpCols} HAVING ${invalid})
									SELECT w._rid FROM working_table w SEMI JOIN blocked b ON ${step.groupColumnIds.map((id) => `w.${quoteIdent(id)} IS NOT DISTINCT FROM b.${quoteIdent(id)}`).join(" AND ")}`,
							)),
						});

					aggExpr = `CASE WHEN ${invalid} THEN NULL ELSE ${aggExpr} END`;
				}
				const aggRes = await rt.conn.query(`
          SELECT ${grpCols}, ${aggExpr} AS ${quoteIdent(aggAlias)}
          FROM working_table
          ${whereMissing}
          GROUP BY ${grpCols}
          ORDER BY ${grpCols}
          LIMIT 500;
        `);
				const viewCols = [...step.groupColumnIds, aggAlias];
				aggregateViews[step.id] = {
					stepId: step.id,
					columns: viewCols,
					unit: step.unit,
					rows: aggRes.toArray().map((row) => {
						const rawObj = row.toJSON() as Record<string, unknown>;
						const clean: Record<string, string | number | null> = {};
						for (const [k, v] of Object.entries(rawObj)) {
							if (v === null || v === undefined) clean[k] = null;
							else if (typeof v === "bigint") clean[k] = Number(v);
							else if (typeof v === "number")
								clean[k] = Number.isFinite(v) ? Number(v.toFixed(4)) : null;
							else clean[k] = String(v);
						}
						return clean;
					}),
				};
			} else if (step.op === "rename_column") {
				const target = columns.find((c) => c.columnId === step.columnId);
				if (target) target.displayLabel = step.newLabel;
			}

			const afterCntRes = await rt.conn.query(
				"SELECT COUNT(*)::BIGINT AS c FROM working_table;",
			);
			const outputRowCount = Number(afterCntRes.toArray()[0]?.toJSON().c ?? 0);
			stepEffects.push({
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount,
				removedRowCount: Math.max(0, inputRowCount - outputRowCount),
				modifiedCellCount,
				flaggedCellCount,
				unknownCount,
				writtenColumns,
				warnings,
			});
			await verifyStep?.(
				{
					...plan,
					steps: input ? [step] : activeSteps.slice(0, stepEffects.length),
				},
				{
					columns,
					rowCount: outputRowCount,
					stepEffects: input ? stepEffects.slice(-1) : stepEffects,
					aggregateViews,
				},
				input,
			);
			if (input) await rt.conn.query("DROP TABLE verified_step_input;");
		}

		checkCancelled();
		const finalCntRes = await rt.conn.query(
			"SELECT COUNT(*)::BIGINT AS c FROM working_table;",
		);
		const outputRowCount = Number(finalCntRes.toArray()[0]?.toJSON().c ?? 0);
		if (activeSteps.length === 0) {
			await verifyStep?.(plan, {
				columns,
				rowCount: outputRowCount,
				stepEffects,
				aggregateViews,
			});
		}

		const sampleRes = await rt.conn.query(
			`SELECT * FROM working_table ORDER BY _rid LIMIT ${BUDGET_LIMITS.maxPreviewRows};`,
		);
		const sampleObjs = sampleRes
			.toArray()
			.map((r) => r.toJSON() as Record<string, unknown>);
		const sampleRids = sampleObjs
			.map((o) => Number(o._rid ?? 0))
			.filter((n) => n > 0);

		// Fetch original raw values for sampled _rid rows to compute exact Live Diffs
		const rawByRid = new Map<number, Record<string, unknown>>();
		if (sampleRids.length > 0) {
			const rawRes = await rt.conn.query(
				`SELECT * FROM raw_table WHERE _rid IN (${sampleRids.join(", ")});`,
			);
			for (const r of rawRes.toArray()) {
				const obj = r.toJSON() as Record<string, unknown>;
				rawByRid.set(Number(obj._rid ?? 0), obj);
			}
		}

		const rawColIds = new Set(desc.columns.map((c) => c.columnId));
		const sampleRows: PreviewRowSample[] = sampleObjs.map((obj) => {
			const rid = Number(obj._rid ?? 1);
			const orig = rawByRid.get(rid);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			const diffs: PreviewRowSample["diffs"] = {};

			for (const c of columns) {
				const v = obj[c.columnId];
				const afterStr = v == null ? "" : String(v);
				values[c.columnId] = afterStr;
				tags[c.columnId] =
					v == null
						? "null"
						: afterStr.trim() === ""
							? "blank"
							: c.derivedFromStepId && afterStr === "#CALC!"
								? "error"
								: c.inferredType;

				if (!rawColIds.has(c.columnId)) {
					diffs[c.columnId] = { before: "", after: afterStr, kind: "created" };
				} else if (orig) {
					const origV = orig[c.columnId];
					const beforeStr = origV == null ? "" : String(origV);
					if (beforeStr !== afterStr) {
						diffs[c.columnId] = {
							before: beforeStr,
							after: afterStr,
							kind: "modified",
						};
					}
				}
			}
			return {
				rid,
				locator: this.csvLocator(rid),
				values,
				tags,
				diffs,
			};
		});

		const planDigest = canonicalDigestHex(
			canonicalJsonStringify({ schemaVersion: 1, steps: activeSteps }),
		);
		const policyDigest = canonicalDigestHex(canonicalJsonStringify(policy));

		return {
			verifiedRowCount: outputRowCount,
			stepEffects,
			aggregateViews,
			report: {
				previewId: `prv-col-${draftSeq}-${Date.now()}`,
				workspaceKey: desc.workspaceKey,
				draftSeq,
				planDigest,
				policyDigest,
				exact: true,
				inputRowCount: desc.rowCount,
				outputRowCount,
				columns,
				stepEffects,
				sampleRows,
				removedSampleRids: [],
				requiredDecisions: [],
				requiresEmptyConfirm: outputRowCount === 0,
			},
		};
	}

	private compileFormulaExprSql(expr: FormulaExprAst): string {
		switch (expr.kind) {
			case "literal":
				return `CAST(${Number(expr.value)} AS DOUBLE)`;
			case "column":
				return `TRY_CAST(${quoteIdent(expr.columnId)} AS DOUBLE)`;
			case "unary":
				return `(${expr.op}(${this.compileFormulaExprSql(expr.operand)}))`;
			case "binary": {
				const l = this.compileFormulaExprSql(expr.left);
				const r = this.compileFormulaExprSql(expr.right);
				if (expr.op === "/") {
					return `(CASE WHEN (${r}) <> 0 THEN (${l}) / (${r}) ELSE NULL END)`;
				}
				return `((${l}) ${expr.op} (${r}))`;
			}
			case "sum": {
				const parts = expr.args.map((a) => this.compileFormulaExprSql(a));
				return `(${parts.join(" + ")})`;
			}
		}
	}

	private missingSql(columnId: string, policy: PolicySnapshot): string {
		const col = quoteIdent(columnId);
		const tokens = policy.missingTokensByColumn[columnId] ?? [];
		const trimmed = trimSql(col);
		const matchesToken = tokens.length
			? ` OR lower(${trimmed}) IN (${tokens.map((value) => quoteLiteral(value.toLowerCase()))})`
			: "";
		return `(${col} IS NULL OR ${trimmed} = ''${matchesToken})`;
	}

	private compilePredicateSql(
		pred: Extract<PlanStep, { op: "filter_rows" }>["predicate"],
		columns: readonly ColumnDescriptor[],
		policy: PolicySnapshot,
	): string {
		const compile = (child: typeof pred): string =>
			this.compilePredicateSql(child, columns, policy);
		switch (pred.kind) {
			case "null_check": {
				const missing = this.missingSql(pred.columnId, policy);
				return pred.op === "is_null" ? missing : `(NOT ${missing})`;
			}
			case "compare": {
				const cid = quoteIdent(pred.columnId);
				const type = columns.find(
					(col) => col.columnId === pred.columnId,
				)?.inferredType;
				const op = {
					eq: "=",
					neq: "<>",
					lt: "<",
					lte: "<=",
					gt: ">",
					gte: ">=",
				}[pred.op];
				const missing = this.missingSql(pred.columnId, policy);
				const { value } = pred;
				if (
					(value.tag === "integer" || value.tag === "decimal") &&
					(type === "integer" || type === "decimal")
				) {
					const numeric = `TRY_CAST(${cid} AS DOUBLE)`;
					return `(CASE WHEN NOT ${missing} AND isfinite(${numeric}) THEN ${numeric} ${op} ${Number(value.value)} END)`;
				}
				if (value.tag === "text" && type !== "integer" && type !== "decimal") {
					return `(CASE WHEN NOT ${missing} THEN ${cid} ${op} ${quoteLiteral(value.value)} END)`;
				}
				if (value.tag === "date" && type === "date") {
					return `(CASE WHEN NOT ${missing} AND regexp_full_match(${cid}, '[0-9]{4}-[0-9]{2}-[0-9]{2}') AND try_cast(${cid} AS DATE) IS NOT NULL THEN ${cid} ${op} ${quoteLiteral(value.value)} END)`;
				}
				return "NULL";
			}
			case "in":
				return `(${pred.values.map((value) => compile({ kind: "compare", columnId: pred.columnId, op: "eq", value })).join(" OR ") || "FALSE"})`;
			case "not":
				return `(NOT ${compile(pred.child)})`;
			case "and":
				return `(${pred.children.map(compile).join(" AND ")})`;
			case "or":
				return `(${pred.children.map(compile).join(" OR ")})`;
		}
	}

	async exportRejectedRows(
		plan: Plan,
		policy: PolicySnapshot,
		stepId: string,
		checkCancelled: () => void,
	) {
		const idx = plan.steps.findIndex(
			(step) => step.id === stepId && step.enabled !== false,
		);
		const step = plan.steps[idx];
		if (!step || (step.op !== "filter_rows" && step.op !== "deduplicate")) {
			throw new Error("NO_REJECTED_STEP");
		}

		const rt = await this.ensureRuntime();
		try {
			const before = await this.executePlanSql(
				{ ...plan, steps: plan.steps.slice(0, idx) },
				policy,
				0,
				checkCancelled,
			);
			await rt.conn.query(
				"CREATE TEMP TABLE rejected_input AS SELECT * FROM working_table;",
			);
			await this.executePlanSql(
				{ ...plan, steps: plan.steps.slice(0, idx + 1) },
				policy,
				0,
				checkCancelled,
			);
			const reason =
				step.op === "deduplicate" ? "duplicate_removed" : "filtered_out";
			await rt.conn.query(`
				CREATE TEMP TABLE rejected_table AS
				SELECT i.*, '${reason}' AS _reason FROM rejected_input i
				ANTI JOIN working_table w USING (_rid);
			`);
			return await this.exportWorkingTableCsvBytes(
				true,
				rejectedCsvColumns(before.report.columns),
				"rejected_table",
				checkCancelled,
			);
		} finally {
			await rt.conn.query("DROP TABLE IF EXISTS rejected_table;");
			await rt.conn.query("DROP TABLE IF EXISTS rejected_input;");
		}
	}

	/**
	 * Streams 100% of verified rows from DuckDB working_table in 10,000-row batches for full CSV export.
	 */
	async exportWorkingTableCsvBytes(
		formulaEscape: boolean,
		exportColumns?: readonly ColumnDescriptor[],
		table: "verified_table" | "rejected_table" = "verified_table",
		checkCancelled: () => void = () => {},
	): Promise<{
		bytes: Uint8Array;
		writtenDataRows: number;
	}> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		const cols =
			exportColumns && exportColumns.length > 0 ? exportColumns : desc.columns;

		const protect = (text: string) =>
			formulaEscape && startsWithFormulaTrigger(text) ? `'${text}` : text;
		const chunks = [
			"\uFEFF",
			`${cols.map((c) => quoteCsvField(protect(c.displayLabel), ",")).join(",")}\r\n`,
		];

		const batchSize = 10_000;
		let offset = 0;
		let writtenDataRows = 0;

		while (true) {
			checkCancelled();
			const res = await rt.conn.query(
				`SELECT * FROM ${table} WHERE _rid > ${offset} ORDER BY _rid LIMIT ${batchSize};`,
			);
			const arr = res.toArray();
			if (arr.length === 0) break;

			const lines: string[] = [];
			for (const r of arr) {
				const obj = r.toJSON() as Record<string, unknown>;
				const fields = cols.map((c) => {
					const value = obj[c.columnId] == null ? "" : String(obj[c.columnId]);
					const numeric =
						(c.inferredType === "integer" || c.inferredType === "decimal") &&
						value.trim() !== "" &&
						Number.isFinite(Number(value));
					return quoteCsvField(numeric ? value : protect(value), ",");
				});
				lines.push(fields.join(","));
				writtenDataRows += 1;
			}
			chunks.push(`${lines.join("\r\n")}\r\n`);
			offset = Number(arr.at(-1)?.toJSON()._rid ?? offset);
			if (arr.length < batchSize) break;
		}

		const bytes = new TextEncoder().encode(chunks.join(""));
		return { bytes, writtenDataRows };
	}

	async readRawSampleCanonicalRows(limit: number): Promise<CanonicalRow[]> {
		return this.readCanonicalRows(
			"raw_table",
			limit,
			this.descriptor?.columns ?? [],
			0,
		);
	}

	async readSampleCanonicalRows(
		limit = 5_000,
		exportColumns?: readonly ColumnDescriptor[],
		afterRid = 0,
	): Promise<CanonicalRow[]> {
		return this.readCanonicalRows(
			"verified_table",
			limit,
			exportColumns ?? this.descriptor?.columns ?? [],
			afterRid,
		);
	}

	/** Fetch only the verified fields used by a chart, including every verified row. */
	async readVerifiedChartRows(
		columns: readonly ColumnDescriptor[],
		expectedRows: number,
		checkCancelled: () => void,
	): Promise<CanonicalRow[]> {
		const rows: CanonicalRow[] = [];
		let cursor = 0;
		while (rows.length < expectedRows) {
			checkCancelled();
			const batch = await this.readCanonicalRows(
				"verified_table",
				4096,
				columns,
				cursor,
			);
			if (batch.length === 0)
				throw new Error("Verified chart row count mismatch");
			rows.push(...batch);
			cursor = batch[batch.length - 1]!.rid;
		}
		if (rows.length !== expectedRows)
			throw new Error("Verified chart row count mismatch");
		checkCancelled();
		return rows;
	}

	private async readCanonicalRows(
		table: "raw_table" | "verified_table",
		limit: number,
		cols: readonly ColumnDescriptor[],
		afterRid: number,
	): Promise<CanonicalRow[]> {
		if (!this.descriptor) return [];
		const { conn } = await this.ensureRuntime();
		const res = await conn.query(
			`SELECT ${["_rid", ...cols.map((col) => quoteIdent(col.columnId))].join(", ")} FROM ${table} WHERE _rid > ${afterRid} ORDER BY _rid LIMIT ${limit};`,
		);
		return res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const cells: Record<string, CanonicalCell> = {};
			for (const c of cols) {
				const value = obj[c.columnId];
				cells[c.columnId] = decodeColumnarCell(
					value == null ? null : String(value),
					c,
				);
			}
			return {
				rid,
				locator: this.csvLocator(rid),
				cells,
			};
		});
	}
}
